import { ConflictException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import type { PromosService } from '../promos/promos.service';
import type { StorageService } from '../storage/storage.service';
import type { AppleIdentity } from './apple-identity.service';
import { AuthService } from './auth.service';
import type { SessionsService } from './sessions.service';
import type { TwoFactorService } from './two-factor.service';
import type { UserRow, UsersRepository } from './users.repository';

/**
 * Which account a sign-in with Apple opens, when no account has that Apple ID
 * yet: the one with its address, or a new one.
 *
 * Somebody can register with another person's address and a password of their
 * own, and wait. The account cannot sign in until the address is proven, so
 * when its owner later signs in with Apple and the account is tied to their
 * Apple ID, the password whoever registered typed must not come with it.
 */

const PASSWORD = 'correct horse battery staple';
const HASH = bcrypt.hashSync(PASSWORD, 4);

const APPLE: AppleIdentity = {
  sub: 'apple-sub-1',
  email: 'mika@icloud.com',
  emailVerified: true,
  privateEmail: false,
};

function userWith(overrides: Partial<UserRow> = {}): UserRow {
  return {
    id: 'user-1',
    email: 'mika@icloud.com',
    password_hash: HASH,
    email_verified_at: new Date('2026-01-01T00:00:00Z'),
    disabled_until: null,
    suspended_at: null,
    two_factor_enabled_at: null,
    two_factor_recovery_codes: [],
    apple_sub: null,
    ...overrides,
  } as UserRow;
}

/**
 * The repository, with linkApple doing what APPLE_LINK_SQL does: nothing to an
 * account with another Apple ID, and a new password only where the address
 * was never proven. That SQL itself is run against Postgres separately.
 */
function serviceWith(found: { byEmail?: UserRow | null }) {
  const made = userWith({ id: 'user-new', apple_sub: APPLE.sub });
  const users = {
    findByAppleSub: jest.fn(async (_sub: string) => null as UserRow | null),
    findByEmail: jest.fn(async (_email: string) => found.byEmail ?? null),
    linkApple: jest.fn(async (id: string, sub: string, hash: string | null) => {
      const row = found.byEmail;
      if (!row || row.id !== id || row.apple_sub) return null;
      return {
        ...row,
        apple_sub: sub,
        password_hash: !row.email_verified_at && hash !== null ? hash : row.password_hash,
        email_verified_at: row.email_verified_at ?? new Date(),
      } as UserRow;
    }),
    create: jest.fn(async (..._args: unknown[]) => made),
  };
  const config = {
    get: jest.fn((key: string, fallback?: string) => (key === 'BCRYPT_ROUNDS' ? '4' : fallback)),
  };
  const service = new AuthService(
    users as unknown as UsersRepository,
    {} as unknown as JwtService,
    config as unknown as ConfigService,
    {} as unknown as StorageService,
    {} as unknown as PromosService,
    {} as unknown as TwoFactorService,
    {} as unknown as SessionsService,
    {} as never,
  );
  return { service, users };
}

describe('AuthService.appleAccount', () => {
  it('ties itself to an account whose address was never proven, and its old password stops working', async () => {
    const unproven = userWith({ email_verified_at: null });
    const { service, users } = serviceWith({ byEmail: unproven });

    const { user, isNew } = await service.appleAccount(APPLE, undefined);

    expect(isNew).toBe(false);
    expect(user).toMatchObject({ id: 'user-1', apple_sub: 'apple-sub-1' });
    expect(user.email_verified_at).not.toBeNull();
    const [id, sub, hash] = users.linkApple.mock.calls[0];
    expect([id, sub]).toEqual(['user-1', 'apple-sub-1']);
    expect(typeof hash).toBe('string');
    // Not the password whoever made the account typed.
    expect(await bcrypt.compare(PASSWORD, user.password_hash)).toBe(false);
    expect(users.create).not.toHaveBeenCalled();
  });

  it('ties itself to an account whose address was proven, keeping its password', async () => {
    const { service, users } = serviceWith({ byEmail: userWith() });

    const { user, isNew } = await service.appleAccount(APPLE, undefined);

    expect(isNew).toBe(false);
    expect(users.linkApple).toHaveBeenCalledWith('user-1', 'apple-sub-1', null);
    expect(user.password_hash).toBe(HASH);
    expect(await bcrypt.compare(PASSWORD, user.password_hash)).toBe(true);
    expect(users.create).not.toHaveBeenCalled();
  });

  it('refuses an account that already has a different Apple ID on it', async () => {
    const { service, users } = serviceWith({ byEmail: userWith({ apple_sub: 'someone-else' }) });

    await expect(service.appleAccount(APPLE, undefined)).rejects.toBeInstanceOf(ConflictException);
    expect(users.create).not.toHaveBeenCalled();
  });

  it('makes a new account, proven, with no roles and no known password, when nobody has the address', async () => {
    const { service, users } = serviceWith({});

    const result = await service.appleAccount(APPLE, '  Mika   Reyes ');

    expect(result).toMatchObject({ isNew: true, user: { id: 'user-new' } });
    expect(users.linkApple).not.toHaveBeenCalled();
    const [email, hash, name, roles, details] = users.create.mock.calls[0] as [
      string,
      string,
      string,
      string[],
      Record<string, unknown>,
    ];
    expect(email).toBe('mika@icloud.com');
    expect(name).toBe('Mika Reyes');
    expect(roles).toEqual([]);
    expect(details).toEqual({ appleSub: 'apple-sub-1', emailVerified: true });
    expect(await bcrypt.compare(PASSWORD, hash)).toBe(false);
  });
});

/**
 * Signing in with Apple on the phone, once Apple has vouched for the person.
 * The pause screen says that signing in again asks whether to unpause, which
 * a password and Google did and Apple could not.
 */
describe('AuthService.signInWithApple, on a paused account', () => {
  const PAUSED = { apple_sub: APPLE.sub, disabled_until: new Date(Date.now() + 30 * 86_400_000) };

  function pausedService(user: UserRow) {
    const users = {
      findByAppleSub: jest.fn(async (_sub: string) => user),
      enable: jest.fn(async (id: string) => userWith({ id, apple_sub: APPLE.sub, disabled_until: null })),
      storeRefreshToken: jest.fn(async () => undefined),
    };
    const twoFactor = {
      createLoginChallenge: jest.fn(async () => ({
        challengeToken: 'challenge',
        expiresIn: '10m' as const,
        email: 'mika@icloud.com',
      })),
    };
    const apple = { verify: jest.fn(async (_token: string, _nonce: string) => APPLE) };
    const service = new AuthService(
      users as unknown as UsersRepository,
      { signAsync: jest.fn(async () => 'access-token') } as unknown as JwtService,
      {
        get: jest.fn((key: string, fallback?: string) => (key === 'BCRYPT_ROUNDS' ? '4' : fallback)),
        getOrThrow: jest.fn(() => 'a-test-secret-that-is-long-enough-to-sign-with'),
      } as unknown as ConfigService,
      {} as unknown as StorageService,
      {} as unknown as PromosService,
      twoFactor as unknown as TwoFactorService,
      { alertNewSignIn: jest.fn(async () => undefined) } as unknown as SessionsService,
      apple as never,
    );
    return { service, users, twoFactor, apple };
  }

  it('refuses it, and the same answer from Apple lifts it once asked', async () => {
    const { service, users, apple } = pausedService(userWith(PAUSED));

    await expect(service.signInWithApple('token', 'nonce', undefined)).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'ACCOUNT_DISABLED' }),
    });
    expect(users.enable).not.toHaveBeenCalled();

    const result = await service.signInWithApple('token', 'nonce', undefined, { unpause: true });
    expect(users.enable).toHaveBeenCalledWith('user-1');
    expect(result).toMatchObject({ accessToken: 'access-token', isNew: false });
    // Asked again with what the phone already has, not another trip to Apple.
    expect(apple.verify.mock.calls).toEqual([
      ['token', 'nonce'],
      ['token', 'nonce'],
    ]);
  });

  it('leaves the pause until the code, with two-step sign-in on', async () => {
    const { service, users, twoFactor } = pausedService(
      userWith({ ...PAUSED, two_factor_enabled_at: new Date('2026-02-01T00:00:00Z') }),
    );

    const result = await service.signInWithApple('token', 'nonce', undefined, { unpause: true });
    expect(result).toMatchObject({ twoFactorRequired: true, challengeToken: 'challenge' });
    expect(twoFactor.createLoginChallenge).toHaveBeenCalled();
    expect(users.enable).not.toHaveBeenCalled();
  });

  it('never lifts a suspension', async () => {
    const { service, users } = pausedService(
      userWith({ ...PAUSED, suspended_at: new Date('2026-09-01T00:00:00Z') }),
    );

    await expect(
      service.signInWithApple('token', 'nonce', undefined, { unpause: true }),
    ).rejects.toMatchObject({ response: expect.objectContaining({ code: 'ACCOUNT_SUSPENDED' }) });
    expect(users.enable).not.toHaveBeenCalled();
  });
});
