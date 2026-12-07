import { createHash, generateKeyPairSync } from 'node:crypto';
import { ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { GoogleIdentityService } from './google-identity.service';

/**
 * Google's half of the sign-in, with a key made here standing in for
 * Google's: the token is only believed when that key signed it, for this
 * client, from Google, with this sign-in's nonce.
 */

const CLIENT = 'client-1.apps.googleusercontent.com';
const NONCE = 'the-raw-nonce-of-this-sign-in';
const KID = 'google-key-1';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const JWK = { ...(publicKey.export({ format: 'jwk' }) as object), kid: KID, alg: 'RS256', use: 'sig' };
const other = generateKeyPairSync('rsa', { modulusLength: 2048 });

const jwt = new JwtService({});

function sign(
  claims: Record<string, unknown> = {},
  options: { kid?: string; key?: typeof privateKey; expiresIn?: number } = {},
) {
  return jwt.sign(
    {
      iss: 'https://accounts.google.com',
      aud: CLIENT,
      azp: CLIENT,
      sub: '1087',
      email: 'Mika@Gmail.com',
      email_verified: true,
      name: '  Mika   Reyes ',
      nonce: createHash('sha256').update(NONCE).digest('hex'),
      ...claims,
    },
    {
      privateKey: (options.key ?? privateKey).export({ type: 'pkcs8', format: 'pem' }).toString(),
      algorithm: 'RS256',
      keyid: options.kid ?? KID,
      expiresIn: options.expiresIn ?? 300,
    },
  );
}

function answer(status: number, body: unknown): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as Response;
}

let fetchMock: jest.SpyInstance;
beforeEach(() => {
  fetchMock = jest.spyOn(global, 'fetch').mockImplementation(async (url) => {
    if (String(url) === 'https://www.googleapis.com/oauth2/v3/certs') return answer(200, { keys: [JWK] });
    throw new Error(`unexpected fetch ${String(url)}`);
  });
});
afterEach(() => fetchMock.mockRestore());

describe('GoogleIdentityService.verify', () => {
  it('reads a token Google signed for this client and this sign-in', async () => {
    const service = new GoogleIdentityService(jwt);
    await expect(service.verify(sign(), NONCE, CLIENT)).resolves.toEqual({
      sub: '1087',
      email: 'mika@gmail.com',
      emailVerified: true,
      emailAuthoritative: true,
      name: 'Mika Reyes',
    });
  });

  it('takes the issuer without its https:// too, as Google documents', async () => {
    const service = new GoogleIdentityService(jwt);
    await expect(service.verify(sign({ iss: 'accounts.google.com' }), NONCE, CLIENT)).resolves.toMatchObject({
      sub: '1087',
    });
  });

  it.each([
    ['another app', { aud: 'someone-else.apps.googleusercontent.com' }],
    ['another client of the project', { azp: 'android.apps.googleusercontent.com' }],
    ['another issuer', { iss: 'https://evil.example.com' }],
    ['another sign-in', { nonce: createHash('sha256').update('another').digest('hex') }],
    ['the raw nonce', { nonce: NONCE }],
    ['no nonce', { nonce: undefined }],
    ['no subject', { sub: '' }],
  ])('refuses a token made out to %s', async (_label, claims) => {
    const service = new GoogleIdentityService(jwt);
    await expect(service.verify(sign(claims), NONCE, CLIENT)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('refuses an expired token', async () => {
    const service = new GoogleIdentityService(jwt);
    await expect(service.verify(sign({}, { expiresIn: -10 }), NONCE, CLIENT)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it("refuses a token signed with somebody else's key under Google's key id", async () => {
    const service = new GoogleIdentityService(jwt);
    await expect(service.verify(sign({}, { key: other.privateKey }), NONCE, CLIENT)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('refuses a token that is not RS256, or not a token', async () => {
    const service = new GoogleIdentityService(jwt);
    const hs = jwt.sign({ sub: '1087', aud: CLIENT }, { secret: 'x', algorithm: 'HS256' });
    await expect(service.verify(hs, NONCE, CLIENT)).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(service.verify('nonsense', NONCE, CLIENT)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  // Anyone can make up a key id, so an unknown one sends for the set at
  // most once a minute: never a fetch from Google per forged token.
  it('asks again for a key id it has not seen, at most once a minute', async () => {
    let now = Date.parse('2026-12-08T00:00:00Z');
    const clock = jest.spyOn(Date, 'now').mockImplementation(() => now);
    try {
      const service = new GoogleIdentityService(jwt);
      await service.verify(sign(), NONCE, CLIENT);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      await service.verify(sign(), NONCE, CLIENT);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      const unknown = () => service.verify(sign({}, { kid: 'unknown' }), NONCE, CLIENT);
      await expect(unknown()).rejects.toBeInstanceOf(UnauthorizedException);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      now += 61_000;
      await expect(unknown()).rejects.toBeInstanceOf(UnauthorizedException);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      for (let i = 0; i < 5; i++) await expect(unknown()).rejects.toBeInstanceOf(UnauthorizedException);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      clock.mockRestore();
    }
  });

  it('says so when Google cannot be asked for its keys', async () => {
    fetchMock.mockImplementation(async () => answer(503, {}));
    const service = new GoogleIdentityService(jwt);
    await expect(service.verify(sign(), NONCE, CLIENT)).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it.each([
    ['a Gmail address', { email: 'mika@gmail.com' }, true, true],
    ['a googlemail.com address', { email: 'mika@googlemail.com' }, true, true],
    ['a Workspace address', { email: 'mika@studio.ph', hd: 'studio.ph' }, true, true],
    ['another address Google checked once', { email: 'mika@yahoo.com' }, true, false],
    ['an address Google has not checked', { email: 'mika@gmail.com', email_verified: false }, false, false],
    ['the string "true"', { email: 'mika@yahoo.com', email_verified: 'true' }, true, false],
  ])('reads %s', async (_label, claims, verified, authoritative) => {
    const service = new GoogleIdentityService(jwt);
    const identity = await service.verify(sign(claims), NONCE, CLIENT);
    expect(identity.emailVerified).toBe(verified);
    expect(identity.emailAuthoritative).toBe(authoritative);
  });

  it('reads no address and no name as none', async () => {
    const service = new GoogleIdentityService(jwt);
    const identity = await service.verify(sign({ email: undefined, name: undefined }), NONCE, CLIENT);
    expect(identity).toMatchObject({ email: null, emailVerified: false, emailAuthoritative: false, name: null });
  });
});

describe('GoogleIdentityService.exchange', () => {
  const INPUT = {
    code: 'google-code',
    codeVerifier: 'the-verifier',
    clientId: CLIENT,
    clientSecret: 'not-a-real-secret',
    redirectUri: 'https://api.virgo.ph/auth/google/callback',
  };

  it('trades the code, verifier and secret for the ID token', async () => {
    fetchMock.mockImplementation(async () => answer(200, { id_token: 'the.id.token', access_token: 'x' }));
    const service = new GoogleIdentityService(jwt);
    await expect(service.exchange(INPUT)).resolves.toBe('the.id.token');
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://oauth2.googleapis.com/token');
    expect(init.method).toBe('POST');
    expect(Object.fromEntries(new URLSearchParams(init.body as string))).toEqual({
      grant_type: 'authorization_code',
      code: 'google-code',
      code_verifier: 'the-verifier',
      client_id: CLIENT,
      client_secret: 'not-a-real-secret',
      redirect_uri: 'https://api.virgo.ph/auth/google/callback',
    });
  });

  it.each([
    [400, { error: 'invalid_grant' }],
    [401, { error: 'invalid_client' }],
    [200, { access_token: 'no id token' }],
    [500, 'not json'],
  ])('refuses %p %p', async (status, body) => {
    fetchMock.mockImplementation(async () => answer(status as number, body));
    const service = new GoogleIdentityService(jwt);
    await expect(service.exchange(INPUT)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('says so when Google cannot be reached', async () => {
    fetchMock.mockImplementation(async () => {
      throw new Error('network down');
    });
    const service = new GoogleIdentityService(jwt);
    await expect(service.exchange(INPUT)).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
