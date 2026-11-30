import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DatabaseService } from '../database/database.service';
import { AuthService, GoogleEmailInUseException } from './auth.service';
import { GoogleIdentityService } from './google-identity.service';
import type { SignInContext } from './sessions.service';
import { UsersRepository } from './users.repository';

/** Where a sign-in started, which is where its code is sent afterwards. */
export type GoogleSurface = 'web' | 'desktop' | 'phone';

/**
 * Why a sign-in came back without a code, as the page or app is told in its
 * address. A word, never a sentence: each has its own wording, and an address
 * anybody can type is no place for text a page would show.
 */
export type GoogleFailure =
  | 'cancelled'
  | 'expired'
  | 'no-email'
  | 'other-google-account'
  | 'email-in-use'
  | 'failed';

/** What Google sends the browser back with, field by field. */
export interface GoogleAnswer {
  state?: unknown;
  code?: unknown;
  error?: unknown;
}

interface AttemptRow {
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

interface GoogleSettings {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  webReturn: string;
  desktopReturn: string;
  phoneReturn: string;
}

const GOOGLE_AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
/** Long enough to type a Google password and a code; short enough to forget. */
export const GOOGLE_ATTEMPT_MINUTES = 10;
/** The desktop app's own server, on the one port the API accepts it from. */
const DEFAULT_DESKTOP_RETURN = 'http://127.0.0.1:41730/google/return';
/** The phone app's own scheme (app.json), caught by the system's auth session. */
const DEFAULT_PHONE_RETURN = 'virgo://google-return';
const DEFAULT_WEB_APP = 'https://web.virgo.ph';

export const GOOGLE_INSERT_SQL = `
  insert into google_sign_in_attempts (id, surface, nonce, code_verifier, secret_hash, expires_at)
  values ($1, $2, $3, $4, $5, now() + make_interval(mins => $6))`;

/** A day after they lapse, so a sign-in that just failed can still be looked up. */
export const GOOGLE_TIDY_SQL = `
  delete from google_sign_in_attempts where expires_at < now() - interval '1 day'`;

export const GOOGLE_FIND_SQL = `
  select id, surface, nonce, code_verifier, secret_hash, code_hash, user_id, is_new,
         expires_at, claimed_at
    from google_sign_in_attempts
   where id = $1`;

/** Google's answer, once: a second visit for the same sign-in changes nothing. */
export const GOOGLE_ANSWER_SQL = `
  update google_sign_in_attempts
     set code_hash = $2, user_id = $3, is_new = $4
   where id = $1 and code_hash is null and claimed_at is null and expires_at > now()
  returning id`;

export const GOOGLE_SPEND_SQL = `
  update google_sign_in_attempts
     set claimed_at = now()
   where id = $1 and claimed_at is null and expires_at > now()
  returning id`;

/** URL-safe random text, `bytes` of it. */
function token(bytes: number): string {
  return randomBytes(bytes).toString('base64url');
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

/** Whether `value` hashes to `hash`, compared in constant time. */
function hashes(value: string, hash: string | null): boolean {
  if (!hash) return false;
  const a = Buffer.from(sha256(value));
  const b = Buffer.from(hash);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Google's authorize address with these parameters. */
export function googleAuthorizeUrl(params: Record<string, string>): string {
  return `${GOOGLE_AUTHORIZE_URL}?${new URLSearchParams(params).toString()}`;
}

/**
 * Sign in with Google: the web app, the desktop app through the system
 * browser, and the phone apps through the system's sign-in sheet (an
 * ASWebAuthenticationSession on iPhone, a Custom Tab on Android).
 *
 * Every one of them is sent to Google's page, and Google sends the browser
 * back here rather than to whatever started it. So a sign-in is written down
 * when it starts and carried across by its row (migration 122), as Apple's
 * browser sign-in is:
 *
 *   start     a row, a nonce and a PKCE verifier for Google, and a secret only
 *             the page or app holds
 *   callback  Google's code traded for an ID token here, the token proved,
 *             the account found or made, and a one-time code sent back to
 *             where it started
 *   claim     the secret and that code together, once, for the session
 *
 * The web page gets its code after a `#`, so it never reaches a server's log.
 * The desktop app's arrives in the system browser at the app's own server on
 * the same computer, and the phone's at the app's own scheme, which the
 * system's sheet hands straight to the app that opened it. Neither the code
 * nor the secret is any use without the other, so a sign-in somebody else
 * started and sent as a link gets them nothing.
 *
 * Off until GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET and
 * GOOGLE_OAUTH_REDIRECT_URI are set, and no app shows the button while it is.
 */
@Injectable()
export class GoogleSignInService {
  private readonly logger = new Logger(GoogleSignInService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly config: ConfigService,
    private readonly google: GoogleIdentityService,
    private readonly auth: AuthService,
    private readonly users: UsersRepository,
  ) {}

  private settings(): GoogleSettings | null {
    const read = (name: string) => (this.config.get<string>(name) ?? '').trim();
    const clientId = read('GOOGLE_OAUTH_CLIENT_ID');
    const clientSecret = read('GOOGLE_OAUTH_CLIENT_SECRET');
    const redirectUri = read('GOOGLE_OAUTH_REDIRECT_URI');
    if (!clientId || !clientSecret || !redirectUri) return null;
    const webApp = (read('WEB_APP_URL') || DEFAULT_WEB_APP).replace(/\/+$/, '');
    return {
      clientId,
      clientSecret,
      redirectUri,
      webReturn: `${webApp}/google-return`,
      desktopReturn: read('GOOGLE_DESKTOP_RETURN_URL') || DEFAULT_DESKTOP_RETURN,
      phoneReturn: read('GOOGLE_PHONE_RETURN_URL') || DEFAULT_PHONE_RETURN,
    };
  }

  /** Whether the apps should offer the button. */
  available(): boolean {
    return this.settings() !== null;
  }

  async start(surface: GoogleSurface): Promise<{ url: string; attempt: string; secret: string }> {
    const settings = this.settings();
    if (!settings) {
      throw new ServiceUnavailableException('Sign in with Google is not available here yet.');
    }
    const attempt = token(24);
    const nonce = token(24);
    const verifier = token(48);
    const secret = token(32);
    await this.db.query(GOOGLE_TIDY_SQL);
    await this.db.query(GOOGLE_INSERT_SQL, [
      attempt,
      surface,
      nonce,
      verifier,
      sha256(secret),
      GOOGLE_ATTEMPT_MINUTES,
    ]);
    const url = googleAuthorizeUrl({
      client_id: settings.clientId,
      redirect_uri: settings.redirectUri,
      response_type: 'code',
      scope: 'openid email profile',
      state: attempt,
      nonce: sha256(nonce),
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
      // Somebody with a work and a personal Google account picks which, every
      // time, rather than being signed in as whichever the browser had open.
      prompt: 'select_account',
      access_type: 'online',
    });
    return { url, attempt, secret };
  }

  /** Where the code, or the reason there is none, is sent. */
  private back(
    settings: GoogleSettings | null,
    surface: GoogleSurface,
    params: { attempt?: string; code?: string; error?: GoogleFailure },
  ): string {
    const base =
      surface === 'desktop'
        ? (settings?.desktopReturn ?? DEFAULT_DESKTOP_RETURN)
        : surface === 'phone'
          ? (settings?.phoneReturn ?? DEFAULT_PHONE_RETURN)
          : (settings?.webReturn ?? `${DEFAULT_WEB_APP}/google-return`);
    const query = Object.entries(params)
      .filter(([, value]) => value)
      .map(([key, value]) => `${key}=${encodeURIComponent(value as string)}`)
      .join('&');
    // The web page reads the fragment, which a browser never sends anywhere.
    // The desktop app's server has to read it, so it gets a query; it is on
    // the same computer and keeps no log. The phone's never reaches a server:
    // the system's sheet hands the whole address to the app.
    return `${base}${surface === 'web' ? '#' : '?'}${query}`;
  }

  /**
   * Google sending the browser back, answered with where to send it next.
   * Never throws: whatever went wrong, the person lands somewhere that can
   * say so.
   */
  async callback(answer: GoogleAnswer, context: SignInContext = {}): Promise<string> {
    const settings = this.settings();
    const state = typeof answer.state === 'string' ? answer.state.slice(0, 100) : '';
    const row = state ? await this.db.queryOne<AttemptRow>(GOOGLE_FIND_SQL, [state]) : null;
    // Nothing says where it began: the web is the likelier.
    if (!row) return this.back(settings, 'web', { error: 'expired' });

    const fail = (error: GoogleFailure) => this.back(settings, row.surface, { attempt: row.id, error });
    if (!settings) return fail('failed');
    if (row.code_hash || row.claimed_at || new Date(row.expires_at).getTime() <= Date.now()) {
      return fail('expired');
    }
    if (answer.error !== undefined) {
      return fail(answer.error === 'access_denied' ? 'cancelled' : 'failed');
    }
    if (typeof answer.code !== 'string' || answer.code.length === 0 || answer.code.length > 2000) {
      return fail('failed');
    }

    let account: Awaited<ReturnType<AuthService['googleAccount']>>;
    try {
      const idToken = await this.google.exchange({
        code: answer.code,
        codeVerifier: row.code_verifier,
        clientId: settings.clientId,
        clientSecret: settings.clientSecret,
        redirectUri: settings.redirectUri,
      });
      const identity = await this.google.verify(idToken, row.nonce, settings.clientId);
      account = await this.auth.googleAccount(identity, context);
    } catch (error) {
      if (error instanceof GoogleEmailInUseException) return fail('email-in-use');
      if (error instanceof ConflictException) return fail('other-google-account');
      if (error instanceof BadRequestException) return fail('no-email');
      if (!(error instanceof UnauthorizedException)) {
        this.logger.error(`Google sign-in failed: ${(error as Error).message}`);
      }
      return fail('failed');
    }

    const code = token(32);
    const answered = await this.db.queryOne<{ id: string }>(GOOGLE_ANSWER_SQL, [
      row.id,
      sha256(code),
      account.user.id,
      account.isNew,
    ]);
    if (!answered) return fail('expired');
    return this.back(settings, row.surface, { attempt: row.id, code });
  }

  /**
   * The session for a sign-in Google has answered, to the page or app
   * holding its secret and its code. Refused for a pause until `unpause` is
   * asked, and the row stays open for that second try; spent the moment it
   * goes through.
   */
  async claim(
    attempt: string,
    secret: string,
    code: string,
    context: SignInContext & { unpause?: boolean } = {},
  ) {
    const refused = () =>
      new UnauthorizedException('That sign-in has expired. Continue with Google again.');
    const row = await this.db.queryOne<AttemptRow>(GOOGLE_FIND_SQL, [attempt]);
    if (
      !row ||
      !row.user_id ||
      row.claimed_at ||
      new Date(row.expires_at).getTime() <= Date.now() ||
      !hashes(secret, row.secret_hash) ||
      !hashes(code, row.code_hash)
    ) {
      throw refused();
    }
    const user = await this.users.findById(row.user_id);
    if (!user) throw refused();

    return this.auth.finishGoogleSignIn(user, row.is_new, context, async () => {
      const spent = await this.db.queryOne<{ id: string }>(GOOGLE_SPEND_SQL, [row.id]);
      if (!spent) throw refused();
    });
  }
}
