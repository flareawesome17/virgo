import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { DatabaseService } from '../database/database.service';
import type { MailConfig } from '../mail/mail.config';
import type { NotifyService } from '../notifications/notify.service';
import { BillingService, type SubscriptionRow } from './billing.service';
import type { PayMongoClient } from './paymongo.client';

/**
 * Deleting an account stops its plan at PayMongo first. The rows cascade away
 * with the user; PayMongo's copy does not, and would keep charging.
 */
describe('BillingService.cancelBeforeDeletion', () => {
  beforeEach(() => jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined));
  afterEach(() => jest.restoreAllMocks());

  function billingWith(rows: Partial<SubscriptionRow>[], request = jest.fn(async () => ({}))) {
    const db = { query: jest.fn(async () => rows) };
    const paymongo = { request };
    const service = new BillingService(
      db as unknown as DatabaseService,
      paymongo as unknown as PayMongoClient,
      {} as NotifyService,
      {} as MailConfig,
      {} as ConfigService,
    );
    return { service, db, request };
  }

  it('asks only for renewing subscriptions that can still take money', async () => {
    const { service, db } = billingWith([]);
    await expect(service.cancelBeforeDeletion('user-1')).resolves.toBe(0);

    const [sql, params] = db.query.mock.calls[0] as unknown as [string, unknown[]];
    expect(sql).toContain("kind = 'subscription'");
    expect(sql).toContain('cancelled_at is null');
    expect(params).toEqual(['user-1', ['active', 'past_due', 'unpaid']]);
  });

  it('cancels each one at PayMongo', async () => {
    const { service, request } = billingWith([{ provider_id: 'sub_1' }, { provider_id: 'sub_2' }]);
    await expect(service.cancelBeforeDeletion('user-1')).resolves.toBe(2);
    expect(request).toHaveBeenCalledWith('POST', '/subscriptions/sub_1/cancel', {
      cancellation_reason: 'other',
    });
    expect(request).toHaveBeenCalledWith('POST', '/subscriptions/sub_2/cancel', expect.anything());
  });

  it('throws when PayMongo refuses, so the deletion stops', async () => {
    const refused = jest.fn(async () => Promise.reject(new Error('PayMongo is down')));
    const { service } = billingWith([{ provider_id: 'sub_1' }], refused);
    await expect(service.cancelBeforeDeletion('user-1')).rejects.toThrow('PayMongo is down');
  });
});

/**
 * A paid one-off session grants one month, however many times it is applied.
 * The webhook and reconcile() both apply the same session, and each used to
 * add a month on top of the other.
 */
describe('BillingService.applyOneTimePayment', () => {
  beforeEach(() => jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined));
  afterEach(() => jest.restoreAllMocks());

  function billingWhere(claimed: boolean, inserted: boolean) {
    const query = jest.fn(async (sql: string) => {
      if (sql.includes('update subscriptions')) return claimed ? [{ id: 's1' }] : [];
      if (sql.includes('insert into subscriptions')) return inserted ? [{ id: 's1' }] : [];
      return [];
    });
    const db = { query, queryOne: jest.fn(async () => null) };
    const service = new BillingService(
      db as unknown as DatabaseService,
      {} as PayMongoClient,
      {} as NotifyService,
      {} as MailConfig,
      {} as ConfigService,
    );
    const refresh = jest
      .spyOn(service, 'refreshPlan')
      .mockResolvedValue(null as never);
    const announce = jest
      .spyOn(service as unknown as { announce: () => Promise<void> }, 'announce')
      .mockResolvedValue(undefined);
    return { service, query, refresh, announce };
  }

  it('claims the unpaid row for this account in a single conditional write', async () => {
    const { service, query, refresh, announce } = billingWhere(true, false);
    await service.applyOneTimePayment('cs_1', 'user-1', 'studio');

    const [sql, params] = query.mock.calls.find(([q]) =>
      String(q).includes('update subscriptions'),
    ) as unknown as [string, unknown[]];
    expect(sql).toContain("status in ('incomplete'");
    expect(sql).toContain('user_id = $3');
    expect(params[0]).toBe('cs_1');
    expect(params[2]).toBe('user-1');
    expect(refresh).toHaveBeenCalledWith('user-1');
    expect(announce).toHaveBeenCalled();
  });

  it('grants nothing when the session was already applied', async () => {
    const { service, refresh, announce } = billingWhere(false, false);
    await service.applyOneTimePayment('cs_1', 'user-1', 'studio');
    expect(refresh).not.toHaveBeenCalled();
    expect(announce).not.toHaveBeenCalled();
  });

  it('inserts a paid row when the checkout row never got written', async () => {
    const { service, query, refresh } = billingWhere(false, true);
    await service.applyOneTimePayment('cs_1', 'user-1', 'studio');
    const insert = query.mock.calls.find(([q]) => String(q).includes('insert into'));
    expect(String(insert?.[0])).toContain('on conflict (provider_id) do nothing');
    expect(refresh).toHaveBeenCalled();
  });
});
