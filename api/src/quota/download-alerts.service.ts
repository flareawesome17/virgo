import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { DatabaseService } from '../database/database.service';
import { MailConfig } from '../mail/mail.config';
import { clientDownloadsAlert } from '../mail/mail.templates';
import { NotifyService } from '../notifications/notify.service';
import {
  DownloadAllowanceService,
  FAIR_USE_MULTIPLE,
  formatGb,
  monthKey,
  resetsOn,
  standing,
} from './download-allowance.service';
import { PLAN_LIMITS } from './quota.config';

/** The share of the allowance at which the photographer is warned. */
export const WARN_AT = 0.8;

/** The smallest allowance any plan has. */
const SMALLEST_ALLOWANCE = Math.min(
  ...Object.values(PLAN_LIMITS)
    .map((limits) => limits.downloadBytesPerMonth)
    .filter((bytes) => Number.isFinite(bytes) && bytes > 0),
);

/** Below these no plan is near a line, so an account is not looked at. */
const NO_ALERT_BELOW = Math.floor(WARN_AT * SMALLEST_ALLOWANCE);
const NO_FAIR_USE_BELOW = FAIR_USE_MULTIPLE * SMALLEST_ALLOWANCE;

/**
 * Tells photographers when their month of client downloads is nearly or all
 * used.
 *
 * Looks once a minute at the accounts whose clients downloaded something in
 * the last hour, rather than being told by each download: those are counted in
 * whichever process served them, and this runs in the API alone. The hour is
 * for a restart: what crossed a line meanwhile is still found.
 */
@Injectable()
export class DownloadAlertsService {
  private readonly logger = new Logger(DownloadAlertsService.name);
  private running = false;

  constructor(
    private readonly db: DatabaseService,
    private readonly allowance: DownloadAllowanceService,
    private readonly notifier: NotifyService,
    private readonly mailConfig: MailConfig,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE)
  everyMinute(): Promise<void> {
    return this.check(new Date());
  }

  async check(now: Date): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const near = await this.db.query<{ user_id: string }>(
        `select user_id from download_usage
          where month = $1::date and paused_at is null
            and updated_at > now() - interval '1 hour'
            and (delivered_bytes >= $2 or bytes >= $3)`,
        [monthKey(now), NO_ALERT_BELOW, NO_FAIR_USE_BELOW],
      );
      for (const { user_id } of near) await this.alertIfCrossed(user_id, now);
    } catch (err) {
      this.logger.warn(`Client download alerts not checked: ${String(err)}`);
    } finally {
      this.running = false;
    }
  }

  /**
   * Tells the owner their client links have delivered most of the month's
   * allowance, all of it, or so much more than delivering takes that the
   * fair-use ceiling was reached. Never throws.
   *
   * Each alert is claimed before it is sent, by stamping the month's row where
   * the stamp is still empty, so it is sent once.
   * Pausing stamps both, so a jump from under 80% to past the line sends only
   * the pause.
   *
   * The owner is the photographer — the album's owner, whose plan pays for
   * the egress — never the client, who is told nothing about any of this.
   */
  async alertIfCrossed(ownerId: string, now: Date): Promise<void> {
    try {
      const month = await this.allowance.month(ownerId, now);
      const { limit, paused, reason } = standing(month);
      if (limit === null || limit <= 0) return;

      const state = paused ? 'paused' : month.delivered >= limit * WARN_AT ? 'warning' : null;
      if (!state) return;

      const claimed = await this.db.query(
        state === 'paused'
          ? `update download_usage
                set paused_at = now(), warned_at = coalesce(warned_at, now())
              where user_id = $1 and month = $2::date and paused_at is null
              returning 1`
          : `update download_usage
                set warned_at = now()
              where user_id = $1 and month = $2::date and warned_at is null and paused_at is null
              returning 1`,
        [ownerId, monthKey(now)],
      );
      if (claimed.length === 0) return;

      const used = formatGb(month.delivered);
      const allowance = formatGb(limit);
      const sent = formatGb(month.sent);
      const reset = resetsOn(now);
      const fairUse = reason === 'fair-use';
      await this.notifier.notify([ownerId], {
        topic: 'billing',
        title:
          state === 'paused' ? 'Client downloads are paused' : 'Most of this month’s client downloads are used',
        body: fairUse
          ? `Your client links have sent ${sent} this month, far more than delivering your galleries takes, so new downloads are paused until ${reset}. If that is expected, contact support.`
          : state === 'paused'
            ? `Your client links have delivered your ${allowance} for this month, so new downloads are paused until ${reset}. Downloads already under way will finish.`
            : `Your client links have delivered ${used} of your ${allowance} this month. At ${allowance}, new downloads pause until ${reset}.`,
        // `billing` rather than a topic of its own: phones still on an older
        // bundle know it, and open their plan screen for it. Newer ones read
        // `type` and open Storage, where the month's downloads are.
        data: { type: 'downloads', state, reason, month: monthKey(now) },
        email: clientDownloadsAlert({
          state,
          reason: fairUse ? 'fair-use' : 'allowance',
          name: month.name?.trim() || 'there',
          used,
          limit: allowance,
          sent,
          resetsOn: reset,
          url: `${this.mailConfig.appUrl}/settings/storage`,
        }),
      });
    } catch (err) {
      this.logger.warn(`Client download alert not sent: ${String(err)}`);
    }
  }
}
