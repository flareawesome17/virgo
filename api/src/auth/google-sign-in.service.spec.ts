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
import { GoogleEmailInUseException, type AuthService } from './auth.service';
import type { GoogleIdentityService } from './google-identity.service';
import {
  GOOGLE_ANSWER_SQL,
  GOOGLE_FIND_SQL,
  GOOGLE_INSERT_SQL,
  GOOGLE_SPEND_SQL,
  GOOGLE_TIDY_SQL,
  GoogleSignInService,
  type GoogleSurface,
} from './google-sign-in.service';
import type { UserRow, UsersRepository } from './users.repository';

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

interface Row {
  id: string;
  surface: GoogleSurface;
  nonce: string;
  code_verifier: string;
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
    if (sql === GOOGLE_TIDY_SQL) return [];
    if (sql === GOOGLE_INSERT_SQL) {
      const [id, surface, nonce, verifier, secretHash, minutes] = params as [
        string,
        GoogleSurface,
        string,
        string,
        string,
        number,
      ];
      rows.set(id, {
        id,
        surface,
        nonce,
        code_verifier: verifier,
        secret_hash: secretHash,
        code_hash: null,
        user_id: null,
        is_new: false,
        expires_at: new Date(Date.now() + minutes * 60_000),
        claimed_at: null,
      });
      return [];
    }
    if (sql === GOOGLE_FIND_SQL) {
      const row = rows.get(params[0] as string);
      return row ? [{ ...row }] : [];
    }
    if (sql === GOOGLE_ANSWER_SQL) {
      const [id, codeHash, userId, isNew] = params as [string, string, string, boolean];
      const row = rows.get(id);
      if (!row || row.code_hash || row.claimed_at || !live(row)) return [];
      Object.assign(row, { code_hash: codeHash, user_id: userId, is_new: isNew });
      return [{ id }];
    }
    if (sql === GOOGLE_SPEND_SQL) {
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
  GOOGLE_OAUTH_CLIENT_ID: 'client-1.apps.googleusercontent.com',
  GOOGLE_OAUTH_CLIENT_SECRET: 'not-a-real-secret',
  GOOGLE_OAUTH_REDIRECT_URI: 'https://api.virgo.ph/auth/google/callback',
  WEB_APP_URL: 'https://web.virgo.ph/',
};

const USER = { id: 'user-1', email: 'mika@gmail.com' } as UserRow;
const SESSION = { user: { id: 'user-1' }, accessToken: 'a', refreshToken: 'r', expiresIn: '15m', isNew: false };
const IDENTITY = {
  sub: 'google-sub',
  email: 'mika@gmail.com',
  emailVerified: true,
  emailAuthoritative: true,
  name: 'Mika Reyes',
};

function setup(settings: Record<string, string> = SETTINGS) {
  const { db, rows } = fakeDb();
  const config = { get: jest.fn((key: string) => settings[key]) };
  const google = {
    exchange: jest.fn(async (_input: unknown) => 'google.id.token'),
    verify: jest.fn(async (_token: string, _nonce: string, _audience: string) => IDENTITY),
  };
  const auth = {
    googleAccount: jest.fn(async (_identity: unknown, _context?: unknown) => ({ user: USER, isNew: true })),
    finishGoogleSignIn: jest.fn(
      async (_user: UserRow, _isNew: boolean, _context: unknown, spend?: () => Promise<void>) => {
        await spend?.();
        return SESSION;
      },
    ),
  };
  const users = { findById: jest.fn(async (_id: string) => USER as UserRow | null) };
  const service = new GoogleSignInService(
    db as unknown as DatabaseService,
    config as unknown as ConfigService,
    google as unknown as GoogleIdentityService,
    auth as unknown as AuthService,
    users as unknown as UsersRepository,
  );
  return { service, db, rows, google, auth, users };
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

/** A sign-in started and answered by Google, with what the page holds. */
async function answered(surface: GoogleSurface = 'web') {
  const ctx = setup();
  const started = await ctx.service.start(surface);
  const to = await ctx.service.callback({ state: started.attempt, code: 'google-code' });
  const code = landed(to).params.get('code')!;
  return { ...ctx, started, code, to };
}

describe('GoogleSignInService', () => {
  describe('off until it has a client', () => {
    it.each(['GOOGLE_OAUTH_CLIENT_ID', 'GOOGLE_OAUTH_CLIENT_SECRET', 'GOOGLE_OAUTH_REDIRECT_URI'])(
      'says so without %s, and will not start',
      async (missing) => {
        const { service, db } = setup({ ...SETTINGS, [missing]: '  ' });
        expect(service.available()).toBe(false);
        await expect(service.start('web')).rejects.toBeInstanceOf(ServiceUnavailableException);
        expect(db.query).not.toHaveBeenCalled();
      },
    );

    it('is on with all three', () => {
      expect(setup().service.available()).toBe(true);
    });
  });

  describe('start', () => {
    it("sends the browser to Google's page for this client, coming back to the API", async () => {
      const { service, rows } = setup();
      const { url, attempt, secret } = await service.start('web');
      const address = new URL(url);
      expect(`${address.origin}${address.pathname}`).toBe('https://accounts.google.com/o/oauth2/v2/auth');
      const q = address.searchParams;
      expect(q.get('client_id')).toBe('client-1.apps.googleusercontent.com');
      expect(q.get('redirect_uri')).toBe('https://api.virgo.ph/auth/google/callback');
      expect(q.get('response_type')).toBe('code');
      expect(q.get('scope')).toBe('openid email profile');
      expect(q.get('prompt')).toBe('select_account');
      expect(q.get('state')).toBe(attempt);

      const row = rows.get(attempt)!;
      // Google is given hashes; the values themselves stay here.
      expect(q.get('nonce')).toBe(sha256(row.nonce));
      expect(q.get('code_challenge_method')).toBe('S256');
      expect(q.get('code_challenge')).toBe(
        createHash('sha256').update(row.code_verifier).digest('base64url'),
      );
      expect(url).not.toContain(row.code_verifier);
      expect(url).not.toContain(secret);
      // Only the secret's hash is kept.
      expect(row.secret_hash).toBe(sha256(secret));
      expect(row.surface).toBe('web');
      expect(row.code_verifier.length).toBeGreaterThanOrEqual(43);
    });

    it('clears lapsed sign-ins as it goes', async () => {
      const { service, db } = setup();
      await service.start('phone');
      expect(db.query).toHaveBeenCalledWith(GOOGLE_TIDY_SQL);
    });

    it('never hands two sign-ins the same values', async () => {
      const { service, rows } = setup();
      const a = await service.start('web');
      const b = await service.start('web');
      expect(a.attempt).not.toBe(b.attempt);
      expect(a.secret).not.toBe(b.secret);
      expect(rows.get(a.attempt)!.nonce).not.toBe(rows.get(b.attempt)!.nonce);
      expect(rows.get(a.attempt)!.code_verifier).not.toBe(rows.get(b.attempt)!.code_verifier);
    });
  });

  describe('callback', () => {
    it("trades Google's code with this sign-in's verifier, then checks the token against its nonce", async () => {
      const { rows, google, auth, started } = await answered();
      const row = rows.get(started.attempt)!;
      expect(google.exchange).toHaveBeenCalledWith({
        code: 'google-code',
        codeVerifier: row.code_verifier,
        clientId: 'client-1.apps.googleusercontent.com',
        clientSecret: 'not-a-real-secret',
        redirectUri: 'https://api.virgo.ph/auth/google/callback',
      });
      expect(google.verify).toHaveBeenCalledWith(
        'google.id.token',
        row.nonce,
        'client-1.apps.googleusercontent.com',
      );
      expect(auth.googleAccount).toHaveBeenCalledWith(IDENTITY, {});
    });

    it('sends the web its code after a #, which no server sees', async () => {
      const { to, rows, started, code } = await answered('web');
      const { base, mark, params } = landed(to);
      expect(base).toBe('https://web.virgo.ph/google-return');
      expect(mark).toBe('#');
      expect(params.get('attempt')).toBe(started.attempt);
      const row = rows.get(started.attempt)!;
      expect(row.code_hash).toBe(sha256(code));
      expect(row.user_id).toBe('user-1');
      expect(row.is_new).toBe(true);
    });

    it("sends the desktop app's code to its own server on this computer", async () => {
      const { to } = await answered('desktop');
      const { base, mark, params } = landed(to);
      expect(base).toBe('http://127.0.0.1:41730/google/return');
      expect(mark).toBe('?');
      expect(params.get('code')).toBeTruthy();
    });

    it("sends the phone's code to the app's own scheme", async () => {
      const { to } = await answered('phone');
      const { base, mark, params } = landed(to);
      expect(base).toBe('virgo://google-return');
      expect(mark).toBe('?');
      expect(params.get('code')).toBeTruthy();
    });

    it('answers a sign-in once', async () => {
      const { service, started, google } = await answered();
      const again = await service.callback({ state: started.attempt, code: 'google-code' });
      expect(landed(again).params.get('error')).toBe('expired');
      expect(landed(again).params.get('code')).toBeNull();
      expect(google.exchange).toHaveBeenCalledTimes(1);
    });

    it('sends an unknown sign-in to the web with nothing in hand', async () => {
      const { service, google } = setup();
      for (const state of ['not-a-sign-in', undefined, 42]) {
        const to = await service.callback({ state, code: 'google-code' });
        const { base, params } = landed(to);
        expect(base).toBe('https://web.virgo.ph/google-return');
        expect(params.get('error')).toBe('expired');
        expect(params.get('attempt')).toBeNull();
      }
      expect(google.exchange).not.toHaveBeenCalled();
    });

    it('refuses a sign-in past its ten minutes, without spending the code', async () => {
      const { service, rows, google } = setup();
      const { attempt } = await service.start('web');
      rows.get(attempt)!.expires_at = new Date(Date.now() - 1000);
      const to = await service.callback({ state: attempt, code: 'google-code' });
      expect(landed(to).params.get('error')).toBe('expired');
      expect(google.exchange).not.toHaveBeenCalled();
    });

    it.each([
      ['access_denied', 'cancelled'],
      ['invalid_request', 'failed'],
    ])('says Google\'s "%s" as "%s"', async (error, word) => {
      const { service, google } = setup();
      const { attempt } = await service.start('phone');
      const to = await service.callback({ state: attempt, error });
      expect(landed(to).base).toBe('virgo://google-return');
      expect(landed(to).params.get('error')).toBe(word);
      expect(google.exchange).not.toHaveBeenCalled();
    });

    it.each([
      [new UnauthorizedException(), 'exchange', 'failed'],
      [new ServiceUnavailableException(), 'exchange', 'failed'],
      [new UnauthorizedException(), 'verify', 'failed'],
      [new GoogleEmailInUseException(), 'googleAccount', 'email-in-use'],
      [new ConflictException(), 'googleAccount', 'other-google-account'],
      [new BadRequestException(), 'googleAccount', 'no-email'],
      [new Error('database went away'), 'googleAccount', 'failed'],
    ])('turns %p from %s into "%s", with no code', async (error, where, word) => {
      const ctx = setup();
      const { attempt } = await ctx.service.start('web');
      if (where === 'exchange') ctx.google.exchange.mockRejectedValueOnce(error);
      else if (where === 'verify') ctx.google.verify.mockRejectedValueOnce(error);
      else ctx.auth.googleAccount.mockRejectedValueOnce(error);
      const to = await ctx.service.callback({ state: attempt, code: 'google-code' });
      const { params } = landed(to);
      expect(params.get('error')).toBe(word);
      expect(params.get('code')).toBeNull();
      expect(ctx.rows.get(attempt)!.code_hash).toBeNull();
    });

    it.each([[undefined], [''], [7], ['x'.repeat(2001)]])('fails a return with code %p', async (code) => {
      const { service, google } = setup();
      const { attempt } = await service.start('web');
      const to = await service.callback({ state: attempt, code });
      expect(landed(to).params.get('error')).toBe('failed');
      expect(google.exchange).not.toHaveBeenCalled();
    });

    it('fails, where it began, once the client is taken away', async () => {
      const ctx = setup();
      const { attempt } = await ctx.service.start('desktop');
      const off = new GoogleSignInService(
        ctx.db as unknown as DatabaseService,
        { get: () => undefined } as unknown as ConfigService,
        ctx.google as unknown as GoogleIdentityService,
        ctx.auth as unknown as AuthService,
        ctx.users as unknown as UsersRepository,
      );
      const to = await off.callback({ state: attempt, code: 'google-code' });
      expect(landed(to).base).toBe('http://127.0.0.1:41730/google/return');
      expect(landed(to).params.get('error')).toBe('failed');
      expect(ctx.google.exchange).not.toHaveBeenCalled();
    });
  });

  describe('claim', () => {
    it('issues the session for the secret and the code together, once', async () => {
      const { service, started, code, auth, rows } = await answered();
      const context = { origin: 'https://web.virgo.ph' };
      await expect(service.claim(started.attempt, started.secret, code, context)).resolves.toBe(SESSION);
      expect(auth.finishGoogleSignIn).toHaveBeenCalledWith(USER, true, context, expect.any(Function));
      expect(rows.get(started.attempt)!.claimed_at).not.toBeNull();

      await expect(service.claim(started.attempt, started.secret, code)).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
      expect(auth.finishGoogleSignIn).toHaveBeenCalledTimes(1);
    });

    it('refuses the code without the secret', async () => {
      const { service, started, code, auth } = await answered('phone');
      await expect(
        service.claim(started.attempt, 'someone-elses-secret-of-some-length', code),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(auth.finishGoogleSignIn).not.toHaveBeenCalled();
    });

    it('refuses the secret without the code', async () => {
      const { service, started, auth } = await answered();
      await expect(
        service.claim(started.attempt, started.secret, 'a-code-nobody-was-given-xxxxxxxx'),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      expect(auth.finishGoogleSignIn).not.toHaveBeenCalled();
    });

    it('refuses before Google has answered', async () => {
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
      auth.finishGoogleSignIn.mockRejectedValueOnce(new ForbiddenException('You paused this account.'));
      await expect(service.claim(started.attempt, started.secret, code)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      expect(rows.get(started.attempt)!.claimed_at).toBeNull();

      await expect(
        service.claim(started.attempt, started.secret, code, { unpause: true }),
      ).resolves.toBe(SESSION);
      expect(auth.finishGoogleSignIn).toHaveBeenLastCalledWith(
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
      expect(auth.finishGoogleSignIn).toHaveBeenCalledTimes(2);
    });
  });
});
