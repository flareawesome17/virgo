import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  Inject,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
  Optional,
} from '@nestjs/common';
import { DatabaseService } from '../database/database.service';

/** Provided as true in a media worker's process, and nowhere else. */
export const IS_MEDIA_WORKER = Symbol('IS_MEDIA_WORKER');

/** How often a worker says it is there, and the API looks for one. */
const LOOK_EVERY_MS = 10_000;

/** A worker not seen for this long is taken for gone. Several missed beats. */
export const WORKER_GONE_SECONDS = 45;

/** Rows of workers that stopped are kept this long. See migration 143. */
const KEEP_STOPPED_DAYS = 3;

/** Touched on every beat that lands; the container's health check reads its age. */
export const ALIVE_FILE = join(tmpdir(), 'media-worker.alive');

export const BEAT_SQL = `insert into media_workers (id, version) values ($1, $2)
  on conflict (id) do update set seen_at = now(), stopped_at = null`;

export const LIVE_WORKERS_SQL = `select count(*)::int as live
   from media_workers
  where stopped_at is null
    and seen_at > now() - ($1 * interval '1 second')`;

/**
 * Whether this process is the one making previews and films.
 *
 * A media worker always is. The API is only while no worker has been seen for
 * WORKER_GONE_SECONDS, so uploads are still finished on a server that has no
 * workers yet, in development, and when every worker has stopped.
 *
 * Nothing breaks when both believe it is theirs for a moment: every file is
 * claimed in the database before it is worked on. So when the API cannot tell,
 * it does the work.
 */
@Injectable()
export class MediaDutyService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(MediaDutyService.name);
  private readonly id = `${hostname()}-${randomUUID().slice(0, 8)}`;
  private readonly isWorker: boolean;
  private onDuty = true;
  private announced = false;
  private stopping = false;
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly db: DatabaseService,
    @Optional() @Inject(IS_MEDIA_WORKER) isWorker?: boolean,
  ) {
    this.isWorker = isWorker ?? false;
  }

  /** Whether to take the next file. */
  get mine(): boolean {
    return this.onDuty && !this.stopping;
  }

  /** Whether this process is a worker rather than the API. */
  get worker(): boolean {
    return this.isWorker;
  }

  async onApplicationBootstrap(): Promise<void> {
    await this.look();
    this.timer = setInterval(() => void this.look(), LOOK_EVERY_MS);
  }

  /** One beat from a worker, or one look round from the API. Never throws. */
  async look(): Promise<void> {
    if (this.stopping) return;
    try {
      if (this.isWorker) await this.beat();
      else await this.lookForWorkers();
    } catch (error) {
      this.logger.warn(
        `Could not ${this.isWorker ? 'report in' : 'look for media workers'}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private async beat(): Promise<void> {
    await this.db.query(BEAT_SQL, [this.id, process.env.APP_VERSION?.trim() || null]);
    await writeFile(ALIVE_FILE, '');
    if (this.announced) return;
    this.announced = true;
    this.logger.log(`Media worker ${this.id} is taking uploads`);
    await this.db.query(
      `delete from media_workers where seen_at < now() - ($1 * interval '1 day')`,
      [KEEP_STOPPED_DAYS],
    );
  }

  private async lookForWorkers(): Promise<void> {
    const row = await this.db.queryOne<{ live: number }>(LIVE_WORKERS_SQL, [WORKER_GONE_SECONDS]);
    const live = row?.live ?? 0;
    const onDuty = live === 0;
    if (onDuty !== this.onDuty || !this.announced) {
      this.logger.log(
        onDuty
          ? 'No media worker is running, so previews and films are made here'
          : `Leaving previews and films to ${live} media worker(s)`,
      );
    }
    this.announced = true;
    this.onDuty = onDuty;
  }

  async onModuleDestroy(): Promise<void> {
    this.stopping = true;
    clearInterval(this.timer);
    if (!this.isWorker) return;
    // Said out loud, so whoever is left does not wait to notice.
    await this.db
      .query('update media_workers set stopped_at = now() where id = $1', [this.id])
      .catch(() => undefined);
  }
}
