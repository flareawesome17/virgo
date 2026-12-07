import { createHash, createPublicKey, timingSafeEqual } from 'node:crypto';
import {
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';

/** What a Google ID token says, once it has been proved to be Google's. */
export interface GoogleIdentity {
  /** Google's identifier for the person, stable across this project's clients. */
  sub: string;
  /** Null when Google sent none. */
  email: string | null;
  /** Whether Google vouches for the address. */
  emailVerified: boolean;
  /**
   * Whether Google is the address's own provider: a Gmail address, or a
   * Google Workspace account (`hd`). Only then does Google's word prove who
   * holds the address today. A Google account can be made on any address,
   * and `email_verified` then only says it was checked once, when the account
   * was made; the address may have changed hands since.
   */
  emailAuthoritative: boolean;
  /** The name on the Google account, when the profile scope gave one. */
  name: string | null;
}

/** The parts of a sign-in the token endpoint needs to hand over the token. */
export interface GoogleCodeExchange {
  code: string;
  codeVerifier: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

interface GoogleKey {
  kty: string;
  kid: string;
  use?: string;
  alg?: string;
  n: string;
  e: string;
}

/** Google writes either form into `iss`, as its documentation says. */
const GOOGLE_ISSUERS: [string, ...string[]] = ['https://accounts.google.com', 'accounts.google.com'];
const GOOGLE_KEYS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
/** Google rotates its keys every few days and publishes the next well before. */
const KEYS_TTL_MS = 60 * 60_000;
/** The soonest an unknown key id may send for the set again. */
const KEYS_REFETCH_MIN_MS = 60_000;
/** The address domains Google itself is the mail provider for. */
const GMAIL = /@(gmail|googlemail)\.com$/;

/**
 * Proves an ID token came from Google, for this app, for this sign-in.
 *
 * The API gets the token straight from Google's token endpoint, in exchange
 * for the code the browser brought back, but it is checked as though a
 * stranger had handed it over all the same: Google's key signed it, Google
 * issued it, it was made out to this client and not another app the person
 * uses, it has not expired, and it answers the one-time value this sign-in
 * began with.
 *
 * No library beyond what the API already has, as with Apple: Google
 * publishes its keys as JWKs, Node turns a JWK into a key, and the JWT module
 * verifies with it.
 */
@Injectable()
export class GoogleIdentityService {
  private readonly logger = new Logger(GoogleIdentityService.name);
  private keys: { at: number; byId: Map<string, string> } | null = null;

  constructor(private readonly jwt: JwtService) {}

  /**
   * Trades the code Google sent the browser back with for the ID token,
   * server to server, with the client secret and the PKCE verifier. A code
   * that was lifted on its way is no use without both.
   */
  async exchange(input: GoogleCodeExchange): Promise<string> {
    const refused = () =>
      new UnauthorizedException('Google could not confirm that sign-in. Try again.');
    let response: Response;
    try {
      response = await fetch(GOOGLE_TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code: input.code,
          code_verifier: input.codeVerifier,
          client_id: input.clientId,
          client_secret: input.clientSecret,
          redirect_uri: input.redirectUri,
        }).toString(),
        signal: AbortSignal.timeout(10_000),
      });
    } catch (error) {
      this.logger.error(`Could not reach Google's token endpoint: ${(error as Error).message}`);
      throw new ServiceUnavailableException(
        'Sign in with Google is not available right now. Try again in a moment.',
      );
    }

    let body: { id_token?: unknown; error?: unknown } = {};
    try {
      body = (await response.json()) as typeof body;
    } catch {
      // Read as a refusal below.
    }
    if (!response.ok || typeof body.id_token !== 'string') {
      // invalid_grant is a code used twice or too late: the person's doing.
      // Anything else is ours to look at (a wrong secret, a wrong redirect).
      const reason = typeof body.error === 'string' ? body.error : `HTTP ${response.status}`;
      if (reason !== 'invalid_grant') {
        this.logger.error(`Google refused the code exchange: ${reason}`);
      }
      throw refused();
    }
    return body.id_token;
  }

  /** Google's signing keys as PEM, by key id. `fresh` skips the cache. */
  private async loadKeys(fresh = false): Promise<Map<string, string>> {
    // `fresh` is asked for by a token whose key id is not in the set, and
    // anyone can make one up: without a floor, every such token was a fetch
    // from Google. Once a minute is plenty for a key Google has just begun using.
    const age = this.keys ? Date.now() - this.keys.at : Infinity;
    if (age < (fresh ? KEYS_REFETCH_MIN_MS : KEYS_TTL_MS)) {
      return this.keys!.byId;
    }
    let body: { keys?: GoogleKey[] };
    try {
      const response = await fetch(GOOGLE_KEYS_URL, { signal: AbortSignal.timeout(8000) });
      if (!response.ok) throw new Error(`Google answered ${response.status}`);
      body = (await response.json()) as { keys?: GoogleKey[] };
    } catch (error) {
      // An old set is better than none: Google keeps a key in service for
      // days after it publishes the next.
      if (this.keys) return this.keys.byId;
      this.logger.error(`Could not read Google's signing keys: ${(error as Error).message}`);
      throw new ServiceUnavailableException(
        'Sign in with Google is not available right now. Try again in a moment.',
      );
    }

    const byId = new Map<string, string>();
    for (const key of body.keys ?? []) {
      if (key.kty !== 'RSA' || !key.kid) continue;
      try {
        const pem = createPublicKey({ key: key as never, format: 'jwk' })
          .export({ type: 'spki', format: 'pem' })
          .toString();
        byId.set(key.kid, pem);
      } catch {
        // A key Node cannot read is a key no token can be checked against.
      }
    }
    this.keys = { at: Date.now(), byId };
    return byId;
  }

  /**
   * The identity in an ID token, or a 401.
   *
   * `rawNonce` is the one-time value this sign-in began with. Google was
   * given its SHA-256 and wrote that into the token, so a token from any
   * other sign-in does not answer it. `audience` is the OAuth client the
   * token must be made out to.
   */
  async verify(idToken: string, rawNonce: string, audience: string): Promise<GoogleIdentity> {
    const refused = () =>
      new UnauthorizedException('Google could not confirm that sign-in. Try again.');

    // The header says which of Google's keys signed it. Read without
    // trusting anything else in the token.
    let kid: string;
    try {
      const header = JSON.parse(
        Buffer.from(idToken.split('.')[0] ?? '', 'base64url').toString('utf8'),
      ) as { kid?: unknown; alg?: unknown };
      if (header.alg !== 'RS256' || typeof header.kid !== 'string') throw refused();
      kid = header.kid;
    } catch {
      throw refused();
    }

    let pem = (await this.loadKeys()).get(kid);
    // A key id not seen before is most likely a key Google has just begun using.
    if (!pem) pem = (await this.loadKeys(true)).get(kid);
    if (!pem) throw refused();

    let claims: Record<string, unknown>;
    try {
      claims = await this.jwt.verifyAsync<Record<string, unknown>>(idToken, {
        publicKey: pem,
        algorithms: ['RS256'],
        issuer: GOOGLE_ISSUERS,
        audience,
      });
    } catch {
      throw refused();
    }

    const expected = createHash('sha256').update(rawNonce).digest('hex');
    const given = typeof claims.nonce === 'string' ? claims.nonce : '';
    const a = Buffer.from(expected);
    const b = Buffer.from(given);
    if (a.length !== b.length || !timingSafeEqual(a, b)) throw refused();

    // A token issued to another client of the same project is not ours.
    if (claims.azp !== undefined && claims.azp !== audience) throw refused();
    if (typeof claims.sub !== 'string' || claims.sub.length === 0) throw refused();

    const yes = (value: unknown) => value === true || value === 'true';
    const email =
      typeof claims.email === 'string' && claims.email.includes('@')
        ? claims.email.trim().toLowerCase()
        : null;
    const emailVerified = email !== null && yes(claims.email_verified);
    const hostedDomain = typeof claims.hd === 'string' && claims.hd.length > 0;
    const name =
      typeof claims.name === 'string'
        ? claims.name.replace(/\s+/g, ' ').trim().slice(0, 120) || null
        : null;
    return {
      sub: claims.sub,
      email,
      emailVerified,
      emailAuthoritative: emailVerified && email !== null && (GMAIL.test(email) || hostedDomain),
      name,
    };
  }
}
