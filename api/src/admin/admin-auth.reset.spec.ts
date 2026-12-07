import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { JwtService } from '@nestjs/jwt';
import type { DatabaseService } from '../database/database.service';
import type { MailService } from '../mail/mail.service';
import { AdminAuthService } from './admin-auth.service';
import { AdminAuthController } from './admin.controller';
import type { AuditService } from './audit.service';

/*
 * Asking for a console reset says nothing about the address: not in the
 * answer, not in how long the answer takes (F22), and not by writing the raw
 * address into the log (F25).
 */

const EMAIL = 'owner@virgo.test';

function harness() {
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const db = {
    queryOne: jest.fn(async (_sql: string, params: unknown[] = []) =>
      params[0] === EMAIL
        ? { id: 'admin-1', email: EMAIL, name: 'Owner', disabled_at: null }
        : null,
    ),
    // The writes for a real account wait until the test lets them go.
    query: jest.fn(async () => {
      await held;
      return [];
    }),
  };
  const mail = { send: jest.fn(async () => undefined) };
  const service = new AdminAuthService(
    db as unknown as DatabaseService,
    {} as JwtService,
    { get: () => undefined } as unknown as ConfigService,
    mail as unknown as MailService,
    {} as AuditService,
  );
  return { service, db, mail, release };
}

describe('console password reset request', () => {
  afterEach(() => jest.restoreAllMocks());

  it('answers a real account without waiting for the writes and the email', async () => {
    const { service, mail, release } = harness();
    await service.requestPasswordReset(EMAIL, 'https://console.virgo.ph');
    // Answered while the writes are still held: the timing is the unknown one.
    expect(mail.send).not.toHaveBeenCalled();
    release();
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));
    expect(mail.send).toHaveBeenCalledWith(EMAIL, expect.anything());
  });

  it('never logs the address it was given', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { service } = harness();
    const forged = '"\n[Nest] 1 - LOG [AdminAuthService] login ok x"@a.co';
    await service.issuePasswordReset(forged, 'https://console.virgo.ph');
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).not.toContain('@');
    expect(String(warn.mock.calls[0][0])).not.toContain('\n');
  });

  it('logs a failure it cannot hand back to anyone, rather than leaving it unhandled', async () => {
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const { service, db } = harness();
    db.queryOne.mockRejectedValueOnce(new Error('database down'));
    await service.requestPasswordReset(EMAIL, 'https://console.virgo.ph');
    await new Promise((resolve) => setImmediate(resolve));
    expect(error).toHaveBeenCalledWith(expect.stringContaining('database down'));
  });
});

describe('where a console reset link points', () => {
  function controller(env: Record<string, string>) {
    const auth = { requestPasswordReset: jest.fn(async () => undefined) };
    const config = { get: (key: string) => env[key] };
    const c = new AdminAuthController(
      auth as unknown as AdminAuthService,
      config as unknown as ConfigService,
    );
    const ask = async (origin?: string) => {
      await c.forgotPassword({ email: EMAIL }, {
        headers: origin ? { origin } : {},
        ip: '203.0.113.7',
      } as never);
      return (auth.requestPasswordReset.mock.calls.at(-1) as unknown as unknown[])[1];
    };
    return { ask };
  }

  const env = {
    CONSOLE_URL: 'https://console.virgo.ph',
    CORS_ORIGINS: 'https://web.virgo.ph,https://virgo.ph,http://127.0.0.1:41730',
    CONSOLE_ORIGINS: 'http://localhost:3002',
  };

  it('follows the console’s own origins', async () => {
    const { ask } = controller(env);
    await expect(ask('https://console.virgo.ph')).resolves.toBe('https://console.virgo.ph');
    await expect(ask('http://localhost:3002')).resolves.toBe('http://localhost:3002');
  });

  it('ignores every other app the API allows, and anything else', async () => {
    const { ask } = controller(env);
    for (const origin of ['https://web.virgo.ph', 'http://127.0.0.1:41730', 'https://evil.example', undefined]) {
      await expect(ask(origin)).resolves.toBe('https://console.virgo.ph');
    }
  });
});
