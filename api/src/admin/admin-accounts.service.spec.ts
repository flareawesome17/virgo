import { BadRequestException } from '@nestjs/common';
import type { DatabaseService } from '../database/database.service';
import type { AdminAuthService } from './admin-auth.service';
import { AdminAccountsService, OTHER_OWNERS_SQL, OWNERS_LOCK_SQL } from './admin-accounts.service';
import type { AdminRolesService } from './admin-roles.service';

/*
 * The last owner, and your own password. The lock and the count are run on a
 * real Postgres; this reads the order they run in and what is refused.
 */

const ME = 'owner-1';
const THEM = 'owner-2';

function harness(options: { targetRole?: string; otherOwners?: number } = {}) {
  const steps: string[] = [];
  const tx = {
    query: jest.fn(async (sql: string) => {
      steps.push(sql);
      if (sql === OWNERS_LOCK_SQL) return { rows: [] };
      if (sql.startsWith('select role from admin_users')) {
        return { rows: [{ role: options.targetRole ?? 'owner' }] };
      }
      if (sql === OTHER_OWNERS_SQL) return { rows: [{ count: String(options.otherOwners ?? 0) }] };
      return { rows: [{ id: THEM, email: 'them@virgo.test' }] };
    }),
  };
  const db = {
    transaction: jest.fn(async (fn: (c: typeof tx) => Promise<unknown>) => fn(tx)),
    queryOne: jest.fn(async () => ({ id: THEM, email: 'them@virgo.test' })),
  };
  const auth = {
    revokeAllFor: jest.fn(async () => undefined),
    hashPassword: jest.fn(async () => 'hash'),
  };
  const roles = { exists: jest.fn(async () => true) };
  const service = new AdminAccountsService(
    db as unknown as DatabaseService,
    auth as unknown as AdminAuthService,
    roles as unknown as AdminRolesService,
  );
  return { service, steps, db, auth };
}

describe('AdminAccountsService and the last owner', () => {
  it('counts the other owners under the lock, then demotes, in one transaction', async () => {
    const { service, steps } = harness({ otherOwners: 1 });
    await service.setRole(THEM, 'support', ME);
    expect(steps[0]).toBe(OWNERS_LOCK_SQL);
    expect(steps[2]).toBe(OTHER_OWNERS_SQL);
    expect(steps[3]).toMatch(/^update admin_users set role = \$2/);
  });

  it.each([
    ['demoting', (s: AdminAccountsService) => s.setRole(THEM, 'support', ME)],
    ['disabling', (s: AdminAccountsService) => s.setDisabled(THEM, true, ME)],
    ['deleting', (s: AdminAccountsService) => s.remove(THEM, ME)],
  ])('refuses %s the only owner, writing nothing', async (_what, act) => {
    const { service, steps } = harness({ otherOwners: 0 });
    await expect(act(service)).rejects.toThrow(
      new BadRequestException('This is the only owner. Promote someone else first.'),
    );
    expect(steps.some((sql) => /^(update|delete)/.test(sql.trim()))).toBe(false);
  });

  it('enables without waiting for the owners lock', async () => {
    const { service, db } = harness();
    await service.setDisabled(THEM, false, ME);
    expect(db.transaction).not.toHaveBeenCalled();
    expect(db.queryOne).toHaveBeenCalled();
  });
});

describe('AdminAccountsService.setPassword', () => {
  it('refuses your own: that is a change, and it asks for the current one', async () => {
    const { service, db, auth } = harness();
    await expect(service.setPassword(ME, 'a new long password', ME)).rejects.toThrow(
      BadRequestException,
    );
    expect(db.queryOne).not.toHaveBeenCalled();
    expect(auth.revokeAllFor).not.toHaveBeenCalled();
  });

  it('sets somebody else’s, to be replaced at their next sign-in', async () => {
    const { service, db, auth } = harness();
    await service.setPassword(THEM, 'a new long password', ME);
    const [sql, params] = db.queryOne.mock.calls[0] as unknown as [string, unknown[]];
    expect(sql).toContain('must_change_password = true');
    expect(params).toEqual([THEM, 'hash']);
    expect(auth.revokeAllFor).toHaveBeenCalledWith(THEM);
  });
});
