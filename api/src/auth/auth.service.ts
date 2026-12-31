import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService, type JwtSignOptions } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import {
  PublicUser,
  toPublicUser,
  type ProfileFields,
  UsersRepository,
  UserRow,
  type SignupDetails,
} from './users.repository';
import { StorageService } from '../storage/storage.service';
import { addressLocation, addressPlace } from '../discover/places';
import { PromosService } from '../promos/promos.service';
import { accountRefusal } from './account-state';
import { sessionClient, type SessionClient } from './device-label';
import { splitRoles } from './roles';
import { AppleIdentityService, type AppleIdentity } from './apple-identity.service';
import type { GoogleIdentity } from './google-identity.service';
import { SessionsService, type SignInContext } from './sessions.service';
import { TwoFactorService } from './two-factor.service';

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  expiresIn: string;
}

export interface AuthResult extends AuthTokens {
  user: PublicUser;
}

export interface TwoFactorLoginRequired {
  twoFactorRequired: true;
  challengeToken: string;
  expiresIn: '10m';
  email: string;
}

/**
 * What registering returns: an account, and no way into it yet.
 *
 * Separate from AuthResult precisely because it carries no tokens — the type
 * is what stops a caller quietly going back to signing people in on signup.
 */
export interface RegisterResult {
  user: PublicUser;
  verificationRequired: true;
}

/**
 * A Google sign-in whose address belongs to a Virgo account, where Google is
 * not the address's own provider (see GoogleIdentity.emailAuthoritative), so
 * its word is not enough to open that account.
 */
export class GoogleEmailInUseException extends ConflictException {
  constructor() {
    super(
      'That email already has a Virgo account. Sign in with your email and password instead.',
    );
  }
}

/**
 * How long after a refresh token is spent that presenting it again is taken
 * for an honest race (two tabs, a retried request) rather than a copy.
 */
const REFRESH_REUSE_GRACE_SECONDS = 60;

/** The address domains Apple itself is the mail provider for. */
const APPLE_MAIL = /@(privaterelay\.appleid\.com|icloud\.com|me\.com|mac\.com)$/;

/**
 * Wrong passwords, counted per account as well as per address.
 *
 * The route's limit is per IP, so a guesser spreading over many addresses
 * had no ceiling on one account. Two windows of 15 minutes: 10 wrong
 * passwords for an account from one address, and 30 for it from anywhere.
 * The second is high enough that the owner, trying from their own phone
 * while someone else guesses, is rarely the one stopped, and lifts on its
 * own. A right password clears that address's count; the account-wide one
 * runs out, so a guesser cannot reset it by signing in to their own account.
 *
 * In memory: one API process, and a restart only forgets a quarter hour.
 */
export class PasswordGuessLimit {
  static readonly WINDOW_MS = 15 * 60_000;
  static readonly PER_ADDRESS = 10;
  static readonly PER_ACCOUNT = 30;
  private readonly failures = new Map<string, number[]>();

  constructor(private readonly now: () => number = Date.now) {}

  assertAllowed(email: string, ip: string | undefined): void {
    if (
      this.count(`a:${email}`) >= PasswordGuessLimit.PER_ACCOUNT ||
      (ip && this.count(`i:${email}|${ip}`) >= PasswordGuessLimit.PER_ADDRESS)
    ) {
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          message: 'Too many sign-in attempts. Try again in a few minutes, or reset your password.',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  recordFailure(email: string, ip: string | undefined): void {
    this.prune();
    this.push(`a:${email}`);
    if (ip) this.push(`i:${email}|${ip}`);
  }

  clear(email: string, ip: string | undefined): void {
    if (ip) this.failures.delete(`i:${email}|${ip}`);
  }

  private count(key: string): number {
    const since = this.now() - PasswordGuessLimit.WINDOW_MS;
    return (this.failures.get(key) ?? []).filter((t) => t > since).length;
  }

  private push(key: string): void {
    const since = this.now() - PasswordGuessLimit.WINDOW_MS;
    const recent = (this.failures.get(key) ?? []).filter((t) => t > since);
    recent.push(this.now());
    this.failures.set(key, recent);
  }

  /** Forgets windows that have run out, once the map is worth sweeping. */
  private prune(): void {
    if (this.failures.size < 10_000) return;
    const since = this.now() - PasswordGuessLimit.WINDOW_MS;
    for (const [key, times] of this.failures) {
      if (!times.some((t) => t > since)) this.failures.delete(key);
    }
  }
}

export interface JwtPayload {
  sub: string;
  email: string;
  /**
   * The session: the refresh-token family this token was issued with, which
   * the console lists as one device. Lets a request say which device made it
   * — a workspace delete records it. Absent from tokens issued before it was.
   */
  sid?: string;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly users: UsersRepository,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly storage: StorageService,
    private readonly promos: PromosService,
    private readonly twoFactor: TwoFactorService,
    private readonly sessions: SessionsService,
    private readonly apple: AppleIdentityService,
  ) {}

  private normalizeEmail(email: string): string {
    return email.trim().toLowerCase();
  }

  /**
   * Refresh tokens are high-entropy random strings, so a fast hash is correct
   * here — bcrypt exists to slow down guessing of low-entropy human passwords
   * and would only add latency. Hashing at rest means a database dump does not
   * hand over usable sessions.
   */
  private hashRefreshToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  /**
   * jsonwebtoken types expiresIn as a `${number}${unit}` template literal, which
   * a plain env string does not satisfy. parseTtlToMs rejects anything that is
   * not exactly that shape, so validating first makes this cast checked rather
   * than hopeful — a malformed JWT_ACCESS_TTL throws instead of silently
   * producing a token with no expiry.
   */
  private resolveTtl(ttl: string): NonNullable<JwtSignOptions['expiresIn']> {
    this.parseTtlToMs(ttl);
    return ttl as NonNullable<JwtSignOptions['expiresIn']>;
  }

  private parseTtlToMs(ttl: string): number {
    const match = /^(\d+)([smhd])$/.exec(ttl);
    if (!match) throw new Error(`Invalid TTL format: ${ttl}`);
    const value = Number(match[1]);
    const unit = match[2];
    const multipliers: Record<string, number> = {
      s: 1000,
      m: 60_000,
      h: 3_600_000,
      d: 86_400_000,
    };
    return value * multipliers[unit];
  }

  /**
   * The one place a session is made, and so the one gate every session passes.
   *
   * Login, the second factor, refresh and finishing 2FA setup all end here, and
   * so will anything added later: an unverified, suspended or paused account
   * gets a refusal instead of tokens, whichever path it came in by. Setup used
   * to be the gap — it issued a fresh pair without asking.
   */
  private async issueTokens(
    user: UserRow,
    device: { familyId?: string; userAgent?: string; client?: SessionClient | null } = {},
  ): Promise<AuthTokens> {
    this.assertVerified(user);
    this.assertNotDisabled(user);

    const accessTtl = this.config.get<string>('JWT_ACCESS_TTL', '15m');
    const refreshTtl = this.config.get<string>('JWT_REFRESH_TTL', '30d');

    // A new device's family is made here rather than by the column default,
    // so the access token can carry it too.
    const familyId = device.familyId ?? randomUUID();

    const payload: JwtPayload = { sub: user.id, email: user.email, sid: familyId };
    const accessToken = await this.jwt.signAsync(payload, {
      secret: this.config.getOrThrow<string>('JWT_ACCESS_SECRET'),
      expiresIn: this.resolveTtl(accessTtl),
    });

    // Opaque random string rather than a JWT: it must be revocable, and a
    // stateless JWT cannot be invalidated before it expires.
    const refreshToken = randomBytes(48).toString('base64url');
    const expiresAt = new Date(Date.now() + this.parseTtlToMs(refreshTtl));
    await this.users.storeRefreshToken(
      user.id,
      this.hashRefreshToken(refreshToken),
      expiresAt,
      { ...device, familyId },
    );

    return { accessToken, refreshToken, expiresIn: accessTtl };
  }

  /**
   * Refuses a session to an account that has not confirmed its address.
   *
   * Applied to login *and* refresh. Blocking refresh is what makes this a
   * force-logout rather than a door policy: an existing session dies at the
   * end of its access token — fifteen minutes by default — instead of living
   * on until the user happens to sign out.
   *
   * The code lets clients show "check your inbox, resend?" instead of a
   * generic permission error.
   */
  private assertVerified(user: UserRow): void {
    if (this.config.get<string>('REQUIRE_EMAIL_VERIFICATION') === 'false') return;
    if (user.email_verified_at) return;

    throw new ForbiddenException({
      message:
        'Confirm your email address before signing in. Check your inbox for the link.',
      error: 'EmailNotVerified',
      code: 'EMAIL_NOT_VERIFIED',
      // Echoed so the client can offer to resend without asking for it again.
      email: user.email,
      statusCode: 403,
    });
  }

  /**
   * Refuses a session while the account is suspended or paused.
   *
   * Applied to every session (issueTokens), for the same reason as
   * assertVerified: a session already open would otherwise outlive the
   * suspension or pause by however long its refresh token has left. The rule
   * itself, and its wording, is accountRefusal's.
   */
  private assertNotDisabled(user: UserRow): void {
    const refusal = accountRefusal(user);
    if (refusal) throw refusal;
  }

  async register(
    email: string,
    password: string,
    displayName?: string,
    roles: string[] = [],
    details: SignupDetails = {},
    referralCode?: string,
  ): Promise<RegisterResult> {
    const normalized = this.normalizeEmail(email);

    const existing = await this.users.findByEmail(normalized);
    if (existing) {
      // Registration inherently reveals whether an email is taken — there is no
      // way to both reject duplicates and hide them. Login, where it matters
      // more, does not leak this.
      throw new ConflictException('An account with that email already exists');
    }

    /*
     * A referral code that matches nobody is recorded as no referral, not as a
     * rejected signup.
     *
     * Someone mistyping a friend's code should still end up with an account —
     * refusing the registration punishes the wrong person for a typo, and the
     * reward is the friend's to lose, not theirs. Nothing is paid here either
     * way: this only records who to pay once the address is confirmed.
     */
    const referredByUserId = referralCode
      ? ((await this.promos.userForCode(referralCode)) ?? undefined)
      : undefined;
    if (referralCode && !referredByUserId) {
      this.logger.log('Signup used a referral code that matches no account');
    }

    // From the list, in their own words, both, or (since Round 6) none yet:
    // roles are asked once somebody is in, by Finish setting up.
    const chosen = splitRoles(roles, details.customRoles);

    const rounds = Number(this.config.get('BCRYPT_ROUNDS', '12'));
    const passwordHash = await bcrypt.hash(password, rounds);
    // Normalized rather than trusted: the DTO rejects unknown values, this
    // de-duplicates and fixes the order so two people with the same roles
    // always render identically.
    /*
     * The city on the address places them in Nearby and becomes the location
     * their profile shows — never the street. Worked out here rather than in
     * the insert because it is a decision about the address, not storage.
     */
    const user = await this.users.create(
      normalized,
      passwordHash,
      displayName,
      chosen.roles,
      {
        ...details,
        customRoles: chosen.customRoles,
        referredByUserId,
        addressPlace: addressPlace(details.addressCity, details.addressProvince),
        location: addressLocation(details.addressCity, details.addressProvince),
      },
    );
    // An older app still sends a role and a city with the sign-up.
    await this.users.markSetUp(user.id);

    /*
     * No tokens. Registering is not signing in.
     *
     * This used to return a full session, so a new account was signed in
     * before anybody had opened the email — which made the verification link
     * decorative. `login` has always refused an unverified account, so the
     * only route in without proving the address was to register, and the only
     * thing that ended that session was its own expiry.
     *
     * It matters more than it reads: anything that rewards an account — a
     * referral bonus, a promo grant, free quota — is farmable at the price of
     * typing an address you do not own. Owning the mailbox is the one step
     * that costs an attacker something per account.
     */
    return { user: toPublicUser(user), verificationRequired: true as const };
  }

  /**
   * A real hash at the configured cost, computed once on first use. Comparing
   * against this when no user exists keeps login timing constant; a malformed
   * placeholder would be rejected by bcrypt immediately and reintroduce the
   * timing difference it is meant to hide.
   */
  private dummyHash: string | null = null;

  private getDummyHash(): string {
    if (!this.dummyHash) {
      const rounds = Number(this.config.get('BCRYPT_ROUNDS', '12'));
      this.dummyHash = bcrypt.hashSync(randomBytes(16).toString('hex'), rounds);
    }
    return this.dummyHash;
  }

  /**
   * "Wrong address? Change it", on the screen that waits for the link.
   *
   * Signing up again under the right address made a second account and left
   * the first behind. This moves the one account instead, checked with its
   * password exactly as signing in checks it (and counted against the same
   * guesses), and only while nobody has confirmed it. The caller sends the
   * new link; issuing it retires the one that went to the wrong address.
   */
  async changeUnconfirmedEmail(
    email: string,
    password: string,
    newEmail: string,
    options: SignInContext = {},
  ): Promise<{ id: string; email: string }> {
    const normalized = this.normalizeEmail(email);
    const next = this.normalizeEmail(newEmail);
    this.passwordGuesses.assertAllowed(normalized, options.ip);
    const user = await this.users.findByEmail(normalized);
    const hash = user?.password_hash ?? this.getDummyHash();
    const valid = await bcrypt.compare(password, hash);
    if (!user || !valid) {
      this.passwordGuesses.recordFailure(normalized, options.ip);
      throw new UnauthorizedException('Invalid email or password');
    }
    this.passwordGuesses.clear(normalized, options.ip);
    if (user.email_verified_at) {
      throw new ConflictException('That address is already confirmed. Sign in with it instead.');
    }
    if (next === normalized) return { id: user.id, email: normalized };
    if (await this.users.findByEmail(next)) {
      throw new ConflictException('An account with that email already exists');
    }
    let moved: UserRow | null;
    try {
      moved = await this.users.setUnconfirmedEmail(user.id, next);
    } catch (error) {
      // Taken between the check above and the write.
      if ((error as { code?: string }).code === '23505') {
        throw new ConflictException('An account with that email already exists');
      }
      throw error;
    }
    if (!moved) {
      throw new ConflictException('That address is already confirmed. Sign in with it instead.');
    }
    this.logger.log(`An unconfirmed account moved to another address (${user.id})`);
    return { id: moved.id, email: moved.email };
  }

  async login(
    email: string,
    password: string,
    options: { unpause?: boolean } & SignInContext = {},
  ): Promise<AuthResult | TwoFactorLoginRequired> {
    const normalized = this.normalizeEmail(email);
    // Before anything is looked up, and the same for an address with no
    // account: the refusal says nothing about whether one exists.
    this.passwordGuesses.assertAllowed(normalized, options.ip);
    let user = await this.users.findByEmail(normalized);

    // Compare against a dummy hash when the user is absent so that a missing
    // account and a wrong password take the same time. Returning early here
    // would make user enumeration possible by measuring response latency.
    const hash = user?.password_hash ?? this.getDummyHash();
    const valid = await bcrypt.compare(password, hash);

    if (!user || !valid) {
      this.passwordGuesses.recordFailure(normalized, options.ip);
      this.auditLogin('bad-password', normalized, options);
      throw new UnauthorizedException('Invalid email or password');
    }
    this.passwordGuesses.clear(normalized, options.ip);

    // After the password check, never before: answering "verify your email"
    // or "this account is paused" to a wrong password would confirm the
    // account exists. And before the second-factor branch, which issueTokens
    // would otherwise only reach after a suspended account had been emailed a
    // login code.
    this.assertVerified(user);

    /*
     * Coming back early, by choice.
     *
     * A pause ended every session and refused sign-in until its date, and
     * lifting it early needed a session — so pausing for 90 days meant 90
     * days locked out of your own account, with no undo. With the password in
     * hand and the choice made, the pause is lifted here. Only a pause: a
     * suspension is the console's, and is refused below as before.
     *
     * With two-step sign-in on, not until the code: see liftPauseOrDefer.
     */
    const { user: lifted, deferred } = await this.liftPauseOrDefer(user, options.unpause);
    user = lifted;
    if (!deferred) this.assertNotDisabled(user);

    if (user.two_factor_enabled_at) {
      // Password was right: a code is about to be emailed. Record who asked.
      this.auditLogin('password-ok-code-sent', normalized, options);
      this.limitLoginCodes(user.id);
      const challenge = await this.twoFactor.createLoginChallenge(user);
      if (deferred) this.rememberUnpause(challenge.challengeToken);
      return { twoFactorRequired: true, ...challenge };
    }

    return { user: toPublicUser(user), ...(await this.signIn(user, options)) };
  }

  /**
   * Signs in with Apple: the account that Apple ID has opened before, the
   * account whose address Apple vouches for, or a new one.
   *
   * In that order, and the second only for an address Apple says is proven.
   * Tying an Apple ID to an existing account on an unproven address would let
   * anybody who can get Apple to show an address take the account that owns
   * it.
   *
   * An account with two-step sign-in on still gets its code. Apple proving
   * who holds the Apple ID is the first step, not both.
   *
   * `isNew` tells the app to ask what a sign-up would have asked: what they
   * do, and where they work. A new account has neither.
   */
  async signInWithApple(
    identityToken: string,
    nonce: string,
    displayName: string | undefined,
    context: SignInContext & { unpause?: boolean } = {},
  ): Promise<(AuthResult & { isNew: boolean }) | TwoFactorLoginRequired> {
    const identity = await this.apple.verify(identityToken, nonce);
    const { user, isNew } = await this.appleAccount(identity, displayName, context);
    return this.finishAppleSignIn(user, isNew, context);
  }

  /**
   * The account an Apple ID opens, made if there is none: the first half of
   * signing in with Apple, shared by the phone and the web.
   *
   * The web does this when Apple posts its answer, and the second half,
   * finishAppleSignIn, only when the page that started it claims the session.
   */
  async appleAccount(
    identity: AppleIdentity,
    displayName: string | undefined,
    context: SignInContext = {},
  ): Promise<{ user: UserRow; isNew: boolean }> {
    let user = await this.users.findByAppleSub(identity.sub);
    let isNew = false;

    if (!user && identity.email && identity.emailVerified) {
      const byEmail = await this.users.findByEmail(identity.email);
      if (byEmail) {
        // Apple's word on an address is only as good as Apple's hold on it.
        // For its own mail (iCloud, the private relay) Apple is the provider;
        // for a Gmail or a company address it checked the address once, when
        // the Apple ID was made, and a lapsed domain or a recycled mailbox
        // since then would open somebody else's account. Same rule as Google.
        if (!APPLE_MAIL.test(identity.email.toLowerCase())) {
          this.auditLogin('apple-email-in-use', identity.email, context);
          throw new ConflictException(
            'That email already has a Virgo account. Sign in with your email and password instead.',
          );
        }
        // An account whose address was never proven could have been made by
        // anybody who typed it, password and all. Apple has now proven who
        // holds the address, so that password is not theirs to keep using.
        const passwordHash = byEmail.email_verified_at ? null : await this.unknownPasswordHash();
        // Null when that account already has another Apple ID on it.
        user = await this.users.linkApple(byEmail.id, identity.sub, passwordHash);
        if (!user) {
          this.auditLogin('apple-other-id', identity.email, context);
          throw new ConflictException(
            'That email already belongs to an account that signs in with a different Apple ID.',
          );
        }
      }
    }

    if (!user) {
      if (!identity.email || !identity.emailVerified) {
        throw new BadRequestException(
          'Apple did not share an email address, so an account could not be made. Sign up with email, or allow the email in your Apple ID settings and try again.',
        );
      }
      // Nobody knows this password, including them: the account is opened by
      // Apple. "Forgot password" sets a real one if they ever want it.
      const passwordHash = await this.unknownPasswordHash();
      const name = displayName?.replace(/\s+/g, ' ').trim().slice(0, 120) || undefined;
      try {
        user = await this.users.create(identity.email, passwordHash, name, [], {
          appleSub: identity.sub,
          emailVerified: true,
        });
      } catch (error) {
        // Two sign-ins for the same new person at once: the second finds the
        // first's row.
        user = await this.users.findByAppleSub(identity.sub);
        if (!user) throw error;
      }
      isNew = true;
    }

    return { user, isNew };
  }

  /**
   * The second half of signing in with Apple, once the account is known: a
   * pause or a suspension refuses it, two-step sign-in sends its code, and
   * otherwise a session is issued.
   *
   * `unpause` lifts a pause of the person's own, as signing in with a
   * password can; Apple has just proved who they are. `spend` runs after
   * every refusal and before anything is issued, so a web sign-in refused for
   * a pause can be tried again with `unpause`, and one that went through
   * cannot be claimed a second time.
   */
  async finishAppleSignIn(
    user: UserRow,
    isNew: boolean,
    context: SignInContext & { unpause?: boolean } = {},
    spend?: () => Promise<void>,
  ): Promise<(AuthResult & { isNew: boolean }) | TwoFactorLoginRequired> {
    return this.finishVouchedSignIn('apple', user, isNew, context, spend);
  }

  /**
   * The account a Google account opens, made if there is none: the first
   * half of signing in with Google, done when Google's answer comes back.
   *
   * The account that Google account has opened before; then the account
   * with its address, but only where Google is that address's own provider
   * (Gmail, or a Workspace domain). Google lets anybody make a Google account
   * on any address and checks it only once, so for any other address its
   * word says nothing about who holds the address today, and the Virgo
   * account on it is left to its password. Otherwise a new account, for an
   * address Google has checked.
   */
  async googleAccount(
    identity: GoogleIdentity,
    context: SignInContext = {},
  ): Promise<{ user: UserRow; isNew: boolean }> {
    let user = await this.users.findByGoogleSub(identity.sub);
    let isNew = false;

    if (!user && identity.email && identity.emailVerified) {
      const byEmail = await this.users.findByEmail(identity.email);
      if (byEmail) {
        if (!identity.emailAuthoritative) {
          this.auditLogin('google-email-in-use', identity.email, context);
          throw new GoogleEmailInUseException();
        }
        // An account whose address was never proven could have been made by
        // anybody who typed it, password and all. Google has now proven who
        // holds the address, so that password is not theirs to keep using.
        const passwordHash = byEmail.email_verified_at ? null : await this.unknownPasswordHash();
        // Null when that account already has another Google account on it.
        user = await this.users.linkGoogle(byEmail.id, identity.sub, passwordHash);
        if (!user) {
          this.auditLogin('google-other-account', identity.email, context);
          throw new ConflictException(
            'That email already belongs to an account that signs in with a different Google account.',
          );
        }
      }
    }

    if (!user) {
      if (!identity.email || !identity.emailVerified) {
        throw new BadRequestException(
          'Google did not share a confirmed email address, so an account could not be made. Sign up with email instead.',
        );
      }
      // Nobody knows this password, including them: the account is opened by
      // Google. "Forgot password" sets a real one if they ever want it.
      const passwordHash = await this.unknownPasswordHash();
      try {
        user = await this.users.create(identity.email, passwordHash, identity.name ?? undefined, [], {
          googleSub: identity.sub,
          emailVerified: true,
        });
      } catch (error) {
        // Two sign-ins for the same new person at once: the second finds the
        // first's row.
        user = await this.users.findByGoogleSub(identity.sub);
        if (!user) throw error;
      }
      isNew = true;
    }

    return { user, isNew };
  }

  /** The second half of signing in with Google; see finishVouchedSignIn. */
  async finishGoogleSignIn(
    user: UserRow,
    isNew: boolean,
    context: SignInContext & { unpause?: boolean } = {},
    spend?: () => Promise<void>,
  ): Promise<(AuthResult & { isNew: boolean }) | TwoFactorLoginRequired> {
    return this.finishVouchedSignIn('google', user, isNew, context, spend);
  }

  /**
   * Signing in once Apple or Google has vouched for the person, as a password
   * would have: a pause or a suspension refuses it, two-step sign-in sends
   * its code, and otherwise a session is issued.
   */
  private async finishVouchedSignIn(
    provider: 'apple' | 'google',
    user: UserRow,
    isNew: boolean,
    context: SignInContext & { unpause?: boolean },
    spend?: () => Promise<void>,
  ): Promise<(AuthResult & { isNew: boolean }) | TwoFactorLoginRequired> {
    const { user: lifted, deferred } = await this.liftPauseOrDefer(user, context.unpause);
    user = lifted;
    if (!deferred) this.assertNotDisabled(user);
    await spend?.();

    if (user.two_factor_enabled_at) {
      this.auditLogin(`${provider}-ok-code-sent`, user.email, context);
      this.limitLoginCodes(user.id);
      const challenge = await this.twoFactor.createLoginChallenge(user);
      if (deferred) this.rememberUnpause(challenge.challengeToken);
      return { twoFactorRequired: true, ...challenge };
    }

    return { user: toPublicUser(user), ...(await this.signIn(user, context)), isNew };
  }

  /**
   * Lifts a pause the person asked to end, or, with two-step sign-in on,
   * puts it off until the code: lifting it on the first step alone let
   * anyone with the password undo a pause the owner had chosen, code or no
   * code. `deferred` means the pause still stands and the code finishes it.
   */
  private async liftPauseOrDefer(
    user: UserRow,
    unpause: boolean | undefined,
  ): Promise<{ user: UserRow; deferred: boolean }> {
    const paused =
      !!unpause &&
      !user.suspended_at &&
      !!user.disabled_until &&
      new Date(user.disabled_until).getTime() > Date.now();
    if (!paused) return { user, deferred: false };
    if (user.two_factor_enabled_at) return { user, deferred: true };
    return { user: (await this.users.enable(user.id)) ?? user, deferred: false };
  }

  /**
   * Login challenges whose code, when it checks out, also ends a pause. In
   * memory, keyed by the challenge's hash, for as long as a code lives: lost
   * on a restart, which costs the person one more try, never a pause lifted
   * without its code.
   */
  private readonly unpauseOnCode = new Map<string, number>();

  private rememberUnpause(challengeToken: string): void {
    const now = Date.now();
    for (const [key, until] of this.unpauseOnCode) {
      if (until <= now) this.unpauseOnCode.delete(key);
    }
    this.unpauseOnCode.set(this.hashChallenge(challengeToken), now + 10 * 60_000);
  }

  private takeUnpause(challengeToken: string): boolean {
    const key = this.hashChallenge(challengeToken);
    const until = this.unpauseOnCode.get(key);
    this.unpauseOnCode.delete(key);
    return until !== undefined && until > Date.now();
  }

  private hashChallenge(challengeToken: string): string {
    return createHash('sha256').update(challengeToken).digest('hex');
  }

  /** A bcrypt hash of a password nobody is ever told. */
  private async unknownPasswordHash(): Promise<string> {
    const rounds = Number(this.config.get('BCRYPT_ROUNDS', '12'));
    return bcrypt.hash(randomBytes(32).toString('hex'), rounds);
  }

  private readonly passwordGuesses = new PasswordGuessLimit();

  private readonly loginCodeAsks = new Map<string, number[]>();

  /** At most 3 login-code emails per account per 10 minutes, whatever the IP. */
  private limitLoginCodes(userId: string): void {
    const now = Date.now();
    const recent = (this.loginCodeAsks.get(userId) ?? []).filter((t) => now - t < 600_000);
    if (recent.length >= 3) {
      this.loginCodeAsks.set(userId, recent);
      throw new HttpException(
        { statusCode: HttpStatus.TOO_MANY_REQUESTS, message: 'Too many sign-in attempts. Try again in a few minutes.' },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    recent.push(now);
    this.loginCodeAsks.set(userId, recent);
  }

  /** One audit line per sign-in step, with the origin of the request. */
  private auditLogin(outcome: string, email: string, ctx: SignInContext): void {
    const clean = (v?: string) => (v ?? '-').replace(/[^\x20-\x7e]/g, '?').slice(0, 120);
    this.logger.warn(
      `login-audit outcome=${outcome} email=${clean(email)} ip=${clean(ctx.ip)} ` +
        `country=${clean(ctx.country)} ua="${clean(ctx.userAgent)}"`,
    );
  }

  async completeTwoFactorLogin(
    challengeToken: string,
    code: string,
    context: SignInContext = {},
  ): Promise<AuthResult> {
    // Refused by issueTokens if the account was suspended or paused while
    // the code was on its way.
    let user: UserRow;
    try {
      user = await this.twoFactor.completeLoginChallenge(challengeToken, code);
    } catch (err) {
      this.auditLogin('code-rejected', '-', context);
      throw err;
    }
    // The pause the first step was asked to end, now that the code says it
    // was the owner asking (liftPauseOrDefer).
    if (this.takeUnpause(challengeToken)) {
      user = (await this.users.enable(user.id)) ?? user;
    }
    this.auditLogin('signed-in', user.email, context);
    return { user: toPublicUser(user), ...(await this.signIn(user, context)) };
  }

  /**
   * A new device's session, from a sign-in: the password, or the password
   * and its second factor.
   *
   * The owner is emailed about it, and not waited on. Only here: a refresh is
   * the same device again, and the pair a password change or finishing 2FA
   * setup issues is for the device that just did it.
   */
  private async signIn(user: UserRow, context: SignInContext): Promise<AuthTokens> {
    const familyId = randomUUID();
    const tokens = await this.issueTokens(user, {
      familyId,
      userAgent: context.userAgent,
      client: sessionClient(context.userAgent, context.origin),
    });
    void this.sessions.alertNewSignIn(user, familyId, context);
    return tokens;
  }

  async twoFactorStatus(userId: string) {
    const user = await this.users.findById(userId);
    if (!user) throw new UnauthorizedException();
    return this.twoFactor.status(user);
  }

  beginTwoFactorSetup(userId: string, password: string) {
    return this.twoFactor.beginSetup(userId, password);
  }

  async confirmTwoFactorSetup(
    userId: string,
    challengeToken: string,
    code: string,
  ) {
    const { user, recoveryCodes } = await this.twoFactor.confirmSetup(
      userId,
      challengeToken,
      code,
    );
    return {
      user: toPublicUser(user),
      ...(await this.issueTokens(user)),
      recoveryCodes,
    };
  }

  resendTwoFactorCode(challengeToken: string) {
    return this.twoFactor.resend(challengeToken);
  }

  beginTwoFactorSecurityAction(
    userId: string,
    password: string,
    action: 'disable' | 'recovery' | 'delete' | 'pay_details',
  ) {
    return this.twoFactor.beginSecurityAction(userId, password, action);
  }

  async disableTwoFactor(
    userId: string,
    challengeToken: string,
    code: string,
  ) {
    const user = await this.twoFactor.disable(userId, challengeToken, code);
    if (!user) throw new UnauthorizedException();
    return { disabled: true as const, user: toPublicUser(user) };
  }

  regenerateTwoFactorRecoveryCodes(
    userId: string,
    challengeToken: string,
    code: string,
  ) {
    return this.twoFactor.regenerateRecoveryCodes(
      userId,
      challengeToken,
      code,
    );
  }

  /**
   * Rotating refresh: the presented token is revoked and a new pair issued, so
   * a stolen token is usable at most once and the theft surfaces when the
   * legitimate client's next refresh fails.
   */
  async refresh(
    refreshToken: string,
    userAgent?: string,
    origin?: string,
  ): Promise<AuthResult> {
    const tokenHash = this.hashRefreshToken(refreshToken);
    // Claimed and revoked in one statement, so two requests racing the same
    // token cannot both rotate it, and a refused refresh still consumes it.
    // issueTokens is what refuses one.
    const stored = await this.users.claimRefreshToken(tokenHash);
    if (!stored) {
      await this.detectRefreshReuse(tokenHash);
      throw new UnauthorizedException('Invalid refresh token');
    }

    const user = await this.users.findById(stored.user_id);
    if (!user) throw new UnauthorizedException('Invalid refresh token');

    // The same device: its family carries over. A token from before devices
    // were tracked starts a family of its own here.
    return {
      user: toPublicUser(user),
      ...(await this.issueTokens(user, {
        familyId: stored.family_id ?? undefined,
        userAgent: userAgent ?? stored.user_agent ?? undefined,
        // Carried over like the family. A session from before clients were
        // recorded gets one on its first refresh, which is within 15 minutes
        // for anything in use.
        client: stored.client ?? sessionClient(userAgent ?? stored.user_agent, origin),
      })),
    };
  }

  /**
   * A refresh token spent once already and presented again means two holders:
   * the owner and whoever copied it. Which one is which cannot be told, so the
   * whole device is signed out and the owner signs in again; the copy is dead.
   *
   * Not within the first minute: two tabs refreshing at once, or a retry after
   * a dropped response, present the same token honestly.
   */
  private async detectRefreshReuse(tokenHash: string): Promise<void> {
    const spent = await this.users.findSpentRefreshToken(tokenHash);
    if (!spent || spent.spent_seconds_ago < REFRESH_REUSE_GRACE_SECONDS) return;
    const ended = await this.users.revokeRefreshFamily(spent.user_id, spent.family_id ?? spent.id);
    if (ended > 0) {
      this.logger.warn(
        `Refresh token reused ${Math.round(spent.spent_seconds_ago)}s after it was spent; ended its device for user ${spent.user_id}`,
      );
    }
  }

  /**
   * A fresh pair for the device that just changed the account's password,
   * after every session — its own included — was revoked. Through issueTokens,
   * so it is refused on the same terms as any other way in.
   */
  async sessionAfterPasswordChange(user: UserRow): Promise<AuthResult> {
    return { user: toPublicUser(user), ...(await this.issueTokens(user)) };
  }

  async logout(refreshToken: string): Promise<void> {
    // Revoking an already-revoked or unknown token is a no-op, so logout is
    // idempotent and never reveals whether the token was real.
    await this.users.revokeRefreshToken(this.hashRefreshToken(refreshToken));
  }

  /** Idempotent, and says nothing about whether either token was real. */
  async forgetDevice(refreshToken: string, pushToken: string): Promise<void> {
    await this.users.forgetPushToken(this.hashRefreshToken(refreshToken), pushToken);
  }

  async me(userId: string): Promise<PublicUser> {
    const user = await this.users.findById(userId);
    if (!user) throw new UnauthorizedException();
    return toPublicUser(user);
  }

  /**
   * Updates the caller's own profile. The id comes from the JWT, never the
   * body, so there is no way to edit another user's record.
   */
  async updateProfile(
    userId: string,
    input: {
      displayName?: string | null;
      avatarUrl?: string | null;
      title?: string | null;
      phone?: string | null;
      website?: string | null;
      location?: string | null;
      bio?: string | null;
      discoverable?: boolean;
      roles?: string[];
      customRoles?: string[];
      // Not nullable, like roles: signup requires these, so accepting null
      // here would make the edit screen a way around that. Omit to leave the
      // address as it is. The street, line two and postal code are accepted
      // from older apps and not kept: Virgo no longer stores a street.
      addressLine1?: string | null;
      addressCity?: string;
      addressProvince?: string;
      addressCountry?: string;
      addressLine2?: string | null;
      addressPostal?: string | null;
      studioName?: string | null;
      socialHandle?: string | null;
      availableForBookings?: boolean;
      showStudio?: boolean;
    },
  ): Promise<PublicUser> {
    // Read the old avatar before the write, so the object it points at can be
    // removed afterwards. Every replaced picture used to stay in the bucket
    // forever: paid for, unreachable, and impossible to tell apart from a real
    // one — a third of the objects in there had no database row at all.
    //
    // The old address too, when part of one is sent: a city saved alone is
    // placed with the province already on the account.
    const addressSent =
      input.addressCity !== undefined || input.addressProvince !== undefined;
    const before =
      input.avatarUrl !== undefined || addressSent
        ? await this.users.findById(userId)
        : null;
    const previousAvatar =
      input.avatarUrl !== undefined ? (before?.avatar_url ?? null) : null;

    // Roles are saved as a pair. Either half may be sent alone; what must not
    // happen is the two together coming to nothing, which the edit screen
    // could otherwise use to undo what sign-up requires.
    let roleFields: { roles?: string[]; custom_roles?: string[] } = {};
    if (input.roles !== undefined || input.customRoles !== undefined) {
      const current = await this.users.findById(userId);
      const next = splitRoles(
        input.roles ?? current?.roles ?? [],
        input.customRoles ?? current?.custom_roles ?? [],
      );
      if (next.roles.length + next.customRoles.length === 0) {
        throw new BadRequestException('Choose at least one role');
      }
      roleFields = { roles: next.roles, custom_roles: next.customRoles };
    }

    const user = await this.users.updateProfile(userId, {
      ...roleFields,
      display_name: input.displayName,
      avatar_url: input.avatarUrl,
      title: input.title,
      phone: input.phone,
      website: input.website,
      location: input.location,
      bio: input.bio,
      discoverable: input.discoverable,
      address_city: input.addressCity,
      address_province: input.addressProvince,
      address_country: input.addressCountry,
      studio_name: input.studioName,
      social_handle: input.socialHandle,
      available_for_bookings: input.availableForBookings,
      show_studio: input.showStudio,
      // Last, because it may replace the location above. See placeAddress.
      ...(addressSent ? this.placeAddress(input, before) : {}),
    });
    if (!user) throw new UnauthorizedException();
    if (input.roles !== undefined || input.customRoles !== undefined || addressSent) {
      await this.users.markSetUp(userId);
    }

    if (previousAvatar && previousAvatar !== user.avatar_url) {
      await this.discardAvatar(userId, previousAvatar);
    }

    return toPublicUser(user);
  }

  /**
   * What saving an address changes besides the address: where Nearby places
   * the account, and the location its profile shows.
   *
   * The location follows the address — "Cebu City, Cebu", never the street —
   * whenever the new apps save one, since they no longer have a location
   * field of their own. The installed apps still send that field with every
   * save, the address included and usually unchanged; their location is
   * kept unless the city or province actually moved, so somebody who typed
   * their own does not lose it to a save of their bio.
   */
  private placeAddress(
    input: {
      location?: string | null;
      addressCity?: string;
      addressProvince?: string;
    },
    before: UserRow | null,
  ): ProfileFields {
    const city = input.addressCity ?? before?.address_city ?? null;
    const province = input.addressProvince ?? before?.address_province ?? null;
    if (!city?.trim()) return {};

    const placed = addressPlace(city, province);
    const fields: ProfileFields = {
      address_latitude: placed?.latitude ?? null,
      address_longitude: placed?.longitude ?? null,
      address_place: placed?.place ?? null,
      address_precision: placed?.precision ?? null,
      address_geocoded_at: new Date(),
    };

    const same = (a: string | null | undefined, b: string | null | undefined) =>
      (a ?? '').trim() === (b ?? '').trim();
    const moved =
      !same(city, before?.address_city) || !same(province, before?.address_province);
    if (input.location === undefined || moved) {
      fields.location = addressLocation(city, province);
    }
    return fields;
  }

  /**
   * Deletes the object a replaced avatar pointed at.
   *
   * Best-effort on purpose: the profile has already been saved, and failing
   * the whole request because a tidy-up did not land would be the wrong trade.
   *
   * The key is checked against the caller's own avatar prefix before anything
   * is deleted. `avatar_url` is client-supplied, so without that check a
   * crafted value would turn this into "delete any object you can name".
   */
  private async discardAvatar(userId: string, url: string): Promise<void> {
    try {
      const key = this.storage.keyFromPublicUrl(url);
      if (!key || !key.startsWith(`users/${userId}/avatars/`)) return;
      await this.storage.deleteObject(userId, key);
    } catch (err) {
      this.logger.warn(
        `Could not remove the previous avatar for ${userId}: ${String(err)}`,
      );
    }
  }
}
