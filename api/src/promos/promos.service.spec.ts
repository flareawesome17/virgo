import type { DatabaseService } from '../database/database.service';
import type { NotifyService } from '../notifications/notify.service';
import type { QuotaService } from '../quota/quota.service';
import {
  PAY_REFERRAL_SQL,
  PromosService,
  REFERRALS_PAID_PER_PROMO,
  REFERRER_LOCK_SQL,
} from './promos.service';

/*
 * The SQL itself is proven against Postgres (the ceiling, the replay, a second
 * promo); what is worth a test here is that it runs as one transaction with
 * the inviter's row locked first, which is what keeps two verifications at
 * once from both getting under the ceiling.
 */
describe('paying a referral (M14)', () => {
  const INVITER = 'inviter-1';
  const INVITEE = 'invitee-1';

  function make(paidTo: string[]) {
    const steps: { sql: string; params: unknown[] }[] = [];
    const client = {
      query: jest.fn(async (sql: string, params: unknown[]) => {
        steps.push({ sql, params });
        return { rows: sql === PAY_REFERRAL_SQL ? paidTo.map((user_id) => ({ user_id })) : [] };
      }),
    };
    const db = {
      queryOne: jest.fn(async (sql: string) => {
        if (sql.includes('referred_by_user_id, display_name')) {
          return { referred_by_user_id: INVITER, display_name: 'Ana' };
        }
        if (sql.includes('from promos')) {
          return {
            id: 'promo-1',
            name: 'Invite a friend',
            description: null,
            kind: 'referral',
            storage_bytes: '1073741824',
            extra_workspaces: 0,
            extra_albums_per_workspace: 0,
            claim_window_days: null,
            active: true,
            created_at: new Date('2026-12-01T00:00:00Z'),
          };
        }
        return null;
      }),
      transaction: jest.fn(async (fn: (c: unknown) => Promise<unknown>) => fn(client)),
    };
    const notify = { notify: jest.fn(async () => undefined) };
    const service = new PromosService(
      db as unknown as DatabaseService,
      notify as unknown as NotifyService,
      {} as QuotaService,
    );
    return { service, steps, notify };
  }

  it('locks the inviter, then pays under the ceiling, in one transaction', async () => {
    const { service, steps } = make([INVITER, INVITEE]);
    await expect(service.payReferral(INVITEE)).resolves.toBe(true);
    expect(steps.map((step) => step.sql)).toEqual([REFERRER_LOCK_SQL, PAY_REFERRAL_SQL]);
    expect(steps[0].params).toEqual([INVITER]);
    expect(steps[1].params).toEqual(['promo-1', [INVITER, INVITEE], null, INVITEE, REFERRALS_PAID_PER_PROMO]);
  });

  it('tells only the invitee once the inviter is at the ceiling', async () => {
    const { service, notify } = make([INVITEE]);
    await expect(service.payReferral(INVITEE)).resolves.toBe(true);
    expect(notify.notify).toHaveBeenCalledTimes(1);
    expect(notify.notify).toHaveBeenCalledWith([INVITEE], expect.anything());
  });
});
