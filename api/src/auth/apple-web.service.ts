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
import { AppleIdentityService } from './apple-identity.service';
import { AuthService } from './auth.service';
import type { SignInContext } from './sessions.service';
import { UsersRepository } from './users.repository';

/** Where a sign-in started, which is where its code is sent afterwards. */
export type AppleWebSurface = 'web' | 'desktop';

/**
 * Why a sign-in came back without a code, as the page is told in its address.
 * A word, never a sentence: the page has its own wording for each, and an
 * address anybody can type is no place for text the page would show.
 */
export type AppleWebFailure = 'cancelled' | 'expired' | 'no-email' | 'other-apple-id' | 'failed';

/** What Apple posts back, field by field. Anything else it sends is ignored. */
export interface AppleWebAnswer {
  state?: unknown;
  id_token?: unknown;
  user?: unknown;
  error?: unknown;
}

interface AttemptRow {
  id: string;
  surface: AppleWebSurface;
  nonce: string;
  secret_hash: string;
  code_hash: string | null;
  user_id: string | null;
  is_new: boolean;
  expires_at: Date;
  claimed_at: Date | null;
}

interface AppleWebSettings {
  servicesId: string;
  redirectUri: string;
  webReturn: string;
  desktopReturn: string;
}

const APPLE_AUTHORIZE_URL = 'https://appleid.apple.com/auth/authorize';
/** Long enough to type an Apple ID password and a code; short enough to forget. */
export const APPLE_WEB_ATTEMPT_MINUTES = 10;
/** The desktop app's own server, on the one port the API accepts it from. */
const DEFAULT_DESKTOP_RETURN = 'http://127.0.0.1:41730/apple/return';
const DEFAULT_WEB_APP = 'https://web.virgo.ph';

export const APPLE_WEB_INSERT_SQL = `
  insert into apple_web_attempts (id, surface, nonce, secret_hash, expires_at)
  values ($1, $2, $3, $4, now() + make_interval(mins => $5))`;

/** A day after they lapse, so a sign-in that just failed can still be looked up. */
export const APPLE_WEB_TIDY_SQL = `
  delete from apple_web_attempts where expires_at < now() - interval '1 day'`;

export const APPLE_WEB_FIND_SQL = `
  select id, surface, nonce, secret_hash, code_hash, user_id, is_new, expires_at, claimed_at
    from apple_web_attempts
   where id = $1`;

/** Apple's answer, once: a second post for the same sign-in changes nothing. */
export const APPLE_WEB_ANSWER_SQL = `
  update apple_web_attempts
     set code_hash = $2, user_id = $3, is_new = $4
   where id = $1 and code_hash is null and claimed_at is null and expires_at > now()
  returning id`;

export const APPLE_WEB_SPEND_SQL = `
  update apple_web_attempts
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

/**
 * The name in Apple's `user` field, which it sends on the first sign-in only,
 * as JSON: `{"name":{"firstName":"…","lastName":"…"},"email":"…"}`.
 */
export function appleWebName(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || raw.length > 2000) return undefined;
  try {
    const parsed = JSON.parse(raw) as { name?: { firstName?: unknown; lastName?: unknown } };
    const parts = [parsed?.name?.firstName, parsed?.name?.lastName].filter(
      (part): part is string => typeof part === 'string',
    );
    const name = parts.join(' ').replace(/\s+/g, ' ').trim().slice(0, 120);
    return name || undefined;
  } catch {
    return undefined;
  }
}

/** Apple's authorize address, with %20 between scopes as its documentation has it. */
export function appleAuthorizeUrl(params: Record<string, string>): string {
  const query = Object.entries(params)
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    .join('&');
  return `${APPLE_AUTHORIZE_URL}?${query}`;
}

/**
 * Sign in with Apple in a browser: the web app, and the desktop app through
 * the system browser.
 *
 * The phone asks Apple itself and hands over a token. A browser is sent to
 * Apple's page instead, and Apple posts the result here rather than to the
 * page that started it, so a sign-in is written down when it starts and
 * carried across by its row (migration 120):
 *
 *   start     a row, a nonce for Apple, and a secret only the page holds
 *   callback  Apple's token checked against the nonce, the account found or
 *             made, and a one-time code sent back to where it started
 *   claim     the secret and the code together, once, for the session
 *
 * The web page gets its code in the address it comes back to, after a `#` so
 * it never reaches a server's log. The desktop app's arrives in the system
 * browser on the same computer, at the app's own server, which passes it to
 * the app. Neither the code nor the secret is any use without the other, so a
 * sign-in somebody else started and sent as a link gets them nothing.
 *
 * Off until APPLE_WEB_SERVICES_ID and APPLE_WEB_REDIRECT_URI are set, and the
 * page shows no button while it is.
 */
@Injectable()
export class AppleWebService {
  private readonly logger = new Logger(AppleWebService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly config: ConfigService,
    private readonly apple: AppleIdentityService,
    private readonly auth: AuthService,
    private readonly users: UsersRepository,
  ) {}

  private settings(): AppleWebSettings | null {
    const read = (name: string) => (this.config.get<string>(name) ?? '').trim();
    const servicesId = read('APPLE_WEB_SERVICES_ID');
    const redirectUri = read('APPLE_WEB_REDIRECT_URI');
    if (!servicesId || !redirectUri) return null;
    const webApp = (read('WEB_APP_URL') || DEFAULT_WEB_APP).replace(/\/+$/, '');
    return {
      servicesId,
      redirectUri,
      webReturn: `${webApp}/apple-return`,
      desktopReturn: read('APPLE_DESKTOP_RETURN_URL') || DEFAULT_DESKTOP_RETURN,
    };
  }

  /** Whether the web and the desktop app should offer the button. */
  available(): boolean {
    return this.settings() !== null;
  }

  async start(surface: AppleWebSurface): Promise<{ url: string; attempt: string; secret: string }> {
    const settings = this.settings();
    if (!settings) {
      throw new ServiceUnavailableException('Sign in with Apple is not available here yet.');
    }
    const attempt = token(24);
    const nonce = token(24);
    const secret = token(32);
    await this.db.query(APPLE_WEB_TIDY_SQL);
    await this.db.query(APPLE_WEB_INSERT_SQL, [
      attempt,
      surface,
      nonce,
      sha256(secret),
      APPLE_WEB_ATTEMPT_MINUTES,
    ]);
    const url = appleAuthorizeUrl({
      client_id: settings.servicesId,
      redirect_uri: settings.redirectUri,
      response_type: 'code id_token',
      // Apple only posts back when a name or an address is asked for.
      response_mode: 'form_post',
      scope: 'name email',
      state: attempt,
      nonce: sha256(nonce),
    });
    return { url, attempt, secret };
  }

  /** Where the code, or the reason there is none, is sent. */
  private back(
    settings: AppleWebSettings | null,
    surface: AppleWebSurface,
    params: { attempt?: string; code?: string; error?: AppleWebFailure },
  ): string {
    const base =
      surface === 'desktop'
        ? (settings?.desktopReturn ?? DEFAULT_DESKTOP_RETURN)
        : (settings?.webReturn ?? `${DEFAULT_WEB_APP}/apple-return`);
    const query = Object.entries(params)
      .filter(([, value]) => value)
      .map(([key, value]) => `${key}=${encodeURIComponent(value as string)}`)
      .join('&');
    // The web page reads the fragment, which a browser never sends anywhere.
    // The desktop app's server has to read it, so it gets a query; it is on
    // the same computer and keeps no log.
    return `${base}${surface === 'desktop' ? '?' : '#'}${query}`;
  }

  /**
   * Apple's form post, answered with where to send the browser. Never throws:
   * whatever went wrong, the person is sent back to a page that can say so.
   */
  async callback(answer: AppleWebAnswer, context: SignInContext = {}): Promise<string> {
    const settings = this.settings();
    const state = typeof answer.state === 'string' ? answer.state.slice(0, 100) : '';
    const row = state ? await this.db.queryOne<AttemptRow>(APPLE_WEB_FIND_SQL, [state]) : null;
    // Nothing says where it began: the web is the likelier.
    if (!row) return this.back(settings, 'web', { error: 'expired' });

    const fail = (error: AppleWebFailure) => this.back(settings, row.surface, { attempt: row.id, error });
    if (!settings) return fail('failed');
    if (row.code_hash || row.claimed_at || new Date(row.expires_at).getTime() <= Date.now()) {
      return fail('expired');
    }
    if (answer.error !== undefined) {
      return fail(answer.error === 'user_cancelled_authorize' ? 'cancelled' : 'failed');
    }
    if (typeof answer.id_token !== 'string' || answer.id_token.length > 6000) {
      return fail('failed');
    }

    let account: Awaited<ReturnType<AuthService['appleAccount']>>;
    try {
      const identity = await this.apple.verify(answer.id_token, row.nonce, settings.servicesId);
      account = await this.auth.appleAccount(identity, appleWebName(answer.user), context);
    } catch (error) {
      if (error instanceof ConflictException) return fail('other-apple-id');
      if (error instanceof BadRequestException) return fail('no-email');
      if (!(error instanceof UnauthorizedException)) {
        this.logger.error(`Apple web sign-in failed: ${(error as Error).message}`);
      }
      return fail('failed');
    }

    const code = token(32);
    const answered = await this.db.queryOne<{ id: string }>(APPLE_WEB_ANSWER_SQL, [
      row.id,
      sha256(code),
      account.user.id,
      account.isNew,
    ]);
    if (!answered) return fail('expired');
    return this.back(settings, row.surface, { attempt: row.id, code });
  }

  /**
   * The session for a sign-in Apple has answered, to the page holding its
   * secret and its code. Refused for a pause until `unpause` is asked, and
   * the row stays open for that second try; spent the moment it goes through.
   */
  async claim(
    attempt: string,
    secret: string,
    code: string,
    context: SignInContext & { unpause?: boolean } = {},
  ) {
    const refused = () =>
      new UnauthorizedException('That sign-in has expired. Continue with Apple again.');
    const row = await this.db.queryOne<AttemptRow>(APPLE_WEB_FIND_SQL, [attempt]);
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

    return this.auth.finishAppleSignIn(user, row.is_new, context, async () => {
      const spent = await this.db.queryOne<{ id: string }>(APPLE_WEB_SPEND_SQL, [row.id]);
      if (!spent) throw refused();
    });
  }
}
