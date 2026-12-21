import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { RETIRE_ACCOUNT_LINKS_SQL } from './auth-tokens.service';
import type { AddressPlace } from '../discover/places';
import type { SessionClient } from './device-label';

/**
 * An Apple ID tied to an existing account (UsersRepository.linkApple).
 * $3 is a new password hash, or null to keep the one there; it only ever
 * replaces the password of an account whose address was never proven.
 */
export const APPLE_LINK_SQL = `
  update users
     set apple_sub = $2,
         password_set_at = case
           when email_verified_at is null and $3::text is not null then null
           else password_set_at
         end,
         password_hash = case
           when email_verified_at is null and $3::text is not null then $3::text
           else password_hash
         end,
         email_verified_at = coalesce(email_verified_at, now())
   where id = $1 and apple_sub is null
  returning *`;

/**
 * A Google account tied to an existing account (UsersRepository.linkGoogle),
 * by the same rule as APPLE_LINK_SQL.
 */
export const GOOGLE_LINK_SQL = `
  update users
     set google_sub = $2,
         password_set_at = case
           when email_verified_at is null and $3::text is not null then null
           else password_set_at
         end,
         password_hash = case
           when email_verified_at is null and $3::text is not null then $3::text
           else password_hash
         end,
         email_verified_at = coalesce(email_verified_at, now())
   where id = $1 and google_sub is null
  returning *`;

export type TwoFactorPurpose =
  | 'setup'
  | 'login'
  | 'disable'
  | 'recovery'
  | 'delete'
  | 'pay_details';

export interface UserRow {
  id: string;
  email: string;
  password_hash: string;
  display_name: string | null;
  avatar_url: string | null;
  title: string | null;
  phone: string | null;
  website: string | null;
  location: string | null;
  bio: string | null;
  /** Whether name search can surface this account. Email lookup is unaffected. */
  discoverable: boolean;
  /** Null until the address is proven by following a verification link. */
  email_verified_at: Date | null;
  /** What they do on a shoot. See auth/roles.ts. */
  roles: string[];
  /**
   * Roles in their own words, beside the listed ones. Shown on a profile and
   * matched on nothing. Optional: a row read before migration 108 has none.
   */
  custom_roles?: string[];
  /** Apple's identifier for them, once they have signed in with Apple. */
  apple_sub?: string | null;
  /**
   * Google's identifier for them, once they have signed in with Google.
   * Optional: a row read before migration 122 has none.
   */
  google_sub?: string | null;
  /**
   * When the owner last chose the password (migration 139). Null while the
   * only password is the unknown one an Apple or Google sign-up made.
   * Undefined on a row read before the migration.
   */
  password_set_at?: Date | null;
  /**
   * Postal address, collected at signup. Private — see PublicUser below for
   * why it is safe to return. Null on accounts made before migration 050.
   */
  address_line1: string | null;
  address_line2: string | null;
  address_city: string | null;
  address_province: string | null;
  address_postal: string | null;
  address_country: string | null;
  /**
   * Where Nearby places them from the address: a city centre or a province
   * capital, never the street. Worked out by the API when the address is
   * written (discover/places.ts); all three null when it could not be placed.
   */
  address_latitude: number | null;
  address_longitude: number | null;
  address_place: string | null;
  /**
   * 'city' when the coordinates are the town's centre, 'province' when they
   * are the province's capital standing in for a town box we could not
   * match. Null when unplaced, and on a row placed by an API from before
   * migration 103.
   */
  address_precision: 'city' | 'province' | null;
  /** When the four above were last worked out, placed or not. */
  address_geocoded_at: Date | null;
  /** Left out of everyone else's Nearby by their own choice. */
  nearby_hidden: boolean;
  /** What they trade as, if that is not their own name. */
  studio_name: string | null;
  /** A handle, a page or a URL — whatever they actually use. */
  social_handle: string | null;
  /**
   * When a self-imposed pause ends. Null, or in the past, means active.
   *
   * A date rather than a flag so it lifts on its own — see migration 027.
   */
  disabled_until: Date | null;
  /** When they last disabled it. Kept after it lifts, as history. */
  disabled_at: Date | null;
  /**
   * When the console suspended the account; null when it is not. Only the
   * console sets or clears it — lifting a self-pause (`enable`) leaves it be.
   */
  suspended_at: Date | null;
  two_factor_enabled_at: Date | null;
  /** SHA-256 hashes; the printable recovery codes are shown once. */
  two_factor_recovery_codes: string[];
  /**
   * The profile cover's public CDN URL. Written only by /me/profile/cover,
   * from a key the server re-encoded; never through updateProfile.
   */
  cover_url: string | null;
  /** An "Available for bookings" badge on the profile. Display only. */
  available_for_bookings: boolean;
  /** Whether studio_name is shown on the public profile. */
  show_studio: boolean;
  created_at: Date;
  updated_at: Date;
}

/**
 * Shape returned to clients — never includes password_hash.
 *
 * "Public" here means "safe to serialise", not "public to everybody". Every
 * caller resolves the row from the authenticated session's own id — /auth/me,
 * register, login, refresh, updateProfile, enable — so this only ever reaches
 * the account it describes. That is what makes it safe to carry the postal
 * address, which is otherwise private.
 *
 * Another person's details go through PublicProfile (profiles module) or
 * NearbyPerson (discover), which are separate shapes and carry no address. If
 * this one ever starts serving somebody else's row, the address has to come
 * back out of it first.
 */
export interface PublicUser {
  id: string;
  email: string;
  displayName: string | null;
  avatarUrl: string | null;
  title: string | null;
  phone: string | null;
  website: string | null;
  location: string | null;
  bio: string | null;
  discoverable: boolean;
  emailVerified: boolean;
  roles: string[];
  /** Roles in their own words. See UserRow.custom_roles. */
  customRoles: string[];
  addressLine1: string | null;
  addressLine2: string | null;
  addressCity: string | null;
  addressProvince: string | null;
  addressPostal: string | null;
  addressCountry: string | null;
  /**
   * The place Nearby shows them in, from the address: null when the city
   * could not be placed, which the profile screens say so it can be fixed.
   */
  addressPlace: string | null;
  studioName: string | null;
  socialHandle: string | null;
  twoFactorEnabled: boolean;
  /**
   * Whether an Apple ID opens this account. The apps then confirm pausing
   * and deleting with Apple, since an account Apple made has no password
   * anybody knows.
   */
  signsInWithApple: boolean;
  /**
   * Whether a Google account opens this account. One Google made has a
   * password nobody knows, so the apps say how to set one where it is asked.
   */
  signsInWithGoogle: boolean;
  /**
   * Whether the owner has ever chosen a password. False on accounts Apple or
   * Google made until a reset sets one: the apps then offer the reset email
   * where a password is asked for (two-step sign-in, Change email).
   */
  hasPassword: boolean;
  coverUrl: string | null;
  availableForBookings: boolean;
  showStudio: boolean;
  createdAt: Date;
}

export function toPublicUser(row: UserRow): PublicUser {
  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    avatarUrl: row.avatar_url,
    title: row.title,
    phone: row.phone,
    website: row.website,
    location: row.location,
    bio: row.bio,
    // Defaulted rather than assumed present: a row read before migration 020
    // has no column, and search should stay open in that case.
    discoverable: row.discoverable ?? true,
    emailVerified: !!row.email_verified_at,
    // Defaulted for rows written before the column existed.
    roles: row.roles ?? [],
    // Defaulted for a row read before migration 108.
    customRoles: row.custom_roles ?? [],
    // Null on accounts made before migration 050, which is not an error —
    // they signed up before there was anywhere to put an address.
    addressLine1: row.address_line1 ?? null,
    addressLine2: row.address_line2 ?? null,
    addressCity: row.address_city ?? null,
    addressProvince: row.address_province ?? null,
    addressPostal: row.address_postal ?? null,
    addressCountry: row.address_country ?? null,
    // Defaulted for a row read before migration 089.
    addressPlace: row.address_place ?? null,
    studioName: row.studio_name ?? null,
    socialHandle: row.social_handle ?? null,
    twoFactorEnabled: !!row.two_factor_enabled_at,
    // Defaulted for a row read before migration 108.
    signsInWithApple: !!row.apple_sub,
    // Defaulted for a row read before migration 122.
    signsInWithGoogle: !!row.google_sub,
    // True for a row read before migration 139, which asks nothing new of it.
    hasPassword: row.password_set_at !== null,
    // Defaulted for a row read before migration 070, which the previous
    // image's database can still hand back during a rollback window.
    coverUrl: row.cover_url ?? null,
    availableForBookings: row.available_for_bookings ?? false,
    showStudio: row.show_studio ?? false,
    createdAt: row.created_at,
  };
}

/**
 * Columns a user may edit on their own profile.
 *
 * Not cover_url. A cover is a large public image, so it is set only from an
 * object the server re-encoded itself (ProfilesService.setCover), never from
 * a URL in a request body.
 */
export type ProfileFields = Partial<
  Pick<
    UserRow,
    | 'display_name'
    | 'avatar_url'
    | 'title'
    | 'phone'
    | 'website'
    | 'location'
    | 'bio'
    | 'discoverable'
    | 'roles'
    | 'custom_roles'
    | 'address_line1'
    | 'address_line2'
    | 'address_city'
    | 'address_province'
    | 'address_postal'
    | 'address_country'
    | 'address_latitude'
    | 'address_longitude'
    | 'address_place'
    | 'address_precision'
    | 'address_geocoded_at'
    | 'studio_name'
    | 'social_handle'
    | 'available_for_bookings'
    | 'show_studio'
  >
>;

/**
 * What signup collects beyond the credentials.
 *
 * Every field optional here even though the API requires most of them: this
 * is the storage layer, and the accounts that predate the address have none
 * of it. The requirement lives in RegisterDto, where it can be explained to
 * the person filling the form in.
 */
export interface SignupDetails {
  addressLine1?: string;
  addressLine2?: string;
  addressCity?: string;
  addressProvince?: string;
  addressPostal?: string;
  addressCountry?: string;
  /**
   * Where the address puts them, worked out by the service before the insert
   * (discover/places.ts). Absent, or null, when the city could not be placed.
   */
  addressPlace?: AddressPlace | null;
  /** The "City, Province" the profile shows, from the same address. */
  location?: string | null;
  studioName?: string;
  socialHandle?: string;
  /** Already sorted and tidied by the service (roles.ts, splitRoles). */
  customRoles?: string[];
  /** Set when the account is being made by a sign-in with Apple. */
  appleSub?: string;
  /** Set when the account is being made by a sign-in with Google. */
  googleSub?: string;
  /**
   * The address is already proven, by whoever vouched for it (Apple or Google), so the
   * account is made verified and no link is emailed.
   */
  emailVerified?: boolean;
  /**
   * Resolved from a referral code before this call, never the raw code — an
   * unknown code is a no-op signup detail, not a failed registration, and that
   * decision belongs in the service rather than in an insert.
   */
  referredByUserId?: string;
}

@Injectable()
export class UsersRepository {
  constructor(private readonly db: DatabaseService) {}

  /** Emails are stored lowercase; callers must pass an already-normalized value. */
  async findByEmail(email: string): Promise<UserRow | null> {
    return this.db.queryOne<UserRow>('select * from users where email = $1', [
      email,
    ]);
  }

  /**
   * Moves an unconfirmed account to another address. Only while unconfirmed:
   * a confirmed address changes through the email-change link instead, which
   * proves the new mailbox before it takes over the account.
   */
  async setUnconfirmedEmail(id: string, email: string): Promise<UserRow | null> {
    return this.db.queryOne<UserRow>(
      'update users set email = $2 where id = $1 and email_verified_at is null returning *',
      [id, email],
    );
  }

  async findById(id: string): Promise<UserRow | null> {
    return this.db.queryOne<UserRow>('select * from users where id = $1', [id]);
  }

  /** The account an Apple ID opens, if it has opened one before. */
  async findByAppleSub(sub: string): Promise<UserRow | null> {
    return this.db.queryOne<UserRow>('select * from users where apple_sub = $1', [sub]);
  }

  /**
   * Ties an Apple ID to an account that was made with an email address.
   *
   * Only ever called with an address Apple has vouched for, which is also why
   * the address is marked proven here if it was not already: somebody who
   * registered and never followed the link has now proved it another way.
   * `passwordHash` replaces the password of an account whose address was
   * never proven: whoever made it only typed the address, and Apple has now
   * shown somebody else holds it. Null keeps the password as it is.
   * Does nothing to an account that already has a different Apple ID.
   */
  async linkApple(id: string, sub: string, passwordHash: string | null): Promise<UserRow | null> {
    return this.db.queryOne<UserRow>(APPLE_LINK_SQL, [id, sub, passwordHash]);
  }

  /** The account a Google account opens, if it has opened one before. */
  async findByGoogleSub(sub: string): Promise<UserRow | null> {
    return this.db.queryOne<UserRow>('select * from users where google_sub = $1', [sub]);
  }

  /**
   * Ties a Google account to an account that was made another way.
   *
   * Only ever called with an address Google is the provider for and has
   * vouched for, so the address is marked proven if it was not already.
   * `passwordHash` replaces the password of an account whose address was
   * never proven: whoever made it only typed the address, and Google has now
   * shown somebody else may hold it. Null keeps the password as it is.
   * Does nothing to an account that already has a different Google account.
   */
  async linkGoogle(id: string, sub: string, passwordHash: string | null): Promise<UserRow | null> {
    return this.db.queryOne<UserRow>(GOOGLE_LINK_SQL, [id, sub, passwordHash]);
  }

  async create(
    email: string,
    passwordHash: string,
    displayName?: string,
    roles: string[] = [],
    // An object rather than six more positional arguments: a create() with
    // ten parameters is a call site nobody can read and one transposition
    // away from storing a province in a postal code.
    details: SignupDetails = {},
  ): Promise<UserRow> {
    const row = await this.db.queryOne<UserRow>(
      `insert into users (
         email, password_hash, display_name, roles,
         address_line1, address_line2, address_city, address_province,
         address_postal, address_country, studio_name, social_handle,
         referred_by_user_id, location,
         address_latitude, address_longitude, address_place, address_precision,
         address_geocoded_at, custom_roles, apple_sub, email_verified_at,
         google_sub, password_set_at
       )
       values ($1, $2, $3, $4::text[], $5, $6, $7, $8, $9, $10, $11, $12, $13,
               $14, $15, $16, $17, $18,
               -- Looked at whenever there is a city, placed or not, so the
               -- backfill does not try it again.
               case when $7::text is not null then now() end,
               $19::text[], $20, case when $21::boolean then now() end,
               $22,
               -- Typed by the owner unless Apple or Google made the account.
               case when $20::text is null and $22::text is null then now() end)
       returning *`,
      [
        email,
        passwordHash,
        displayName ?? null,
        roles,
        details.addressLine1 ?? null,
        details.addressLine2 ?? null,
        details.addressCity ?? null,
        details.addressProvince ?? null,
        details.addressPostal ?? null,
        details.addressCountry ?? null,
        details.studioName ?? null,
        details.socialHandle ?? null,
        details.referredByUserId ?? null,
        details.location ?? null,
        details.addressPlace?.latitude ?? null,
        details.addressPlace?.longitude ?? null,
        details.addressPlace?.place ?? null,
        details.addressPlace?.precision ?? null,
        details.customRoles ?? [],
        details.appleSub ?? null,
        details.emailVerified === true,
        details.googleSub ?? null,
      ],
    );
    return row as UserRow;
  }

  /**
   * Updates the editable profile fields. Only keys actually supplied are
   * touched, so a partial PATCH cannot blank out the fields it omits.
   * Returns null when the user does not exist.
   */
  async updateProfile(
    id: string,
    fields: ProfileFields,
  ): Promise<UserRow | null> {
    const entries = Object.entries(fields).filter(
      ([, value]) => value !== undefined,
    );
    if (entries.length === 0) return this.findById(id);

    const assignments = entries.map(([column], i) => `${column} = $${i + 1}`);
    const params = [...entries.map(([, value]) => value), id];

    return this.db.queryOne<UserRow>(
      `update users set ${assignments.join(', ')}
        where id = $${params.length}
        returning *`,
      params,
    );
  }

  /**
   * Notes when the account first held a role and a city (migration 138), the
   * two things Finish setting up asks for. Once only: a later edit that
   * empties the city does not move it, and does not clear it.
   */
  async markSetUp(id: string): Promise<void> {
    await this.db.query(
      `update users set setup_done_at = now()
        where id = $1
          and setup_done_at is null
          and cardinality(roles) + cardinality(coalesce(custom_roles, '{}')) > 0
          and nullif(trim(address_city), '') is not null`,
      [id],
    );
  }

  /**
   * Stores a refresh token for one signed-in device.
   *
   * `familyId` is the device: a new one at sign-in, carried over on every
   * refresh, so the console can list "iPhone app, signed in 3 weeks ago" as
   * one row and sign that one out. `userAgent` and `client` (which Virgo app,
   * see device-label.ts) are the only things kept about the device — never
   * its IP address (see the privacy policy).
   */
  async storeRefreshToken(
    userId: string,
    tokenHash: string,
    expiresAt: Date,
    device: { familyId?: string; userAgent?: string; client?: SessionClient | null } = {},
  ): Promise<void> {
    await this.db.query(
      `insert into refresh_tokens (user_id, token_hash, expires_at, family_id, user_agent, client)
       values ($1, $2, $3, coalesce($4::uuid, gen_random_uuid()), $5, $6)`,
      [
        userId,
        tokenHash,
        expiresAt,
        device.familyId ?? null,
        device.userAgent?.slice(0, 300) ?? null,
        device.client ?? null,
      ],
    );
  }

  /** Returns the row only when it is unrevoked and unexpired. */
  async findActiveRefreshToken(tokenHash: string): Promise<{
    id: string;
    user_id: string;
    family_id: string | null;
    user_agent: string | null;
    client: SessionClient | null;
  } | null> {
    return this.db.queryOne(
      `select id, user_id, family_id, user_agent, client from refresh_tokens
        where token_hash = $1
          and revoked_at is null
          and expires_at > now()`,
      [tokenHash],
    );
  }

  /**
   * Redeems a refresh token: revokes it and returns it, in one statement, only
   * if it was still live. Two requests racing the same token cannot both get
   * a row, so a stolen token is good for one rotation at most, not for a
   * parallel chain alongside the owner's.
   */
  async claimRefreshToken(tokenHash: string): Promise<{
    id: string;
    user_id: string;
    family_id: string | null;
    user_agent: string | null;
    client: SessionClient | null;
  } | null> {
    return this.db.queryOne(
      `update refresh_tokens set revoked_at = now()
        where token_hash = $1
          and revoked_at is null
          and expires_at > now()
        returning id, user_id, family_id, user_agent, client`,
      [tokenHash],
    );
  }

  /**
   * A refresh token that was already spent, and how long ago, for reuse
   * detection. Null for one that never existed or has expired.
   */
  async findSpentRefreshToken(tokenHash: string): Promise<{
    id: string;
    user_id: string;
    family_id: string | null;
    spent_seconds_ago: number;
  } | null> {
    const row = await this.db.queryOne<{
      id: string;
      user_id: string;
      family_id: string | null;
      spent_seconds_ago: string;
    }>(
      `select id, user_id, family_id,
              extract(epoch from now() - revoked_at)::text as spent_seconds_ago
         from refresh_tokens
        where token_hash = $1
          and revoked_at is not null
          and expires_at > now()`,
      [tokenHash],
    );
    return row ? { ...row, spent_seconds_ago: Number(row.spent_seconds_ago) } : null;
  }

  /** Ends one signed-in device: every live token in its family. */
  async revokeRefreshFamily(userId: string, familyId: string): Promise<number> {
    const rows = await this.db.query<{ id: string }>(
      `update refresh_tokens set revoked_at = now()
        where user_id = $1 and coalesce(family_id, id) = $2::uuid
          and revoked_at is null
        returning id`,
      [userId, familyId],
    );
    return rows.length;
  }

  async revokeRefreshToken(tokenHash: string): Promise<void> {
    await this.db.query(
      `update refresh_tokens set revoked_at = now()
        where token_hash = $1 and revoked_at is null`,
      [tokenHash],
    );
  }

  /**
   * Removes a push token from the account a refresh token belongs to.
   *
   * Revoked and expired refresh tokens count on purpose (see
   * AuthController.forgetDevice); they are never deleted, so the lookup still
   * finds the owner. Only that account's row goes: a token that has since
   * moved to whoever signed in next is left alone.
   */
  async forgetPushToken(refreshTokenHash: string, pushToken: string): Promise<void> {
    await this.db.query(
      `delete from push_tokens
        where token = $2
          and user_id in (select user_id from refresh_tokens where token_hash = $1)`,
      [refreshTokenHash, pushToken],
    );
  }

  /** Used on password change, "sign out everywhere", disable and delete. */
  async revokeAllForUser(userId: string): Promise<void> {
    await this.db.transaction(async (client) => {
      await client.query(
        `update refresh_tokens set revoked_at = now()
          where user_id = $1 and revoked_at is null`,
        [userId],
      );
      await client.query(RETIRE_ACCOUNT_LINKS_SQL, [userId]);
    });
  }

  async enableTwoFactor(
    userId: string,
    recoveryCodeHashes: string[],
  ): Promise<UserRow | null> {
    return this.db.queryOne<UserRow>(
      `update users
          set two_factor_enabled_at = now(),
              two_factor_recovery_codes = $2::text[]
        where id = $1
        returning *`,
      [userId, recoveryCodeHashes],
    );
  }

  async disableTwoFactor(userId: string): Promise<UserRow | null> {
    return this.db.queryOne<UserRow>(
      `update users
          set two_factor_enabled_at = null,
              two_factor_recovery_codes = '{}'
        where id = $1
        returning *`,
      [userId],
    );
  }

  async replaceRecoveryCodes(
    userId: string,
    hashes: string[],
  ): Promise<void> {
    await this.db.query(
      'update users set two_factor_recovery_codes = $2::text[] where id = $1',
      [userId, hashes],
    );
  }

  /** Atomically removes one recovery code so concurrent requests cannot reuse it. */
  async consumeRecoveryCode(userId: string, hash: string): Promise<boolean> {
    const rows = await this.db.query<{ id: string }>(
      `update users
          set two_factor_recovery_codes = array_remove(two_factor_recovery_codes, $2)
        where id = $1 and $2 = any(two_factor_recovery_codes)
        returning id`,
      [userId, hash],
    );
    return rows.length === 1;
  }

  async createTwoFactorChallenge(
    userId: string,
    tokenHash: string,
    codeHash: string,
    purpose: TwoFactorPurpose,
    expiresAt: Date,
  ): Promise<void> {
    await this.db.transaction(async (client) => {
      // Serialises challenge creation for this account. Without the row lock,
      // two password submissions arriving together could both leave a valid
      // email code behind.
      await client.query(`select id from users where id = $1 for update`, [userId]);
      await client.query(
        `delete from two_factor_challenges
          where user_id = $1
            and (purpose = $2 or expires_at <= now() or used_at is not null)`,
        [userId, purpose],
      );
      await client.query(
        `insert into two_factor_challenges
           (user_id, token_hash, code_hash, purpose, expires_at, last_sent_at)
         values ($1, $2, $3, $4, $5, now())`,
        [userId, tokenHash, codeHash, purpose, expiresAt],
      );
    });
  }

  async findActiveTwoFactorChallenge(
    tokenHash: string,
  ): Promise<{
    user_id: string;
    code_hash: string;
    purpose: TwoFactorPurpose;
    attempts: number;
    last_sent_at: Date;
  } | null> {
    return this.db.queryOne<{
      user_id: string;
      code_hash: string;
      purpose: TwoFactorPurpose;
      attempts: number;
      last_sent_at: Date;
    }>(
      `select user_id, code_hash, purpose, attempts, last_sent_at
         from two_factor_challenges
        where token_hash = $1
          and used_at is null
          and expires_at > now()
          and attempts < 5`,
      [tokenHash],
    );
  }

  /**
   * Spends one of a challenge's five attempts and returns it, in one
   * statement, or null when none are left (or it is used or expired).
   *
   * Counting first is what makes the limit hold: checking `attempts < 5` and
   * adding one afterwards let a burst of parallel guesses all read the same
   * count and all be compared. A correct code spends an attempt too, which
   * costs nobody anything.
   */
  async claimTwoFactorAttempt(tokenHash: string): Promise<{
    user_id: string;
    code_hash: string;
    purpose: TwoFactorPurpose;
    attempts: number;
    last_sent_at: Date;
  } | null> {
    return this.db.queryOne(
      `update two_factor_challenges
          set attempts = attempts + 1
        where token_hash = $1
          and used_at is null
          and expires_at > now()
          and attempts < 5
        returning user_id, code_hash, purpose, attempts, last_sent_at`,
      [tokenHash],
    );
  }

  async recordTwoFactorFailure(tokenHash: string): Promise<void> {
    await this.db.query(
      `update two_factor_challenges
          set attempts = attempts + 1
        where token_hash = $1 and used_at is null`,
      [tokenHash],
    );
  }

  async replaceTwoFactorChallengeCode(
    tokenHash: string,
    codeHash: string,
    expiresAt: Date,
  ): Promise<{ user_id: string; purpose: TwoFactorPurpose } | null> {
    return this.db.queryOne<{ user_id: string; purpose: TwoFactorPurpose }>(
      `update two_factor_challenges
          set code_hash = $2,
              expires_at = $3,
              last_sent_at = now()
        where token_hash = $1
          and used_at is null
          and attempts < 5
          and last_sent_at <= now() - interval '60 seconds'
        returning user_id, purpose`,
      [tokenHash, codeHash, expiresAt],
    );
  }

  async consumeTwoFactorChallenge(tokenHash: string): Promise<boolean> {
    const rows = await this.db.query<{ id: string }>(
      `update two_factor_challenges
          set used_at = now()
        where token_hash = $1 and used_at is null and expires_at > now()
        returning id`,
      [tokenHash],
    );
    return rows.length === 1;
  }

  /** Pauses the account until `until`. */
  async disable(userId: string, until: Date): Promise<UserRow | null> {
    return this.db.queryOne<UserRow>(
      `update users set disabled_until = $2, disabled_at = now(), updated_at = now()
        where id = $1
        returning *`,
      [userId, until],
    );
  }

  /**
   * Lifts a pause early.
   *
   * `disabled_at` is kept: it is the record that the user did this, and the
   * app says "you paused this on the 14th" rather than nothing.
   */
  async enable(userId: string): Promise<UserRow | null> {
    return this.db.queryOne<UserRow>(
      `update users set disabled_until = null, updated_at = now()
        where id = $1
        returning *`,
      [userId],
    );
  }

  /**
   * Removes the account.
   *
   * Everything owned by the user is reached by `on delete cascade` from
   * users.id — workspaces, albums, events, reminders, messages, friendships,
   * tokens. Deleting the row is the whole operation; the storage objects are
   * the caller's job, because they live in a bucket Postgres knows nothing
   * about.
   */
  async remove(userId: string): Promise<boolean> {
    const rows = await this.db.query<{ id: string }>(
      'delete from users where id = $1 returning id',
      [userId],
    );
    return rows.length > 0;
  }
}
