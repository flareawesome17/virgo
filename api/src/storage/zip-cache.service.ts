import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, readdir, rename, rm, stat, statfs } from 'node:fs/promises';
import { join } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { finished } from 'node:stream/promises';
import { ZIPS_SUBDIR } from './download-cache.service';
import { zipInto } from './zip';

/** One file for a zip; `size` in bytes, 0 or absent when not known. */
export type ZipFile = { key: string; name: string; size?: number };

export interface ZipEntry {
  id: string;
  /** Whose album it is: whose zips a full cache drops first. */
  owner: string;
  state: 'queued' | 'building' | 'ready' | 'failed';
  path: string;
  size: number;
  /** Entries fully written. */
  done: number;
  total: number;
  /** The files' bytes together, when every size is known. */
  totalBytes?: number;
  lastUsed: number;
  inUse: number;
  failedAt?: number;
}

/** What the waiting page tells a client about a zip that is not ready yet. */
export interface ZipProgress {
  done: number;
  total: number;
  /** Bytes written so far; 0 while queued. */
  bytes: number;
  totalBytes?: number;
  /** 1 for the next to start; 0 when the zip is not waiting. */
  position: number;
  etaSeconds?: number;
}

/** What the scheduler tracks beyond what a client is told about a zip. */
interface Job {
  entry: ZipEntry;
  owner: string;
  zipName: string;
  files: readonly ZipFile[];
  open: (key: string) => Promise<Readable>;
  reopen?: (key: string, from: number) => Promise<Readable>;
  queuedAt: number;
  startedAt: number;
  /** Last time a client asked for this zip; nobody asking means nobody waiting. */
  lastPolled: number;
  out?: Writable;
  abandoned: boolean;
  storageFailed: boolean;
  /** Last time the build moved: a file finished or bytes were written. */
  progressAt: number;
  lastBytes: number;
}

/**
 * A queued job nobody has asked about for this long is dropped, and a build
 * is stopped, saving storage egress. Generous on purpose: the waiting page is
 * what asks, and a phone stops refreshing a page left in the background, so a
 * client who goes to Messenger while a big album is prepared must still have
 * their place when they come back.
 */
const QUEUED_ABANDON_MS = 30 * 60_000;
const BUILDING_ABANDON_MS = 30 * 60_000;
/** A build that has written nothing and finished no file for this long is stuck on storage. */
const STALL_MS = 3 * 60_000;
/** After waiting this long a job goes ahead of smaller, newer ones. */
const AGING_MS = 10 * 60_000;
/**
 * Zips one owner may have waiting to start, and all owners together. Every
 * selection and part link is its own zip, so without a cap one link could
 * queue builds without end, each held in memory and each a full read of the
 * files from storage.
 */
const MAX_WAITING_PER_OWNER = 10;
const MAX_WAITING = 200;
/**
 * Another owner's zip used this recently is not dropped to make room: it was
 * just built, or is being downloaded in parts, and its client is coming back.
 */
const OTHERS_KEPT_MS = 30 * 60_000;

/** Thrown by request when no more builds can wait; the client tries again later. */
export class ZipQueueFullError extends Error {
  constructor() {
    super('Too many downloads are being prepared');
  }
}

/**
 * Where in `order` the next build to start is. An owner who already has a
 * build running waits for others first; if nobody else is waiting they are
 * free to use every worker.
 */
function nextIndex(order: readonly Job[], busy: (owner: string) => boolean): number {
  const i = order.findIndex((j) => !busy(j.owner));
  return i < 0 ? 0 : i;
}

/**
 * Zips built ahead of the download, on this host's disk.
 *
 * A zip streamed live has no size and cannot be resumed, so one storage
 * hiccup in the middle of a 5 GB wedding ended the whole download. A finished
 * zip on disk is an ordinary file: it has a length, it honours Range, a
 * download manager can split it and Chrome's Resume works.
 *
 * Bounded so it can never be what fills the disk: a total cap, a lifetime
 * after the last download, one copy per distinct album and file set, and a
 * zip that is being downloaded is never evicted. A zip with any unreadable
 * entry is thrown away rather than cached, so a client is never handed a
 * quietly incomplete album.
 *
 * Builds are scheduled rather than simply queued, because every one of them
 * reads from a distant, slow storage link:
 * - Fair: while others are waiting, one owner runs one build at a time, so a
 *   photographer with ten albums cannot take every worker.
 * - Short first: smaller zips go ahead of big ones, since a small album
 *   finishing in a minute should not wait behind a 10 GB one. Anything that has
 *   waited ten minutes goes first regardless, so a big one is never starved.
 * - Adaptive: the number of builds at once rises while builds succeed and
 *   drops when storage starts failing or the disk runs low, within
 *   DOWNLOAD_ZIP_BUILDS_MIN..MAX.
 * - No wasted work: a build whose client has gone (nobody has opened the link
 *   for half an hour) is dropped, and a running one is stopped.
 */
@Injectable()
export class ZipCacheService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ZipCacheService.name);
  private readonly dir: string;
  private readonly maxBytes: number;
  private readonly minFreeBytes: number;
  private readonly ttlMs: number;
  private readonly retryDelayMs: number;
  private readonly minBuilds: number;
  private readonly maxBuilds: number;
  private limit: number;
  private cleanStreak = 0;
  private readonly entries = new Map<string, ZipEntry>();
  private readonly jobs = new Map<string, Job>();
  private readonly pending: Job[] = [];
  private readonly running = new Set<Job>();
  private timer?: NodeJS.Timeout;
  private watchdog?: NodeJS.Timeout;

  constructor(config: ConfigService) {
    this.dir = join(config.get<string>('DOWNLOAD_CACHE_DIR', '/srv/dlcache'), ZIPS_SUBDIR);
    this.maxBytes = Number(config.get('DOWNLOAD_ZIP_MAX_GB', '30')) * 1024 ** 3;
    this.minFreeBytes = Number(config.get('DOWNLOAD_ZIP_MIN_FREE_GB', '15')) * 1024 ** 3;
    this.ttlMs = Number(config.get('DOWNLOAD_ZIP_TTL_HOURS', '6')) * 3_600_000;
    this.retryDelayMs = Number(config.get('DOWNLOAD_ZIP_RETRY_DELAY_MS', '1500'));
    this.minBuilds = Math.max(1, Number(config.get('DOWNLOAD_ZIP_BUILDS_MIN', '1')));
    this.maxBuilds = Math.max(
      this.minBuilds,
      Number(config.get('DOWNLOAD_ZIP_BUILDS_MAX', config.get('DOWNLOAD_ZIP_BUILDS', '3'))),
    );
    this.limit = Math.min(this.maxBuilds, Math.max(this.minBuilds, 2));
  }

  get enabled(): boolean {
    return this.maxBytes > 0;
  }

  /** How many builds may run at once right now. */
  get concurrency(): number {
    return this.limit;
  }

  /**
   * Same album, same files, same zip. The size is in it because a photo
   * saved over in the editor keeps its key and name: without it, a zip built
   * before the save would go on being served with the old picture inside.
   */
  static idFor(zipName: string, files: readonly ZipFile[]): string {
    const h = createHash('sha256').update(zipName);
    for (const f of files) {
      h.update('\0').update(f.key).update('\0').update(f.name);
      if (f.size !== undefined) h.update('\0').update(String(f.size));
    }
    return h.digest('hex').slice(0, 40);
  }

  async onModuleInit(): Promise<void> {
    if (!this.enabled) return;
    // Anything on disk from a previous run is unindexed and possibly partial.
    await rm(this.dir, { recursive: true, force: true }).catch(() => undefined);
    await mkdir(this.dir, { recursive: true }).catch(() => undefined);
    this.timer = setInterval(() => void this.sweep(), 600_000);
    this.timer.unref();
    this.watchdog = setInterval(() => this.dropAbandoned(), 60_000);
    this.watchdog.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.watchdog) clearInterval(this.watchdog);
  }

  /** How many builds are waiting behind the ones running. */
  get queued(): number {
    return this.pending.length;
  }

  /**
   * 1 for the next to start; 0 when the zip is not waiting.
   *
   * Replays the scheduler's picks rather than reading the sort order, since
   * fairness reorders it: while o1 has a build running, o2's zip goes ahead of
   * o1's smaller ones. Each pick waits for a build to finish, and which one
   * finishes first decides whose builds are still running. That is not known
   * (sizes are often missing, and the storage link's pace varies), so this
   * assumes builds finish in the order they started: the oldest has had the
   * longest to work. When the guess is wrong the place shown changes on the
   * page's next refresh, as it does when a smaller zip joins the queue.
   */
  queuePosition(entry: ZipEntry): number {
    if (!this.pending.some((j) => j.entry === entry)) return 0;
    const order = this.ordered(this.pending, Date.now());
    // Owners of the running builds, oldest first.
    const running = [...this.running].map((j) => j.owner);
    for (let position = 1; ; position++) {
      // Wait for a worker: the oldest builds finish until one is free.
      while (running.length >= this.limit) running.shift();
      const [job] = order.splice(nextIndex(order, (owner) => running.includes(owner)), 1);
      if (job.entry === entry) return position;
      running.push(job.owner);
    }
  }

  /** Bytes of the zip written so far by a running build. */
  private bytesOf(job: Job): number {
    return (job.out as { bytesWritten?: number } | undefined)?.bytesWritten ?? 0;
  }

  /**
   * Rough seconds left for a running build, from its own pace; undefined until
   * known. By bytes when the album's sizes are known: one film can be most of
   * an album, so a count of files says little about the time left.
   */
  etaSeconds(entry: ZipEntry): number | undefined {
    const job = this.jobs.get(entry.id);
    if (!job || entry.state !== 'building') return undefined;
    const elapsed = (Date.now() - job.startedAt) / 1000;
    const bytes = this.bytesOf(job);
    if (entry.totalBytes) {
      if (elapsed < 5 || bytes < 1024 ** 2) return undefined;
      return Math.round((elapsed / bytes) * Math.max(0, entry.totalBytes - bytes));
    }
    if (entry.done < 2) return undefined;
    return Math.round((elapsed / entry.done) * (entry.total - entry.done));
  }

  /** Everything the waiting page says about a zip that is not ready. */
  progress(entry: ZipEntry): ZipProgress {
    const job = this.jobs.get(entry.id);
    return {
      done: entry.done,
      total: entry.total,
      bytes: job && entry.state === 'building' ? this.bytesOf(job) : 0,
      totalBytes: entry.totalBytes,
      position: entry.state === 'queued' ? this.queuePosition(entry) : 0,
      etaSeconds: this.etaSeconds(entry),
    };
  }

  /**
   * The entry for this zip, starting a build if there is none. A recent
   * failure is returned as is for a minute so a client's refresh loop does not
   * hammer a broken storage link; after that the next request tries again.
   * `owner` is whose album it is, for fair scheduling. `reopen` reads an
   * object from a byte offset, so a read that breaks part way carries on.
   */
  request(
    owner: string,
    zipName: string,
    files: readonly ZipFile[],
    open: (key: string) => Promise<Readable>,
    reopen?: (key: string, from: number) => Promise<Readable>,
  ): ZipEntry {
    const id = ZipCacheService.idFor(zipName, files);
    const now = Date.now();
    const existing = this.entries.get(id);
    if (existing && !(existing.state === 'failed' && now - (existing.failedAt ?? 0) > 60_000)) {
      existing.lastUsed = now;
      const job = this.jobs.get(id);
      if (job) job.lastPolled = now;
      return existing;
    }
    const waiting = this.pending.filter((j) => j.entry.state === 'queued');
    if (
      waiting.length >= MAX_WAITING ||
      waiting.filter((j) => j.owner === owner).length >= MAX_WAITING_PER_OWNER
    ) {
      throw new ZipQueueFullError();
    }
    const entry: ZipEntry = {
      id,
      owner,
      state: 'queued',
      path: join(this.dir, `${id}.zip`),
      size: 0,
      done: 0,
      total: files.length,
      totalBytes: files.every((f) => (f.size ?? 0) > 0)
        ? files.reduce((sum, f) => sum + (f.size ?? 0), 0)
        : undefined,
      lastUsed: now,
      inUse: 0,
    };
    const job: Job = {
      entry,
      owner,
      zipName,
      files,
      open,
      reopen,
      queuedAt: now,
      startedAt: 0,
      lastPolled: now,
      abandoned: false,
      storageFailed: false,
      progressAt: now,
      lastBytes: 0,
    };
    this.entries.set(id, entry);
    this.jobs.set(id, job);
    this.pending.push(job);
    this.schedule();
    return entry;
  }

  /** Marks a zip as being sent; call the returned function when the response closes. */
  hold(entry: ZipEntry): () => void {
    entry.inUse += 1;
    entry.lastUsed = Date.now();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      entry.inUse -= 1;
      entry.lastUsed = Date.now();
    };
  }

  /** The order waiting jobs would start in. */
  private ordered(jobs: readonly Job[], now: number): Job[] {
    return [...jobs].sort((a, b) => {
      const aged = (j: Job) => (now - j.queuedAt > AGING_MS ? 0 : 1);
      return aged(a) - aged(b) || a.files.length - b.files.length || a.queuedAt - b.queuedAt;
    });
  }

  private pickNext(now: number): Job | undefined {
    const order = this.ordered(this.pending, now);
    const busyOwners = new Set([...this.running].map((j) => j.owner));
    return order[nextIndex(order, (owner) => busyOwners.has(owner))];
  }

  private schedule(): void {
    while (this.running.size < this.limit && this.pending.length > 0) {
      const job = this.pickNext(Date.now());
      if (!job) return;
      this.pending.splice(this.pending.indexOf(job), 1);
      this.running.add(job);
      void this.build(job).finally(() => {
        this.running.delete(job);
        this.adapt(job);
        this.schedule();
      });
    }
  }

  /**
   * Grow the number of simultaneous builds slowly while they succeed, and cut
   * it at once when storage fails or the disk is short: more workers on a
   * struggling link only make every build slower and likelier to time out.
   */
  private adapt(job: Job): void {
    if (job.abandoned) return;
    if (job.entry.state === 'failed' && job.storageFailed) {
      this.cleanStreak = 0;
      if (this.limit > this.minBuilds) {
        this.limit -= 1;
        this.logger.warn(`Zip builds cut to ${this.limit} at once after a storage failure`);
      }
    } else if (job.entry.state === 'ready') {
      if (++this.cleanStreak >= 3 && this.limit < this.maxBuilds && this.pending.length > 0) {
        this.limit += 1;
        this.cleanStreak = 0;
        this.logger.log(`Zip builds raised to ${this.limit} at once`);
      }
    }
  }

  /** Forgets builds nobody is waiting for any more. */
  dropAbandoned(): void {
    const now = Date.now();
    for (const job of [...this.pending]) {
      if (now - job.lastPolled > QUEUED_ABANDON_MS) {
        this.pending.splice(this.pending.indexOf(job), 1);
        this.entries.delete(job.entry.id);
        this.jobs.delete(job.entry.id);
        this.logger.log(`Dropped queued zip "${job.zipName}": nobody waiting`);
      }
    }
    for (const job of this.running) {
      const bytes = (job.out as { bytesWritten?: number } | undefined)?.bytesWritten ?? 0;
      if (bytes !== job.lastBytes) {
        job.lastBytes = bytes;
        job.progressAt = now;
      }
      if (!job.abandoned && job.startedAt > 0 && now - job.progressAt > STALL_MS) {
        // Storage is not answering: free the slot so the queue moves and the
        // client gets a clear "try again" instead of waiting in line for ever.
        job.storageFailed = true;
        job.progressAt = now;
        job.out?.destroy(new Error('Storage unavailable: build stalled'));
        this.logger.warn(`Stopped stalled zip "${job.zipName}": no progress for 3 minutes`);
      }
      if (!job.abandoned && now - job.lastPolled > BUILDING_ABANDON_MS) {
        job.abandoned = true;
        job.out?.destroy(new Error('nobody waiting'));
        this.logger.log(`Stopped building zip "${job.zipName}": nobody waiting`);
      }
    }
  }

  private othersBytes(except: ZipEntry): number {
    let total = 0;
    for (const e of this.entries.values()) {
      if (e !== except && e.state === 'ready') total += e.size;
    }
    return total;
  }

  /**
   * Drops idle ready zips until `need` fits: the same owner's first, least
   * recently used first, then other owners' that nobody has used for a while.
   * One photographer's big albums never push out a zip another photographer's
   * client was just sent the link to.
   */
  private async makeRoom(except: ZipEntry, need: number): Promise<boolean> {
    const now = Date.now();
    const own = (e: ZipEntry) => (e.owner === except.owner ? 0 : 1);
    const idle = [...this.entries.values()]
      .filter(
        (e) =>
          e !== except &&
          e.state === 'ready' &&
          e.inUse === 0 &&
          (e.owner === except.owner || now - e.lastUsed > OTHERS_KEPT_MS),
      )
      .sort((a, b) => own(a) - own(b) || a.lastUsed - b.lastUsed);
    let used = this.othersBytes(except);
    for (const e of idle) {
      if (used + need <= this.maxBytes) break;
      await this.drop(e);
      used -= e.size;
    }
    return used + need <= this.maxBytes;
  }

  private async drop(e: ZipEntry): Promise<void> {
    this.entries.delete(e.id);
    this.jobs.delete(e.id);
    await rm(e.path, { force: true }).catch(() => undefined);
  }

  private async freeBytes(): Promise<number> {
    try {
      const fs = await statfs(this.dir);
      return Number(fs.bavail) * Number(fs.bsize);
    } catch {
      return Number.POSITIVE_INFINITY;
    }
  }

  private async build(job: Job): Promise<void> {
    const { entry, zipName, files, open, reopen } = job;
    const part = `${entry.path}.${Date.now()}.part`;
    const fail = async (why: string) => {
      await rm(part, { force: true }).catch(() => undefined);
      if (job.abandoned) {
        // Nobody asked for this any more; leave no trace so a later visit starts fresh.
        this.entries.delete(entry.id);
        this.jobs.delete(entry.id);
        return;
      }
      this.logger.error(`Zip "${zipName}" not built: ${why}`);
      entry.state = 'failed';
      entry.failedAt = Date.now();
    };
    try {
      await mkdir(this.dir, { recursive: true });
      if ((await this.freeBytes()) < this.minFreeBytes) {
        this.limit = this.minBuilds;
        this.sweep().catch(() => undefined);
        return await fail('host disk is below the free-space floor');
      }
      entry.state = 'building';
      job.startedAt = Date.now();
      const out = createWriteStream(part);
      // Every way a build is stopped (the stall and abandon checks, a full
      // cache, a storage failure in zipInto) destroys this stream with an
      // error, often before finished(out) below is listening. An 'error' event
      // nobody listens for is an uncaught exception: it ended the whole API,
      // and every download in flight with it. finished(out) still rejects
      // with the error, so the failure is handled there as before.
      out.on('error', () => undefined);
      job.out = out;
      const guard = (done: number) => {
        entry.done = done;
        job.progressAt = Date.now();
        // The final size is not known ahead of time, so check as it grows.
        if (this.othersBytes(entry) + out.bytesWritten > this.maxBytes) {
          void this.makeRoom(entry, out.bytesWritten).then((ok) => {
            if (!ok) out.destroy(new Error('zip cache is full'));
          });
        }
      };
      const skipped = await zipInto(out, zipName, files, open, this.logger, {
        retry: { attempts: 3, delayMs: this.retryDelayMs },
        onProgress: guard,
        reopen,
      });
      await finished(out);
      if (skipped > 0) {
        job.storageFailed = true;
        return await fail(`${skipped} entr${skipped === 1 ? 'y' : 'ies'} unreadable`);
      }
      await rename(part, entry.path);
      entry.size = (await stat(entry.path)).size;
      entry.done = entry.total;
      entry.state = 'ready';
      entry.lastUsed = Date.now();
      this.jobs.delete(entry.id);
      this.logger.log(`Zip "${zipName}" ready: ${(entry.size / 1024 ** 3).toFixed(2)} GB`);
      if (this.othersBytes(entry) + entry.size > this.maxBytes) {
        await this.makeRoom(entry, entry.size);
      }
    } catch (err) {
      // A storage outage aborts the zip with this message (see zipInto).
      if (String(err).includes('Storage unavailable')) job.storageFailed = true;
      await fail(String(err));
    }
  }

  /** Removes zips nobody has downloaded for a while, and stray partials. */
  async sweep(): Promise<void> {
    const now = Date.now();
    for (const e of [...this.entries.values()]) {
      if (e.state === 'ready' && e.inUse === 0 && now - e.lastUsed > this.ttlMs) {
        await this.drop(e);
      } else if (e.state === 'failed' && now - (e.failedAt ?? 0) > 600_000) {
        this.entries.delete(e.id);
        this.jobs.delete(e.id);
      }
    }
    for (const name of await readdir(this.dir).catch(() => [] as string[])) {
      if (!name.endsWith('.part')) continue;
      const info = await stat(join(this.dir, name)).catch(() => null);
      if (info && now - info.mtimeMs > 3_600_000) await rm(join(this.dir, name), { force: true });
    }
  }
}
