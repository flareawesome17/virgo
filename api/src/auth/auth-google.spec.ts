import { BadRequestException, ConflictException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import type { PromosService } from '../promos/promos.service';
import type { StorageService } from '../storage/storage.service';
import { AuthService, GoogleEmailInUseException } from './auth.service';
import type { GoogleIdentity } from './google-identity.service';
import type { SessionsService } from './sessions.service';
import type { TwoFactorService } from './two-factor.service';
import type { UserRow, UsersRepository } from './users.repository';

/**
 * Which account a Google sign-in opens.
 *
 * The one that Google account opened before; then the one with its address,
 * only where Google is the address's own provider; then a new one. And once
 * the account is known, the same refusals a password sign-in has.
 */

const PASSWORD = 'correct horse battery staple';
const HASH = bcrypt.hashSync(PASSWORD, 4);

const GMAIL: GoogleIdentity = {
  sub: 'google-sub-1',
  email: 'mika@gmail.com',
  emailVerified: true,
  emailAuthoritative: true,
  name: 'Mika Reyes',
};

function userWith(overrides: Partial<UserRow> = {}): UserRow {
  return {
    id: 'user-1',
    email: 'mika@gmail.com',
    password_hash: HASH,
    email_verified_at: new Date('2026-01-01T00:00:00Z'),
    disabled_until: null,
    suspended_at: null,
    two_factor_enabled_at: null,
    two_factor_recovery_codes: [],
    google_sub: null,
    ...overrides,
  } as UserRow;
}

function serviceWith(found: { bySub?: UserRow | null; byEmail?: UserRow | null; linked?: UserRow | null }) {
  const made = userWith({ id: 'user-new', google_sub: GMAIL.sub });
  const users = {
    findByGoogleSub: jest.fn(async (_sub: string) => found.bySub ?? null),
    findByEmail: jest.fn(async (_email: string) => found.byEmail ?? null),
    linkGoogle: jest.fn(async (_id: string, _sub: string, _hash: string | null) =>
      found.linked === undefined ? userWith({ google_sub: GMAIL.sub }) : found.linked,
    ),
    create: jest.fn(async (..._args: unknown[]) => made),
    findById: jest.fn(async () => made),
    storeRefreshToken: jest.fn(async () => undefined),
    enable: jest.fn(async (id: string) => userWith({ id, disabled_until: null })),
  };
  const jwt = { signAsync: jest.fn(async () => 'access-token') };
  const config = {
    get: jest.fn((key: string, fallback?: string) => (key === 'BCRYPT_ROUNDS' ? '4' : fallback)),
    getOrThrow: jest.fn(() => 'a-test-secret-that-is-long-enough-to-sign-with'),
  };
  const twoFactor = {
    createLoginChallenge: jest.fn(async () => ({
      challengeToken: 'challenge',
      expiresIn: '10m' as const,
      email: 'mika@gmail.com',
    })),
  };
  const sessions = { alertNewSignIn: jest.fn(async () => undefined) };
  const service = new AuthService(
    users as unknown as UsersRepository,
    jwt as unknown as JwtService,
    config as unknown as ConfigService,
    {} as unknown as StorageService,
    {} as unknown as PromosService,
    twoFactor as unknown as TwoFactorService,
    sessions as unknown as SessionsService,
    {} as never,
  );
  return { service, users, jwt, twoFactor };
}

describe('AuthService.googleAccount', () => {
  it('opens the account that Google account opened before, whatever its address now', async () => {
    const mine = userWith({ email: 'changed@studio.ph', google_sub: GMAIL.sub });
    const { service, users } = serviceWith({ bySub: mine });
    await expect(service.googleAccount(GMAIL)).resolves.toEqual({ user: mine, isNew: false });
    expect(users.findByEmail).not.toHaveBeenCalled();
    expect(users.create).not.toHaveBeenCalled();
  });

  it('ties itself to the account with its Gmail address, keeping its password', async () => {
    const existing = userWith();
    const { service, users } = serviceWith({ byEmail: existing });
    const result = await service.googleAccount(GMAIL);
    expect(result.isNew).toBe(false);
    expect(users.findByEmail).toHaveBeenCalledWith('mika@gmail.com');
    expect(users.linkGoogle).toHaveBeenCalledWith('user-1', 'google-sub-1', null);
    expect(users.create).not.toHaveBeenCalled();
  });

  it('ties itself to a Workspace address too', async () => {
    const { service, users } = serviceWith({ byEmail: userWith({ email: 'mika@studio.ph' }) });
    await service.googleAccount({ ...GMAIL, email: 'mika@studio.ph', emailAuthoritative: true });
    expect(users.linkGoogle).toHaveBeenCalled();
  });

  it('replaces the password of an account whose address was never proven', async () => {
    const unproven = userWith({ email_verified_at: null });
    const { service, users } = serviceWith({ byEmail: unproven });
    await service.googleAccount(GMAIL);
    const [, , hash] = users.linkGoogle.mock.calls[0];
    expect(typeof hash).toBe('string');
    // Not the password whoever made the account typed.
    expect(await bcrypt.compare(PASSWORD, hash as string)).toBe(false);
  });

  it('leaves an account on an address Google only checked once to its password', async () => {
    const { service, users } = serviceWith({ byEmail: userWith({ email: 'mika@yahoo.com' }) });
    await expect(
      service.googleAccount({ ...GMAIL, email: 'mika@yahoo.com', emailAuthoritative: false }),
    ).rejects.toBeInstanceOf(GoogleEmailInUseException);
    expect(users.linkGoogle).not.toHaveBeenCalled();
    expect(users.create).not.toHaveBeenCalled();
  });

  it('refuses an account that already has a different Google account on it', async () => {
    const { service } = serviceWith({ byEmail: userWith({ google_sub: 'someone-else' }), linked: null });
    const refusal = service.googleAccount(GMAIL);
    await expect(refusal).rejects.toBeInstanceOf(ConflictException);
    await expect(refusal).rejects.not.toBeInstanceOf(GoogleEmailInUseException);
  });

  it('makes a new account, proven, named as Google names it, with no roles and no known password', async () => {
    const { service, users } = serviceWith({});
    const result = await service.googleAccount(GMAIL);
    expect(result).toMatchObject({ isNew: true, user: { id: 'user-new' } });
    const [email, hash, name, roles, details] = users.create.mock.calls[0] as [
      string,
      string,
      string,
      string[],
      Record<string, unknown>,
    ];
    expect(email).toBe('mika@gmail.com');
    expect(name).toBe('Mika Reyes');
    expect(roles).toEqual([]);
    expect(details).toEqual({ googleSub: 'google-sub-1', emailVerified: true });
    expect(await bcrypt.compare(PASSWORD, hash)).toBe(false);
  });

  it('makes a new account on an address Google only checked once, when nobody has it', async () => {
    const { service, users } = serviceWith({});
    await service.googleAccount({ ...GMAIL, email: 'mika@yahoo.com', emailAuthoritative: false });
    expect(users.create).toHaveBeenCalled();
  });

  it.each([
    ['no address', { email: null, emailVerified: false, emailAuthoritative: false }],
    ['an address Google has not checked', { emailVerified: false, emailAuthoritative: false }],
  ])('makes nothing for %s', async (_label, identity) => {
    const { service, users } = serviceWith({ byEmail: userWith() });
    await expect(service.googleAccount({ ...GMAIL, ...identity })).rejects.toBeInstanceOf(BadRequestException);
    // An unchecked address is never used to find an account either.
    expect(users.findByEmail).not.toHaveBeenCalled();
    expect(users.create).not.toHaveBeenCalled();
  });

  it('finds the first of two sign-ins for the same new person at once', async () => {
    const { service, users } = serviceWith({});
    const first = userWith({ id: 'user-first', google_sub: GMAIL.sub });
    users.create.mockRejectedValueOnce(new Error('duplicate key value violates unique constraint'));
    users.findByGoogleSub.mockResolvedValueOnce(null).mockResolvedValueOnce(first);
    await expect(service.googleAccount(GMAIL)).resolves.toEqual({ user: first, isNew: true });
  });
});

describe('AuthService.finishGoogleSignIn', () => {
  const PAUSED = { disabled_until: new Date(Date.now() + 30 * 86_400_000) };

  it('issues a session, after spending the claim', async () => {
    const { service, jwt } = serviceWith({});
    const order: string[] = [];
    jwt.signAsync.mockImplementation(async () => {
      order.push('issued');
      return 'access-token';
    });
    const result = await service.finishGoogleSignIn(userWith(), true, {}, async () => {
      order.push('spent');
    });
    expect(result).toMatchObject({ accessToken: 'access-token', isNew: true });
    expect(order[0]).toBe('spent');
  });

  it('refuses a pause without spending, and lifts it when asked', async () => {
    const { service, users } = serviceWith({});
    const spend = jest.fn(async () => undefined);
    await expect(service.finishGoogleSignIn(userWith(PAUSED), false, {}, spend)).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'ACCOUNT_DISABLED' }),
    });
    expect(spend).not.toHaveBeenCalled();

    const result = await service.finishGoogleSignIn(userWith(PAUSED), false, { unpause: true }, spend);
    expect(users.enable).toHaveBeenCalledWith('user-1');
    expect(result).toHaveProperty('accessToken');
  });

  it('never lifts a suspension', async () => {
    const { service, users } = serviceWith({});
    const user = userWith({ ...PAUSED, suspended_at: new Date('2026-09-01T00:00:00Z') });
    const spend = jest.fn(async () => undefined);
    await expect(service.finishGoogleSignIn(user, false, { unpause: true }, spend)).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'ACCOUNT_SUSPENDED' }),
    });
    expect(users.enable).not.toHaveBeenCalled();
    expect(spend).not.toHaveBeenCalled();
  });

  it('sends the second-step code, after spending, with no session', async () => {
    const { service, jwt, twoFactor } = serviceWith({});
    const user = userWith({ two_factor_enabled_at: new Date('2026-02-01T00:00:00Z') });
    const spend = jest.fn(async () => undefined);
    const result = await service.finishGoogleSignIn(user, false, {}, spend);
    expect(result).toMatchObject({ twoFactorRequired: true, challengeToken: 'challenge' });
    expect(spend).toHaveBeenCalledTimes(1);
    expect(twoFactor.createLoginChallenge).toHaveBeenCalled();
    expect(jwt.signAsync).not.toHaveBeenCalled();
  });
});
