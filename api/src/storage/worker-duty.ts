import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import type { DatabaseService } from '../database/database.service';

/** How often a worker says it is there, and the API looks for one. */
const LOOK_EVERY_MS = 10_000;

/** A worker not seen for this long is taken for gone. Several missed beats. */
export const WORKER_GONE_SECONDS = 45;

/** Rows of workers that stopped are kept this long. See migration 143. */
const KEEP_STOPPED_DAYS = 3;

/** The kinds of worker, each with a table of its own to report in to. */
export type WorkerTable = 'media_workers' | 'download_workers' | 'upload_workers';

export const beatSql = (table: WorkerTable) => `insert into ${table} (id, version) values ($1, $2)
  on conflict (id) do update set seen_at = now(), stopped_at = null`;

/** $1 = WORKER_GONE_SECONDS. */
export const liveWorkersSql = (table: WorkerTable) => `select count(*)::int as live
   from ${table}
  where stopped_at is null
    and seen_at > now() - ($1 * interval '1 second')`;

/** What the log lines say about one kind of worker. */
export interface DutyWords {
  /** "Media worker" */
  worker: string;
  /** "taking uploads" */
  doing: string;
  /** "previews and films are made" */
  doneHere: string;
  /** "previews and films" */
  work: string;
}

/**
 * Whether this process is the one doing a kind of work.
 *
 * A worker always is. The API is only while no worker has been seen for
 * WORKER_GONE_SECONDS, so the work is still done on a server that has no
 * workers yet, in development, and when every worker has stopped.
 *
 * Nothing breaks when both believe it is theirs for a moment: everything is
 * claimed in the database before it is worked on. So when the API cannot tell,
 * it does the work.
 */
export abstract class WorkerDuty implements OnApplicationBootstrap, OnModuleDestroy {
  /** This process, as its table and its claims name it. */
  readonly id = `${hostname()}-${randomUUID().slice(0, 8)}`;
  private readonly logger = new Logger(this.constructor.name);
  private onDuty = true;
  private announced = false;
  private stopping = false;
  private timer?: NodeJS.Timeout;

  protected constructor(
    private readonly db: DatabaseService,
    private readonly table: WorkerTable,
    private readonly words: DutyWords,
    private readonly isWorker: boolean,
  ) {}

  /** Whether to take the next piece of work. */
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
        `Could not ${this.isWorker ? 'report in' : `look for ${this.words.worker.toLowerCase()}s`}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private async beat(): Promise<void> {
    await this.db.query(beatSql(this.table), [this.id, process.env.APP_VERSION?.trim() || null]);
    await writeFile(aliveFile(this.table), '');
    if (this.announced) return;
    this.announced = true;
    this.logger.log(`${this.words.worker} ${this.id} is ${this.words.doing}`);
    await this.db.query(
      `delete from ${this.table} where seen_at < now() - ($1 * interval '1 day')`,
      [KEEP_STOPPED_DAYS],
    );
  }

  private async lookForWorkers(): Promise<void> {
    const row = await this.db.queryOne<{ live: number }>(liveWorkersSql(this.table), [
      WORKER_GONE_SECONDS,
    ]);
    const live = row?.live ?? 0;
    const onDuty = live === 0;
    if (onDuty !== this.onDuty || !this.announced) {
      const worker = this.words.worker.toLowerCase();
      this.logger.log(
        onDuty
          ? `No ${worker} is running, so ${this.words.doneHere} here`
          : `Leaving ${this.words.work} to ${live} ${worker}(s)`,
      );
    }
    this.announced = true;
    this.onDuty = onDuty;
  }

  /**
   * Takes nothing more, and says so out loud when this is a worker, so whoever
   * is left does not wait to notice. Safe to call more than once.
   */
  async leave(): Promise<void> {
    if (this.stopping) return;
    this.stopping = true;
    clearInterval(this.timer);
    if (!this.isWorker) return;
    await this.db
      .query(`update ${this.table} set stopped_at = now() where id = $1`, [this.id])
      .catch(() => undefined);
  }

  onModuleDestroy(): Promise<void> {
    return this.leave();
  }
}

/** Touched on every beat that lands; a container's health check reads its age. */
export function aliveFile(table: WorkerTable): string {
  return join(tmpdir(), `${table.slice(0, -1).replace('_', '-')}.alive`);
}
