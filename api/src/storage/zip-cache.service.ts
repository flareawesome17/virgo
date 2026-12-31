import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
import { createWriteStream, type WriteStream } from 'node:fs';
import { mkdir, readdir, rename, rm, stat, statfs } from 'node:fs/promises';
import { join } from 'node:path';
import { finished } from 'node:stream/promises';
import { DownloadCacheService, ZIPS_SUBDIR } from './download-cache.service';
import { DownloadDutyService } from './download-duty.service';
import { zipInto } from './zip';
import { placeInLine } from './zip-line';
import { type ClaimedZip, type ZipFile, type ZipRow, ZipStore } from './zip-store';

export type { ZipFile } from './zip-store';

/** A zip as it was when it was asked for. */
export interface ZipEntry extends ZipRow {
  path: string;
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

/** A build going on in this process. */
interface Build {
  zip: ClaimedZip;
  out?: WriteStream;
  /** Entries fully written. */
  done: number;
  /** Set when it was stopped on purpose, and why. */
  stopped?: 'nobody waiting' | 'not ours' | 'closing';
  storageFailed: boolean;
  /** Last time the build moved: a file finished or bytes were written. */
  progressAt: number;
  lastBytes: number;
}

/**
 * A queued zip nobody has asked about for this long is dropped, and a build is
 * stopped, saving storage egress. Generous on purpose: the waiting page is
 * what asks, and a phone stops refreshing a page left in the background, so a
 * client who goes to Messenger while a big album is prepared must still have
 * their place when they come back.
 */
const ABANDONED_SECONDS = 30 * 60;
/** A build that has written nothing and finished no file for this long is stuck on storage. */
const STALL_MS = 3 * 60_000;
/** How often a build says how far it is, and hears whether to go on. */
const REPORT_EVERY_MS = 2_000;
/** How often to look for a zip somebody asked another process for. */
const LOOK_EVERY_MS = 1_000;
/** How often a zip being sent is kept from being removed. Well inside HELD_SECONDS. */
const HOLD_EVERY_MS = 60_000;
/**
 * Zips one owner may have waiting to start, and all owners together. Every
 * selection and part link is its own zip, so without a cap one link could
 * queue builds without end, each a full read of the files from storage.
 */
const MAX_WAITING_PER_OWNER = 10;
const MAX_WAITING = 200;

/** Thrown by request when no more builds can wait; the client tries again later. */
export class ZipQueueFullError extends Error {
  constructor() {
    super('Too many downloads are being prepared');
  }
}

/**
 * Zips built ahead of the download, on this host's disk.
 *
 * A zip streamed live has no size and cannot be resumed, so one storage
 * hiccup in the middle of a 5 GB wedding ended the whole download. A finished
 * zip on disk is an ordinary file: it has a length, it honours Range, a
 * download manager can split it and Chrome's Resume works.
 *
 * The list of them is in Postgres (ZipStore), and the files are on a volume
 * every process here shares. So whichever process a client reaches can tell
 * them how their zip is getting on and send it when it is ready, whoever built
 * it; the waiting ones are taken by whichever builder is free, in the order
 * zip-line.ts gives; and a restart loses neither the list nor the files.
 *
 * Bounded so it can never be what fills the disk: a total cap, a lifetime
 * after the last download, one copy per distinct album and file set, and a
 * zip that is being downloaded is never evicted. A zip with any unreadable
 * entry is thrown away rather than cached, so a client is never handed a
 * quietly incomplete album.
 *
 * - Adaptive: the number of builds at once in this process rises while builds
 *   succeed and drops when storage starts failing or the disk runs low, within
 *   DOWNLOAD_ZIP_BUILDS_MIN..MAX.
 * - No wasted work: a build whose client has gone (nobody has opened the link
 *   for half an hour) is dropped, and a running one is stopped.
 * - A builder that stops hands its zips back; one that dies is found out by
 *   its lease, and another builds them.
 */
@Injectable()
export class ZipCacheService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(ZipCacheService.name);
  private readonly dir: string;
  private readonly maxBytes: number;
  private readonly minFreeBytes: number;
  private readonly ttlSeconds: number;
  private readonly retryDelayMs: number;
  private readonly minBuilds: number;
  private readonly maxBuilds: number;
  private limit: number;
  private cleanStreak = 0;
  private readonly builds = new Map<string, Build>();
  private readonly building = new Set<Promise<void>>();
  private readonly timers: NodeJS.Timeout[] = [];
  private filling = false;
  private reporting = false;
  private closing = false;

  constructor(
    config: ConfigService,
    private readonly store: ZipStore,
    private readonly cache: DownloadCacheService,
    private readonly duty: DownloadDutyService,
  ) {
    this.dir = join(config.get<string>('DOWNLOAD_CACHE_DIR', '/srv/dlcache'), ZIPS_SUBDIR);
    this.maxBytes = Number(config.get('DOWNLOAD_ZIP_MAX_GB', '30')) * 1024 ** 3;
    this.minFreeBytes = Number(config.get('DOWNLOAD_ZIP_MIN_FREE_GB', '15')) * 1024 ** 3;
    this.ttlSeconds = Number(config.get('DOWNLOAD_ZIP_TTL_HOURS', '6')) * 3_600;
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

  /** How many builds this process may run at once right now. */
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

  onApplicationBootstrap(): void {
    if (!this.enabled) return;
    const every = (ms: number, run: () => Promise<unknown>) => {
      const timer = setInterval(() => void run(), ms);
      timer.unref();
      this.timers.push(timer);
    };
    every(LOOK_EVERY_MS, () => this.fill());
    every(REPORT_EVERY_MS, () => this.reportBuilds());
    every(60_000, () => this.dropStale());
    every(600_000, () => this.sweep());
  }

  /** Hands back what it was building. Safe to call more than once. */
  async close(): Promise<void> {
    this.closing = true;
    this.timers.splice(0).forEach(clearInterval);
    for (const build of this.builds.values()) this.stop(build, 'closing');
    await Promise.all(this.building);
  }

  onModuleDestroy(): Promise<void> {
    return this.close();
  }

  private pathOf(id: string): string {
    return join(this.dir, `${id}.zip`);
  }

  private entry(row: ZipRow): ZipEntry {
    return { ...row, path: this.pathOf(row.id) };
  }

  /**
   * This zip, put in line if there is none. A recent failure is returned as it
   * is for a minute so a client's refresh loop does not hammer a broken
   * storage link; after that the next request tries again. `owner` is whose
   * album it is, for taking turns.
   */
  async request(owner: string, zipName: string, files: readonly ZipFile[]): Promise<ZipEntry> {
    const id = ZipCacheService.idFor(zipName, files);
    // Twice, for when somebody else queues the same zip in between.
    for (let tries = 0; ; tries++) {
      const known = await this.store.ask(id);
      const fileGone = known?.state === 'ready' && !(await this.onDisk(known));
      if (known && !fileGone) return this.entry(known);
      if (fileGone) this.logger.warn(`Zip "${zipName}" is no longer on disk; building it again`);

      const waiting = await this.store.waiting(owner);
      if (waiting.all >= MAX_WAITING || waiting.owners >= MAX_WAITING_PER_OWNER) {
        throw new ZipQueueFullError();
      }
      const sized = files.every((f) => (f.size ?? 0) > 0);
      const queued = await this.store.queue(
        {
          id,
          owner,
          zipName,
          files,
          totalBytes: sized ? files.reduce((sum, f) => sum + (f.size ?? 0), 0) : null,
        },
        fileGone,
      );
      if (queued) {
        void this.fill();
        return this.entry(queued);
      }
      if (tries > 0) throw new Error(`Zip "${zipName}" could not be put in line`);
    }
  }

  private async onDisk(zip: ZipRow): Promise<boolean> {
    try {
      return (await stat(this.pathOf(zip.id))).size === zip.bytes;
    } catch {
      return false;
    }
  }

  /** Everything the waiting page says about a zip that is not ready. */
  async progress(entry: ZipEntry): Promise<ZipProgress> {
    let position = 0;
    if (entry.state === 'queued') {
      const { waiting, running } = await this.store.line();
      position = placeInLine(entry.id, waiting, running);
    }
    return {
      done: entry.done,
      total: entry.total,
      bytes: entry.state === 'building' ? entry.bytes : 0,
      totalBytes: entry.totalBytes ?? undefined,
      position,
      etaSeconds: etaSeconds(entry),
    };
  }

  /** Marks a zip as being sent; call the returned function when the response closes. */
  hold(entry: ZipEntry): () => void {
    const keep = () =>
      void this.store
        .hold(entry.id)
        .catch((err) => this.logger.warn(`Zip being sent not marked so: ${String(err)}`));
    // Asking for it held it already; see ZipStore.ask.
    const timer = setInterval(keep, HOLD_EVERY_MS);
    timer.unref();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      clearInterval(timer);
      keep();
    };
  }

  /** Takes the next zips in line while there is room for one more here. */
  async fill(): Promise<void> {
    if (this.filling) return;
    this.filling = true;
    try {
      while (!this.closing && this.duty.mine && this.builds.size < this.limit) {
        const zip = await this.store.claim(this.duty.id, [...this.builds.keys()], this.maxBytes);
        if (!zip) return;
        this.start(zip);
      }
    } catch (err) {
      this.logger.warn(`Could not look for zips to build: ${String(err)}`);
    } finally {
      this.filling = false;
    }
  }

  private start(zip: ClaimedZip): void {
    const build: Build = {
      zip,
      done: 0,
      storageFailed: false,
      progressAt: Date.now(),
      lastBytes: 0,
    };
    // Claimed while this process was being told to stop.
    if (this.closing) build.stopped = 'closing';
    this.builds.set(zip.id, build);
    const run = this.build(build)
      .catch((err) => this.logger.error(`Zip "${zip.zipName}" ended badly: ${String(err)}`))
      .finally(() => {
        this.builds.delete(zip.id);
        this.building.delete(run);
        void this.fill();
      });
    this.building.add(run);
  }

  private stop(build: Build, why: NonNullable<Build['stopped']>): void {
    build.stopped ??= why;
    build.out?.destroy(new Error(why));
  }

  private async build(build: Build): Promise<void> {
    const { zip } = build;
    const part = `${this.pathOf(zip.id)}.${this.duty.id}.part`;
    let why: string | undefined;
    try {
      await mkdir(this.dir, { recursive: true });
      if ((await this.freeBytes()) < this.minFreeBytes) {
        this.limit = this.minBuilds;
        void this.sweep();
        throw new Error('host disk is below the free-space floor');
      }
      // Told to stop before there was anything to stop.
      if (build.stopped) throw new Error(build.stopped);
      const out = createWriteStream(part);
      // Every way a build is stopped (the stall and abandon checks, a full
      // cache, a storage failure in zipInto) destroys this stream with an
      // error, often before finished(out) below is listening. An 'error' event
      // nobody listens for is an uncaught exception: it ended the whole API,
      // and every download in flight with it. finished(out) still rejects
      // with the error, so the failure is handled there as before.
      out.on('error', () => undefined);
      build.out = out;
      const skipped = await zipInto(
        out,
        zip.zipName,
        zip.files,
        async (key) => (await this.cache.open(key)).stream,
        this.logger,
        {
          retry: { attempts: 3, delayMs: this.retryDelayMs },
          onProgress: (done) => {
            build.done = done;
            build.progressAt = Date.now();
          },
          reopen: (key, from) => this.cache.openFrom(key, from),
        },
      );
      await finished(out);
      if (skipped > 0) {
        build.storageFailed = true;
        throw new Error(`${skipped} entr${skipped === 1 ? 'y' : 'ies'} unreadable`);
      }
      const kept = await this.store.finish(zip.id, this.duty.id, async () => {
        await rename(part, this.pathOf(zip.id));
        return (await stat(this.pathOf(zip.id))).size;
      });
      if (!kept) build.stopped ??= 'not ours';
    } catch (err) {
      // A storage outage aborts the zip with this message (see zipInto).
      if (String(err).includes('Storage unavailable')) build.storageFailed = true;
      why = String(err);
    }

    if (why === undefined && !build.stopped) {
      this.logger.log(`Zip "${zip.zipName}" ready: ${gb(build.out?.bytesWritten ?? 0)}`);
      this.adapt(true);
      await this.store.makeRoom(zip, this.maxBytes, this.remove);
      return;
    }
    await rm(part, { force: true }).catch(() => undefined);
    switch (build.stopped) {
      case 'closing':
        return this.store.handBack(zip.id, this.duty.id);
      case 'nobody waiting':
        return this.store.forget(zip.id, this.duty.id);
      case 'not ours':
        this.logger.warn(`Zip "${zip.zipName}" was taken over by another builder`);
        return;
      default:
        this.logger.error(`Zip "${zip.zipName}" not built: ${why}`);
        if (build.storageFailed) this.adapt(false);
        return this.store.fail(zip.id, this.duty.id, why ?? 'unknown');
    }
  }

  private readonly remove = async (id: string): Promise<void> => {
    await rm(this.pathOf(id), { force: true }).catch(() => undefined);
  };

  /** Has every build going on here report in. */
  async reportBuilds(): Promise<void> {
    if (this.reporting) return;
    this.reporting = true;
    try {
      await Promise.all([...this.builds.values()].map((build) => this.report(build)));
    } finally {
      this.reporting = false;
    }
  }

  /**
   * Says how far a build is and hears what it should know: whether it is still
   * this process's, whether anybody is waiting, and whether it all fits. Stops
   * the build when not, or when it has stopped moving. Never throws: while the
   * database is away the build goes on, and is somebody else's if that lasts
   * longer than its lease.
   */
  private async report(build: Build): Promise<void> {
    const { zip, out } = build;
    const bytes = out?.bytesWritten ?? 0;
    if (bytes !== build.lastBytes) {
      build.lastBytes = bytes;
      build.progressAt = Date.now();
    }
    if (Date.now() - build.progressAt > STALL_MS) {
      // Storage is not answering: free the slot so the queue moves and the
      // client gets a clear "try again" instead of waiting in line for ever.
      build.storageFailed = true;
      build.progressAt = Date.now();
      this.logger.warn(`Stopped stalled zip "${zip.zipName}": no progress for 3 minutes`);
      out?.destroy(new Error('Storage unavailable: build stalled'));
      return;
    }
    try {
      const news = await this.store.report(zip.id, this.duty.id, build.done, bytes);
      if (!news) {
        // Finished meanwhile, or somebody else's now. A build that is done
        // no longer minds being stopped.
        if (!out?.writableFinished) this.stop(build, 'not ours');
      } else if (news.idleSeconds > ABANDONED_SECONDS) {
        this.logger.log(`Stopped building zip "${zip.zipName}": nobody waiting`);
        this.stop(build, 'nobody waiting');
      } else if (
        news.usedBytes > this.maxBytes &&
        !(await this.store.makeRoom(zip, this.maxBytes, this.remove))
      ) {
        // The final size is not known ahead of time, so this is checked as it grows.
        out?.destroy(new Error('zip cache is full'));
      }
    } catch (err) {
      this.logger.warn(`Zip "${zip.zipName}" could not report in: ${String(err)}`);
    }
  }

  /**
   * Grow the number of simultaneous builds slowly while they succeed, and cut
   * it at once when storage fails or the disk is short: more workers on a
   * struggling link only make every build slower and likelier to time out.
   */
  private adapt(built: boolean): void {
    if (!built) {
      this.cleanStreak = 0;
      if (this.limit > this.minBuilds) {
        this.limit -= 1;
        this.logger.warn(`Zip builds cut to ${this.limit} at once after a storage failure`);
      }
      return;
    }
    // Only when every place was taken: otherwise one more would sit empty.
    if (++this.cleanStreak >= 3 && this.limit < this.maxBuilds && this.builds.size >= this.limit) {
      this.limit += 1;
      this.cleanStreak = 0;
      this.logger.log(`Zip builds raised to ${this.limit} at once`);
    }
  }

  /** Forgets zips nobody is waiting for any more. */
  async dropStale(): Promise<void> {
    if (!this.duty.mine) return;
    try {
      const dropped = await this.store.dropStale(ABANDONED_SECONDS);
      if (dropped > 0) this.logger.log(`Dropped ${dropped} queued zip(s): nobody waiting`);
    } catch (err) {
      this.logger.warn(`Zip queue not tidied: ${String(err)}`);
    }
  }

  private async freeBytes(): Promise<number> {
    try {
      const fs = await statfs(this.dir);
      return Number(fs.bavail) * Number(fs.bsize);
    } catch {
      return Number.POSITIVE_INFINITY;
    }
  }

  /** Removes zips nobody has downloaded for a while, and files with no row. */
  async sweep(): Promise<void> {
    if (!this.duty.mine) return;
    try {
      await this.store.dropExpired(this.ttlSeconds, this.remove);
      const age = async (name: string) => {
        const info = await stat(join(this.dir, name)).catch(() => null);
        return info ? Date.now() - info.mtimeMs : 0;
      };
      const zips: { id: string; old: boolean }[] = [];
      for (const name of await readdir(this.dir)) {
        if (name.endsWith('.part')) {
          // A build that is going on writes to its own all the time.
          if ((await age(name)) > 3_600_000) await rm(join(this.dir, name), { force: true });
        } else if (name.endsWith('.zip')) {
          zips.push({ id: name.slice(0, -'.zip'.length), old: (await age(name)) > 600_000 });
        }
      }
      for (const id of await this.store.reconcile(zips)) await this.remove(id);
    } catch (err) {
      this.logger.warn(`Zips not swept: ${String(err)}`);
    }
  }
}

const gb = (bytes: number) => `${(bytes / 1024 ** 3).toFixed(2)} GB`;

/**
 * Rough seconds left for a running build, from its own pace; undefined until
 * known. By bytes when the album's sizes are known: one film can be most of
 * an album, so a count of files says little about the time left.
 */
export function etaSeconds(
  zip: Pick<ZipRow, 'state' | 'buildingSeconds' | 'bytes' | 'totalBytes' | 'done' | 'total'>,
): number | undefined {
  if (zip.state !== 'building' || zip.buildingSeconds === null) return undefined;
  if (zip.totalBytes) {
    if (zip.buildingSeconds < 5 || zip.bytes < 1024 ** 2) return undefined;
    return Math.round((zip.buildingSeconds / zip.bytes) * Math.max(0, zip.totalBytes - zip.bytes));
  }
  if (zip.done < 2) return undefined;
  return Math.round((zip.buildingSeconds / zip.done) * (zip.total - zip.done));
}
