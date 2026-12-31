import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import { DatabaseService } from '../database/database.service';
import { MailService } from '../mail/mail.service';
import { ownerAlert } from '../mail/mail.templates';
import { LIVE_WORKERS_SQL, WORKER_GONE_SECONDS } from './media-duty.service';

/** A photo is made in seconds. One still waiting after this is a problem. */
const PHOTO_LATE_MINUTES = 15;

/** A long film takes minutes, and a wedding's worth of them an hour or two. */
const FILM_LATE_HOURS = 2;

/**
 * Waiting that long is only a problem when nothing is being finished: three
 * thousand photos sent at once are late and perfectly well. Past the longer
 * times it is one however busy the workers are.
 */
const PHOTO_STILL_MINUTES = 10;
const FILM_STILL_MINUTES = 60;
const PHOTO_TOO_LATE_HOURS = 6;
const FILM_TOO_LATE_HOURS = 24;

/** Workers seen this lately should still be there. See problemsIn. */
const WORKERS_KNOWN_DAYS = 3;

/** This many photos failed in an hour, and at least this share of them all. */
const FAILURES = 5;
const FAILURE_SHARE = 0.25;

/**
 * How many checks running, five minutes apart, a problem is there or gone
 * before anybody is told. One look can catch a deploy or a burst of uploads.
 */
const CHECKS_TO_OPEN = 2;
const CHECKS_TO_CLOSE = 2;

/** A problem that is not over is sent again after this long. */
const REMIND_HOURS = 24;

/**
 * What the queue looks like, in one read.
 *
 * Late photos are counted among those uploaded in the last three days, so an
 * old one that is asked for again is not taken for one nobody made. $1 =
 * PHOTO_LATE_MINUTES, $2 = FILM_LATE_HOURS, $3 = PHOTO_STILL_MINUTES, $4 =
 * FILM_STILL_MINUTES, $5 = PHOTO_TOO_LATE_HOURS, $6 = FILM_TOO_LATE_HOURS.
 */
export const MEDIA_HEALTH_SQL = `select
    count(*) filter (
      where processing_status = 'pending' and content_type like 'image/%'
        and created_at < now() - ($1 * interval '1 minute')
        and created_at > now() - interval '3 days'
    )::int as photos_late,
    count(*) filter (
      where processing_status = 'pending'
        and (content_type is null or content_type not like 'image/%')
        and coalesce(next_processing_at, created_at) < now() - ($2 * interval '1 hour')
    )::int as films_late,
    count(*) filter (
      where processing_status = 'pending' and content_type like 'image/%'
        and created_at < now() - ($5 * interval '1 hour')
        and created_at > now() - interval '3 days'
    )::int as photos_too_late,
    count(*) filter (
      where processing_status = 'pending'
        and (content_type is null or content_type not like 'image/%')
        and coalesce(next_processing_at, created_at) < now() - ($6 * interval '1 hour')
    )::int as films_too_late,
    count(*) filter (
      where processing_status = 'ready' and content_type like 'image/%'
        and processed_at > now() - ($3 * interval '1 minute')
    )::int as photos_moving,
    count(*) filter (
      where processing_status = 'ready'
        and (content_type is null or content_type not like 'image/%')
        and processed_at > now() - ($4 * interval '1 minute')
    )::int as films_moving,
    count(*) filter (
      where processing_status = 'failed' and content_type like 'image/%'
        and processed_at > now() - interval '1 hour' and created_at > now() - interval '1 day'
    )::int as photos_failed,
    count(*) filter (
      where processing_status in ('ready', 'failed') and content_type like 'image/%'
        and processed_at > now() - interval '1 hour' and created_at > now() - interval '1 day'
    )::int as photos_done
  from user_files
 where processing_status = 'pending'
    or processed_at > now() - interval '1 hour'`;

export interface MediaHealth {
  photos_late: number;
  films_late: number;
  photos_too_late: number;
  films_too_late: number;
  /** Finished in the last PHOTO_STILL_MINUTES, and FILM_STILL_MINUTES. */
  photos_moving: number;
  films_moving: number;
  photos_failed: number;
  photos_done: number;
  /** Workers seen in the last WORKER_GONE_SECONDS, and in the last few days. */
  live: number;
  known: number;
  /** How many there should be: MEDIA_WORKERS. Null when it is not set. */
  expected: number | null;
}

export type MediaProblem = 'photos-late' | 'films-late' | 'photos-failing' | 'workers-down';

const PROBLEMS: Record<MediaProblem, string> = {
  'photos-late': 'Photos are waiting too long for their thumbnails',
  'films-late': 'Films are waiting too long to be prepared',
  'photos-failing': 'Many new photos are failing to get a thumbnail',
  'workers-down': 'A media worker has stopped',
};

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** What is wrong, in words for an owner. Empty when nothing is. */
export function problemsIn(health: MediaHealth): Map<MediaProblem, string> {
  const problems = new Map<MediaProblem, string>();
  if (health.photos_too_late > 0 || (health.photos_late > 0 && health.photos_moving === 0)) {
    problems.set(
      'photos-late',
      `${count(health.photos_late, 'photo has', 'photos have')} waited more than ${PHOTO_LATE_MINUTES} minutes for a thumbnail. The uploads themselves are safe. Either storage cannot be reached, or more is being uploaded than the workers can keep up with.`,
    );
  }
  if (health.films_too_late > 0 || (health.films_late > 0 && health.films_moving === 0)) {
    problems.set(
      'films-late',
      `${count(health.films_late, 'film or sound file has', 'films or sound files have')} waited more than ${FILM_LATE_HOURS} hours to be prepared. The uploads themselves are safe, and they show as "Preparing" until then.`,
    );
  }
  if (
    health.photos_failed >= FAILURES &&
    health.photos_failed >= health.photos_done * FAILURE_SHARE
  ) {
    problems.set(
      'photos-failing',
      `${health.photos_failed} of the ${health.photos_done} new photos handled in the last hour could not be given a thumbnail. They are tried again by themselves, and the uploads are safe. The API or media worker log says why each one failed.`,
    );
  }
  // Not set: this server has workers if any were here lately. Set to 0, or
  // not seen for days: they were taken away on purpose.
  const wanted = health.expected ?? (health.known > 0 ? 1 : 0);
  if (health.live < wanted) {
    problems.set(
      'workers-down',
      health.live === 0
        ? 'No media worker is running. The API is making thumbnails and films itself for now, so uploads are still finished, but a busy day will slow the whole app down.'
        : `Only ${health.live} of ${wanted} media workers ${health.live === 1 ? 'is' : 'are'} running. Uploads are still finished, but more slowly.`,
    );
  }
  return problems;
}

interface OpenAlert {
  name: string;
  last_sent_at: Date | null;
  due: boolean;
}

/**
 * Emails the console's owners when uploaded photos and films stop being
 * finished, and again when it is over.
 *
 * From 27 to 31 December 2026 no thumbnail could be made, and the only sign
 * was a line in the log for each photo. This runs in the API alone: it is
 * what is still there when every worker has stopped.
 */
@Injectable()
export class MediaAlertsService {
  private readonly logger = new Logger(MediaAlertsService.name);
  private readonly expected: number | null;
  private readonly seen = new Map<string, number>();
  private readonly gone = new Map<string, number>();
  private running = false;

  constructor(
    private readonly db: DatabaseService,
    private readonly mail: MailService,
    config: ConfigService,
  ) {
    const setting = config.get<string>('MEDIA_WORKERS')?.trim();
    const workers = Number(setting);
    this.expected = setting && Number.isInteger(workers) && workers >= 0 ? workers : null;
  }

  @Cron(CronExpression.EVERY_5_MINUTES)
  async check(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const problems = problemsIn(await this.health());
      const open = await this.db.query<OpenAlert>(
        `select name, last_sent_at,
                (last_sent_at is null
                 or last_sent_at < now() - ($1 * interval '1 hour')) as due
           from ops_alerts`,
        [REMIND_HOURS],
      );
      for (const name of Object.keys(PROBLEMS) as MediaProblem[]) {
        const detail = problems.get(name);
        const alert = open.find((row) => row.name === name);
        if (detail) await this.stillThere(name, detail, alert);
        else await this.notThere(name, alert);
      }
    } catch (error) {
      this.logger.warn(
        `Media check stopped: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      this.running = false;
    }
  }

  private async health(): Promise<MediaHealth> {
    const queue = await this.db.queryOne<Omit<MediaHealth, 'live' | 'known' | 'expected'>>(
      MEDIA_HEALTH_SQL,
      [
        PHOTO_LATE_MINUTES,
        FILM_LATE_HOURS,
        PHOTO_STILL_MINUTES,
        FILM_STILL_MINUTES,
        PHOTO_TOO_LATE_HOURS,
        FILM_TOO_LATE_HOURS,
      ],
    );
    const live = await this.db.queryOne<{ live: number }>(LIVE_WORKERS_SQL, [WORKER_GONE_SECONDS]);
    const known = await this.db.queryOne<{ known: number }>(
      `select count(*)::int as known from media_workers
        where seen_at > now() - ($1 * interval '1 day')`,
      [WORKERS_KNOWN_DAYS],
    );
    return {
      photos_late: queue?.photos_late ?? 0,
      films_late: queue?.films_late ?? 0,
      photos_too_late: queue?.photos_too_late ?? 0,
      films_too_late: queue?.films_too_late ?? 0,
      photos_moving: queue?.photos_moving ?? 0,
      films_moving: queue?.films_moving ?? 0,
      photos_failed: queue?.photos_failed ?? 0,
      photos_done: queue?.photos_done ?? 0,
      live: live?.live ?? 0,
      known: known?.known ?? 0,
      expected: this.expected,
    };
  }

  private async stillThere(name: MediaProblem, detail: string, alert?: OpenAlert): Promise<void> {
    this.gone.delete(name);
    const times = (this.seen.get(name) ?? 0) + 1;
    this.seen.set(name, times);
    if (!alert) {
      if (times < CHECKS_TO_OPEN) return;
      this.logger.error(`${PROBLEMS[name]}: ${detail}`);
      await this.db.query(
        'insert into ops_alerts (name, detail) values ($1, $2) on conflict (name) do nothing',
        [name, detail],
      );
    } else if (!alert.due) {
      return;
    }
    // Stamped only once somebody was told, so an email that could not be sent
    // is tried again at the next check.
    if (await this.tellOwners(PROBLEMS[name], detail)) {
      await this.db.query(
        'update ops_alerts set last_sent_at = now(), detail = $2 where name = $1',
        [name, detail],
      );
    }
  }

  private async notThere(name: MediaProblem, alert?: OpenAlert): Promise<void> {
    this.seen.delete(name);
    if (!alert) return;
    const times = (this.gone.get(name) ?? 0) + 1;
    this.gone.set(name, times);
    if (times < CHECKS_TO_CLOSE) return;
    this.gone.delete(name);
    this.logger.log(`Over: ${PROBLEMS[name]}`);
    await this.db.query('delete from ops_alerts where name = $1', [name]);
    if (alert.last_sent_at) {
      await this.tellOwners(`Fixed: ${PROBLEMS[name]}`, 'This is over, and there is nothing to do.');
    }
  }

  /** True when at least one owner was sent it. */
  private async tellOwners(heading: string, detail: string): Promise<boolean> {
    const owners = await this.db.query<{ email: string }>(
      "select email from admin_users where role = 'owner' and disabled_at is null",
    );
    const sent = await Promise.all(
      owners.map(({ email }) => this.mail.send(email, ownerAlert({ heading, detail }))),
    );
    return sent.includes(true);
  }
}
