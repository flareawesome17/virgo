// The store library is mocked so this runs without it; nothing here reaches it.
jest.mock(
  '@apple/app-store-server-library',
  () => ({ AutoRenewStatus: {}, VerificationException: class extends Error {}, VerificationStatus: {} }),
  { virtual: true },
);
jest.mock('./apple-store.client', () => ({ AppleStoreClient: class {} }));

import type { ConfigService } from '@nestjs/config';
import type { DatabaseService } from '../../database/database.service';
import type { BillingService } from '../billing.service';
import { AppleBillingService, unverifiedNotificationId } from './apple-billing.service';
import type { AppleStoreClient } from './apple-store.client';

/**
 * A notification already handled is answered before its signature is checked,
 * which is the expensive part. Anything new is verified in full.
 */
const ID = '1f0b8c1e-6a5f-4e0e-9d5c-3a2b1c0d9e8f';
const jws = (payload: unknown) =>
  `e30.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.sig`;

function serviceWith(handled: boolean) {
  const queryOne = jest.fn(async () => (handled ? { id: `apple:${ID}` } : null));
  const notification = jest.fn(async () => {
    throw new Error('verified');
  });
  const service = new AppleBillingService(
    { queryOne } as unknown as DatabaseService,
    { notification } as unknown as AppleStoreClient,
    {} as unknown as BillingService,
    { get: () => undefined } as unknown as ConfigService,
  );
  return { service, notification, queryOne };
}

describe('unverifiedNotificationId', () => {
  it('reads the id a signed notification claims', () => {
    expect(unverifiedNotificationId(jws({ notificationUUID: ID }))).toBe(ID);
  });

  it.each([
    ['nonsense', 'not a jws'],
    ['no id', jws({})],
    ['an id that is not a UUID', jws({ notificationUUID: "x' or 1=1" })],
    ['a payload that is not JSON', 'e30.bm90IGpzb24.sig'],
  ])('is null for %s', (_label, payload) => {
    expect(unverifiedNotificationId(payload)).toBeNull();
  });
});

describe('AppleBillingService.notify and replays', () => {
  it('answers a handled id without checking the signature again', async () => {
    const { service, notification, queryOne } = serviceWith(true);
    await expect(service.notify(jws({ notificationUUID: ID }))).resolves.toBeUndefined();
    expect(queryOne).toHaveBeenCalledWith(expect.stringContaining('billing_events'), [`apple:${ID}`]);
    expect(notification).not.toHaveBeenCalled();
  });

  it('verifies anything new in full', async () => {
    const { service, notification } = serviceWith(false);
    await expect(service.notify(jws({ notificationUUID: ID }))).rejects.toThrow('verified');
    expect(notification).toHaveBeenCalledTimes(1);
  });

  it('verifies a body with no readable id', async () => {
    const { service, notification, queryOne } = serviceWith(true);
    await expect(service.notify('garbage')).rejects.toThrow('verified');
    expect(queryOne).not.toHaveBeenCalled();
    expect(notification).toHaveBeenCalledTimes(1);
  });
});
