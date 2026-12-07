import { UnauthorizedException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import type { DatabaseService } from '../database/database.service';
import type { MailService } from '../mail/mail.service';
import {
  AdminAuthService,
  COUNT_FAILURE_SQL,
  LOCKED_FROM_SQL,
  LOGIN_REFUSED,
} from './admin-auth.service';
import type { AuditService } from './audit.service';

/*
 * The console lockout (M18): every refusal is the same 401, a lock is per
 * account and address, and a lock made by guesses from somewhere else does
 * not keep the owner out. The two statements are checked on a real Postgres;
 * this reads what login decides with their answers.
 */

const OWNER = 'admin-1';
const EMAIL = 'owner@virgo.test';
const PASSWORD = 'correct horse battery staple';
const HOME = { ip: '203.0.113.7', userAgent: 'Chrome' };
const ATTACKER = { ip: '198.51.100.9', userAgent: 'curl' };

async function harness(lockedAddresses: string[] = []) {
  const hash = await bcrypt.hash(PASSWORD, 4);
  const calls: { sql: string; params: unknown[] }[] = [];
  const db = {
    queryOne: jest.fn(async (sql: string, params: unknown[] = []) => {
      calls.push({ sql, params });
      if (sql.includes('where lower(u.email) = lower($1)')) {
        return params[0] === EMAIL
          ? { id: OWNER, email: EMAIL, password_hash: hash, disabled_at: null, totp_enabled_at: null }
          : null;
      }
      if (sql === LOCKED_FROM_SQL) {
        return lockedAddresses.includes(params[1] as string)
          ? { locked_until: new Date(Date.now() + 600_000) }
          : null;
      }
      if (sql === COUNT_FAILURE_SQL) return { locked_until: null };
      return null;
    }),
    query: jest.fn(async (sql: string, params: unknown[] = []) => {
      calls.push({ sql, params });
      return [];
    }),
  };
  const service = new AdminAuthService(
    db as unknown as DatabaseService,
    {} as JwtService,
    { get: () => undefined } as unknown as ConfigService,
    {} as MailService,
    {} as AuditService,
  );
  const issue = jest
    .spyOn(service as never, 'issue')
    .mockResolvedValue({ accessToken: 'a', refreshToken: 'r' } as never);
  const outcomes = () =>
    calls.filter((c) => c.sql.includes('insert into admin_login_events')).map((c) => c.params[2]);
  return { service, calls, issue, outcomes };
}

async function refusal(attempt: Promise<unknown>): Promise<UnauthorizedException> {
  const error = await attempt.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(UnauthorizedException);
  return error as UnauthorizedException;
}

describe('console sign-in lockout (M18)', () => {
  it('says the same thing for an unknown email, a wrong password and a locked address', async () => {
    const unknown = await refusal((await harness()).service.login('nobody@x.test', 'x', HOME));
    const wrong = await refusal((await harness()).service.login(EMAIL, 'wrong', HOME));
    const locked = await refusal((await harness([HOME.ip])).service.login(EMAIL, 'wrong', HOME));
    expect(unknown.message).toBe(LOGIN_REFUSED);
    expect(wrong.message).toBe(LOGIN_REFUSED);
    expect(locked.message).toBe(LOGIN_REFUSED);
    expect(locked.getStatus()).toBe(401);
  });

  it('refuses a locked address even with the right password, so it learns nothing', async () => {
    const { service, issue, outcomes } = await harness([ATTACKER.ip]);
    const error = await refusal(service.login(EMAIL, PASSWORD, ATTACKER));
    expect(error.message).toBe(LOGIN_REFUSED);
    expect(issue).not.toHaveBeenCalled();
    expect(outcomes()).toEqual(['locked']);
  });

  it('lets the owner in from their own address while a stranger is locked out', async () => {
    const { service, issue, calls } = await harness([ATTACKER.ip]);
    await service.login(EMAIL, PASSWORD, HOME);
    expect(issue).toHaveBeenCalledTimes(1);
    // Their success clears every address's count.
    expect(calls.some((c) => c.sql.includes('delete from admin_login_failures'))).toBe(true);
  });

  it('counts a wrong password against the account and this address only', async () => {
    const { service, calls, outcomes } = await harness();
    await refusal(service.login(EMAIL, 'wrong', ATTACKER));
    const counted = calls.find((c) => c.sql === COUNT_FAILURE_SQL);
    expect(counted?.params.slice(0, 2)).toEqual([OWNER, ATTACKER.ip]);
    expect(outcomes()).toEqual(['bad_password']);
  });
});
