import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { DatabaseService } from '../database/database.service';
import type { AppleIdentityService } from './apple-identity.service';
import {
  APPLE_WEB_ANSWER_SQL,
  APPLE_WEB_FIND_SQL,
  APPLE_WEB_INSERT_SQL,
  APPLE_WEB_SPEND_SQL,
  APPLE_WEB_TIDY_SQL,
  AppleWebService,
  appleWebName,
} from './apple-web.service';
import type { AuthService } from './auth.service';
import type { UserRow, UsersRepository } from './users.repository';

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

interface Row {
  id: string;
  surface: 'web' | 'desktop';
  nonce: string;
  secret_hash: string;
  code_hash: string | null;
  user_id: string | null;
  is_new: boolean;
  expires_at: Date;
  claimed_at: Date | null;
}

/** The table, kept in a map and changed only by the service's own SQL. */
function fakeDb() {
  const rows = new Map<string, Row>();
  const live = (row: Row) => row.expires_at.getTime() > Date.now();
  const query = jest.fn(async (sql: string, params: unknown[] = []) => {
    if (sql === APPLE_WEB_TIDY_SQL) return [];
    if (sql === APPLE_WEB_INSERT_SQL) {
      const [id, surface, nonce, secretHash, minutes] = params as [string, Row['surface'], string, string, number];
      rows.set(id, {
        id,
        surface,
        nonce,
        secret_hash: secretHash,
        code_hash: null,
        user_id: null,
        is_new: false,
        expires_at: new Date(Date.now() + minutes * 60_000),
        claimed_at: null,
      });
      return [];
    }
    if (sql === APPLE_WEB_FIND_SQL) {
      const row = rows.get(params[0] as string);
      return row ? [{ ...row }] : [];
    }
    if (sql === APPLE_WEB_ANSWER_SQL) {
      const [id, codeHash, userId, isNew] = params as [string, string, string, boolean];
      const row = rows.get(id);
      if (!row || row.code_hash || row.claimed_at || !live(row)) return [];
      Object.assign(row, { code_hash: codeHash, user_id: userId, is_new: isNew });
      return [{ id }];
    }
    if (sql === APPLE_WEB_SPEND_SQL) {
      const row = rows.get(params[0] as string);
      if (!row || row.claimed_at || !live(row)) return [];
      row.claimed_at = new Date();
      return [{ id: row.id }];
    }
    throw new Error(`unexpected SQL: ${sql}`);
  });
  const db = {
    query,
    queryOne: jest.fn(async (sql: string, params: unknown[] = []) => (await query(sql, params))[0] ?? null),
  };
  return { db, rows };
}

const SETTINGS: Record<string, string> = {
  APPLE_WEB_SERVICES_ID: 'ph.virgo.web',
  APPLE_WEB_REDIRECT_URI: 'https://api.virgo.ph/auth/apple/web/callback',
  WEB_APP_URL: 'https://web.virgo.ph/',
};

const USER = { id: 'user-1', email: 'mika@example.com' } as UserRow;
const SESSION = { user: { id: 'user-1' }, accessToken: 'a', refreshToken: 'r', expiresIn: '15m', isNew: false };

function setup(settings: Record<string, string> = SETTINGS) {
  const { db, rows } = fakeDb();
  const config = { get: jest.fn((key: string) => settings[key]) };
  const apple = {
    verify: jest.fn(async (_token: string, _nonce: string, _audience?: string) => ({
      sub: 'apple-sub',
      email: 'mika@example.com',
      emailVerified: true,
      privateEmail: false,
    })),
  };
  const auth = {
    appleAccount: jest.fn(async (_identity: unknown, _name?: string, _context?: unknown) => ({
      user: USER,
      isNew: true,
    })),
    finishAppleSignIn: jest.fn(
      async (_user: UserRow, _isNew: boolean, _context: unknown, spend?: () => Promise<void>) => {
        await spend?.();
        return SESSION;
      },
    ),
  };
  const users = { findById: jest.fn(async (_id: string) => USER as UserRow | null) };
  const service = new AppleWebService(
    db as unknown as DatabaseService,
    config as unknown as ConfigService,
    apple as unknown as AppleIdentityService,
    auth as unknown as AuthService,
    users as unknown as UsersRepository,
  );
  return { service, db, rows, apple, auth, users };
}

/** The parts of the address a sign-in was sent back to. */
function landed(to: string) {
  const at = to.search(/[#?]/);
  return {
    base: to.slice(0, at),
    mark: to[at],
    params: new URLSearchParams(to.slice(at + 1)),
  };
}

/** A sign-in started and answered by Apple, with what the page holds. */
async function answered(surface: 'web' | 'desktop' = 'web') {
  const ctx = setup();
  const started = await ctx.service.start(surface);
  const to = await ctx.service.callback({
    state: started.attempt,
    id_token: 'apple.identity.token',
    user: JSON.stringify({ name: { firstName: 'Mika', lastName: 'Reyes' } }),
  });
  const code = landed(to).params.get('code')!;
  return { ...ctx, started, to, code };
}

describe('AppleWebService', () => {
  describe('off until it has a Services ID', () => {
    it('says so, and will not start', async () => {
      const { service } = setup({ APPLE_WEB_REDIRECT_URI: SETTINGS.APPLE_WEB_REDIRECT_URI });
      expect(service.available()).toBe(false);
      await expect(service.start('web')).rejects.toBeInstanceOf(ServiceUnavailableException);
    });

    it('is on with both settings', () => {
      expect(setup().service.available()).toBe(true);
    });
  });

  describe('start', () => {
    it("sends the browser to Apple as the web Services ID, posting back to the API", async () => {
      const { service, rows } = setup();
      const { url, attempt, secret } = await service.start('desktop');
      const sent = new URL(url);
      expect(sent.origin + sent.pathname).toBe('https://appleid.apple.com/auth/authorize');
      expect(sent.searchParams.get('client_id')).toBe('ph.virgo.web');
      expect(sent.searchParams.get('redirect_uri')).toBe(SETTINGS.APPLE_WEB_REDIRECT_URI);
      expect(sent.searchParams.get('response_type')).toBe('code id_token');
      expect(sent.searchParams.get('response_mode')).toBe('form_post');
      expect(sent.searchParams.get('state')).toBe(attempt);
      // %20, not +, between the scopes.
      expect(url).toContain('scope=name%20email');

      const row = rows.get(attempt)!;
      expect(row.surface).toBe('desktop');
      // Apple gets the nonce's hash; the row keeps the nonce; the secret is kept only as a hash.
      expect(sent.searchParams.get('nonce')).toBe(sha256(row.nonce));
      expect(row.secret_hash).toBe(sha256(secret));
      expect(row.secret_hash).not.toBe(secret);
      expect(row.expires_at.getTime() - Date.now()).toBeGreaterThan(9 * 60_000);
    });

    it('clears lapsed sign-ins as it goes', async () => {
      const { service, db } = setup();
      await service.start('web');
      expect(db.query).toHaveBeenCalledWith(APPLE_WEB_TIDY_SQL);
    });

    it('never hands two sign-ins the same values', async () => {
      const { service } = setup();
      const a = await service.start('web');
      const b = await service.start('web');
      expect(a.attempt).not.toBe(b.attempt);
      expect(a.secret).not.toBe(b.secret);
    });
  });

  describe('callback', () => {
    it("checks Apple's token against this sign-in's nonce and the Services ID", async () => {
      const { apple, rows, started } = await answered();
      const row = rows.get(started.attempt)!;
      expect(apple.verify).toHaveBeenCalledWith('apple.identity.token', row.nonce, 'ph.virgo.web');
    });

    it("names a new account with the name Apple posts the first time", async () => {
      const { auth } = await answered();
      expect(auth.appleAccount).toHaveBeenCalledWith(expect.anything(), 'Mika Reyes', expect.anything());
    });

    it('sends the web its code after a #, which no server sees', async () => {
      const { to, started, rows, code } = await answered('web');
      const { base, mark, params } = landed(to);
      expect(base).toBe('https://web.virgo.ph/apple-return');
      expect(mark).toBe('#');
      expect(params.get('attempt')).toBe(started.attempt);
      expect(code.length).toBeGreaterThanOrEqual(40);
      const row = rows.get(started.attempt)!;
      expect(row.code_hash).toBe(sha256(code));
      expect(row.user_id).toBe('user-1');
      expect(row.is_new).toBe(true);
    });

    it("sends the desktop app's code to its own server on this computer", async () => {
      const { to } = await answered('desktop');
      const { base, mark, params } = landed(to);
      expect(base).toBe('http://127.0.0.1:41730/apple/return');
      expect(mark).toBe('?');
      expect(params.get('code')).toBeTruthy();
    });

    it('answers a sign-in once', async () => {
      const { service, started, code, rows } = await answered();
      const again = await service.callback({ state: started.attempt, id_token: 'apple.identity.token' });
      expect(landed(again).params.get('error')).toBe('expired');
      expect(rows.get(started.attempt)!.code_hash).toBe(sha256(code));
    });

    it('sends an unknown sign-in to the web with nothing in hand', async () => {
      const { service, apple } = setup();
      const to = await service.callback({ state: 'made-up', id_token: 'apple.identity.token' });
      expect(to).toBe('https://web.virgo.ph/apple-return#error=expired');
      expect(apple.verify).not.toHaveBeenCalled();
    });

    it('refuses a sign-in past its ten minutes', async () => {
      const { service, rows, apple } = setup();
      const { attempt } = await service.start('web');
      rows.get(attempt)!.expires_at = new Date(Date.now() - 1000);
      const to = await service.callback({ state: attempt, id_token: 'apple.identity.token' });
      expect(landed(to).params.get('error')).toBe('expired');
      expect(apple.verify).not.toHaveBeenCalled();
    });

    it.each([
      ['user_cancelled_authorize', 'cancelled'],
      ['invalid_request', 'failed'],
    ])('says Apple\'s "%s" as "%s"', async (error, word) => {
      const { service, auth } = setup();
      const { attempt } = await service.start('web');
      const to = await service.callback({ state: attempt, error });
      expect(landed(to).params.get('error')).toBe(word);
      expect(auth.appleAccount).not.toHaveBeenCalled();
    });

    it.each([
      [new UnauthorizedException(), 'verify', 'failed'],
      [new ConflictException(), 'appleAccount', 'other-apple-id'],
      [new BadRequestException(), 'appleAccount', 'no-email'],
      [new Error('database went away'), 'appleAccount', 'failed'],
    ])('turns %p from %s into "%s", with no code', async (error, where, word) => {
      const ctx = setup();
      const { attempt } = await ctx.service.start('web');
      if (where === 'verify') ctx.apple.verify.mockRejectedValueOnce(error);
      else ctx.auth.appleAccount.mockRejectedValueOnce(error);
      const to = await ctx.service.callback({ state: attempt, id_token: 'apple.identity.token' });
      const { params } = landed(to);
      expect(params.get('error')).toBe(word);
      expect(params.get('code')).toBeNull();
      expect(ctx.rows.get(attempt)!.code_hash).toBeNull();
    });

    it('fails a post with no token', async () => {
      const { service } = setup();
      const { attempt } = await service.start('web');
      const to = await service.callback({ state: attempt });
      expect(landed(to).params.get('error')).toBe('failed');
    });
  });

  describe('claim', () => {
    it('issues the session for the secret and the code together, once', async () => {
      const { service, started, code, auth, rows } = await answered();
      const context = { origin: 'https://web.virgo.ph' };
      await expect(service.claim(started.attempt, started.secret, code, context)).resolves.toBe(SESSION);
      expect(auth.finishAppleSignIn).toHaveBeenCalledWith(USER, true, context, expect.any(Function));
      expect(rows.get(started.attempt)!.claimed_at).not.toBeNull();

      await expect(service.claim(started.attempt, started.secret, code)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
      expect(auth.finishAppleSignIn).toHaveBeenCalledTimes(1);
    });

    it('refuses the code without the secret', async () => {
      const { service, started, code, auth } = await answered();
      await expect(
        service.claim(started.attempt, 'someone-elses-secret-of-some-length', code),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(auth.finishAppleSignIn).not.toHaveBeenCalled();
    });

    it('refuses the secret without the code', async () => {
      const { service, started, auth } = await answered();
      await expect(
        service.claim(started.attempt, started.secret, 'a-code-nobody-was-given-xxxxxxxx'),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(auth.finishAppleSignIn).not.toHaveBeenCalled();
    });

    it('refuses before Apple has answered', async () => {
      const { service } = setup();
      const { attempt, secret } = await service.start('web');
      await expect(service.claim(attempt, secret, 'anything-at-all-xxxxxxxxxxxx')).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    });

    it('refuses once the ten minutes are up', async () => {
      const { service, started, code, rows } = await answered();
      rows.get(started.attempt)!.expires_at = new Date(Date.now() - 1000);
      await expect(service.claim(started.attempt, started.secret, code)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    });

    it('refuses when the account has gone meanwhile', async () => {
      const { service, started, code, users } = await answered();
      users.findById.mockResolvedValueOnce(null);
      await expect(service.claim(started.attempt, started.secret, code)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
    });

    it('keeps a sign-in refused for a pause open, so it can unpause', async () => {
      const { service, started, code, auth, rows } = await answered();
      auth.finishAppleSignIn.mockRejectedValueOnce(new ForbiddenException('You paused this account.'));
      await expect(service.claim(started.attempt, started.secret, code)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      expect(rows.get(started.attempt)!.claimed_at).toBeNull();

      await expect(
        service.claim(started.attempt, started.secret, code, { unpause: true }),
      ).resolves.toBe(SESSION);
      expect(auth.finishAppleSignIn).toHaveBeenLastCalledWith(
        USER,
        true,
        { unpause: true },
        expect.any(Function),
      );
    });

    it('lets only one of two claims at once through', async () => {
      const { service, started, code, auth } = await answered();
      const results = await Promise.allSettled([
        service.claim(started.attempt, started.secret, code),
        service.claim(started.attempt, started.secret, code),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(auth.finishAppleSignIn).toHaveBeenCalledTimes(2);
    });
  });
});

describe('appleWebName', () => {
  it.each([
    [JSON.stringify({ name: { firstName: 'Mika', lastName: 'Reyes' } }), 'Mika Reyes'],
    [JSON.stringify({ name: { firstName: '  Mika  ' } }), 'Mika'],
    [JSON.stringify({ email: 'x@privaterelay.appleid.com' }), undefined],
    [JSON.stringify({ name: { firstName: 7 } }), undefined],
    ['not json', undefined],
    [undefined, undefined],
    [{ name: { firstName: 'Mika' } }, undefined],
  ])('reads %p as %p', (raw, name) => {
    expect(appleWebName(raw)).toBe(name);
  });

  it('keeps a name to 120 characters', () => {
    const long = JSON.stringify({ name: { firstName: 'a'.repeat(200) } });
    expect(appleWebName(long)).toHaveLength(120);
  });
});
