import { Logger } from '@nestjs/common';
import type { DatabaseService } from '../database/database.service';
import type { MailConfig } from '../mail/mail.config';
import type { NotifyService } from '../notifications/notify.service';
import { DownloadAlertsService } from './download-alerts.service';
import { DownloadAllowanceService, FAIR_USE_MULTIPLE } from './download-allowance.service';

/**
 * Telling a photographer their month of client downloads is nearly or all
 * used: once each, and by whichever check finds it first.
 */

const GB = 1024 ** 3;
const OWNER = '11111111-1111-4111-8111-111111111111';
const NOW = new Date('2026-10-17T08:30:00Z');
const FREE = 45 * GB;

type Sent = {
  topic: string;
  title: string;
  body: string;
  data: Record<string, unknown>;
  email: { subject: string; text: string };
};

/** One owner, whose clients downloaded something lately, on the Free plan. */
function alertsOver(
  row: { delivered?: number; sent?: number; extra?: number },
  options: { claimed?: boolean; notifyFails?: boolean } = {},
) {
  const db = {
    queryOne: jest.fn(async () => ({
      plan: 'free',
      name: 'Andrea Santos',
      delivered: String(row.delivered ?? 0),
      sent: String(row.sent ?? 0),
      extra: String(row.extra ?? 0),
    })),
    query: jest.fn(async (sql: string, _params: unknown[]): Promise<Record<string, unknown>[]> => {
      if (/^\s*select user_id from download_usage/.test(sql)) return [{ user_id: OWNER }];
      return options.claimed === false ? [] : [{ '?column?': 1 }];
    }),
  };
  const notify = jest.fn(async (_userIds: readonly string[], _n: unknown) => {
    if (options.notifyFails) throw new Error('mail server down');
  });
  const service = new DownloadAlertsService(
    db as unknown as DatabaseService,
    new DownloadAllowanceService(db as unknown as DatabaseService),
    { notify } as unknown as NotifyService,
    { appUrl: 'https://app.virgo.test' } as MailConfig,
  );
  return {
    db,
    service,
    notify,
    claims: () => db.query.mock.calls.filter(([sql]) => /^\s*update download_usage/.test(sql)),
    sent: () => notify.mock.calls[0][1] as Sent,
  };
}

beforeEach(() => {
  jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

describe('DownloadAlertsService', () => {
  it('looks only at accounts near a line whose clients downloaded something lately', async () => {
    const m = alertsOver({ delivered: 5 * GB });
    await m.service.check(NOW);

    const [sql, params] = m.db.query.mock.calls[0];
    expect(sql).toMatch(/paused_at is null/);
    expect(sql).toMatch(/updated_at > now\(\) - interval '1 hour'/);
    expect(params).toEqual(['2026-10-01', 36 * GB, 450 * GB]);
    // Bound to bigint columns, so not a fraction.
    for (const bytes of params.slice(1)) expect(Number.isInteger(bytes)).toBe(true);
  });

  it('warns the owner once 80% of the month is delivered', async () => {
    const m = alertsOver({ delivered: 36 * GB, sent: 80 * GB });
    await m.service.check(NOW);

    expect(m.claims()).toHaveLength(1);
    expect(m.claims()[0][0]).toMatch(/warned_at is null and paused_at is null/);
    const n = m.sent();
    expect(n.topic).toBe('billing');
    expect(n.data).toEqual({
      type: 'downloads',
      state: 'warning',
      reason: null,
      month: '2026-10-01',
    });
    expect(n.body).toBe(
      'Your client links have delivered 36 GB of your 45 GB this month. At 45 GB, new downloads pause until November 1.',
    );
    expect(n.email.subject).toBe('Most of this month’s client downloads are used');
    expect(n.email.text).toContain('Each file counts once a month');
    expect(n.email.text).toContain('https://app.virgo.test/settings/storage');
  });

  it('tells the owner when the delivered month pauses downloads', async () => {
    const m = alertsOver({ delivered: FREE });
    await m.service.check(NOW);

    expect(m.claims()[0][0]).toMatch(
      /set paused_at = now\(\), warned_at = coalesce\(warned_at, now\(\)\)/,
    );
    const n = m.sent();
    expect(n.title).toBe('Client downloads are paused');
    expect(n.data).toEqual({
      type: 'downloads',
      state: 'paused',
      reason: 'allowance',
      month: '2026-10-01',
    });
    expect(n.body).toContain('have delivered your 45 GB for this month');
    expect(n.email.text).toContain('Nothing has been deleted.');
  });

  it('pauses and says why at the fair-use ceiling', async () => {
    const m = alertsOver({ delivered: 15 * GB, sent: FAIR_USE_MULTIPLE * FREE });
    await m.service.check(NOW);

    expect(m.claims()).toHaveLength(1);
    expect(m.claims()[0][0]).toMatch(/set paused_at = now\(\)/);
    const n = m.sent();
    expect(n.title).toBe('Client downloads are paused');
    expect(n.data).toEqual({
      type: 'downloads',
      state: 'paused',
      reason: 'fair-use',
      month: '2026-10-01',
    });
    expect(n.body).toContain(
      'have sent 450 GB this month, far more than delivering your galleries takes',
    );
    expect(n.email.text).toContain('shared beyond your clients');
  });

  it("measures against the month's line with staff's extra in it", async () => {
    // 50 GB delivered is past Free's 45 but short of 45 + 30, and under 80% of it.
    const m = alertsOver({ delivered: 50 * GB, extra: 30 * GB });
    await m.service.check(NOW);
    expect(m.notify).not.toHaveBeenCalled();
  });

  it('sends nothing when the alert was claimed already', async () => {
    const m = alertsOver({ delivered: 40 * GB }, { claimed: false });
    await m.service.check(NOW);
    expect(m.claims()).toHaveLength(1);
    expect(m.notify).not.toHaveBeenCalled();
  });

  it('goes on after one that could not be sent, or a database that is away', async () => {
    const failed = alertsOver({ delivered: FREE }, { notifyFails: true });
    await expect(failed.service.check(NOW)).resolves.toBeUndefined();
    expect(failed.notify).toHaveBeenCalledTimes(1);

    const m = alertsOver({ delivered: FREE });
    m.db.query.mockRejectedValueOnce(new Error('gone'));
    await expect(m.service.check(NOW)).resolves.toBeUndefined();
    await m.service.check(NOW);
    expect(m.notify).toHaveBeenCalledTimes(1);
  });
});
