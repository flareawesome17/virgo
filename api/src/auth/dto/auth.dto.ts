import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { FitsBcrypt } from '../../common/validators/password-bytes';
import { CUSTOM_ROLES_MAX, CUSTOM_ROLE_MAX, CUSTOM_ROLE_MIN, USER_ROLES } from '../roles';

export class RegisterDto {
  @IsEmail({}, { message: 'A valid email address is required' })
  @MaxLength(255)
  email!: string;

  // 8 is the floor, but the 72-byte cap is not stylistic: bcrypt silently
  // truncates beyond 72 bytes, so anything longer would give users a false
  // sense of strength.
  @IsString()
  @MinLength(8, { message: 'Password must be at least 8 characters' })
  @FitsBcrypt()
  password!: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  displayName?: string;

  /**
   * What they do on a shoot, from the list. More than one is normal — a
   * photographer who also cuts the SDE holds both.
   *
   * No longer required to hold one by itself: somebody whose work is not on
   * the list may have only roles of their own (below). That there is at least
   * one of either kind is checked in the service, where both are in hand.
   */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(USER_ROLES.length)
  @IsIn(USER_ROLES as readonly string[], {
    each: true,
    message: 'Unknown role',
  })
  roles?: string[];

  /**
   * Roles in their own words, for what the list above does not name. A few,
   * and short: they are shown on a profile, not matched on. Sorted and tidied
   * by the service; one that turns out to be on the list becomes the listed
   * role.
   */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(CUSTOM_ROLES_MAX, { message: 'Add up to three roles of your own' })
  @IsString({ each: true })
  @MinLength(CUSTOM_ROLE_MIN, { each: true, message: 'A role needs at least two letters' })
  @MaxLength(CUSTOM_ROLE_MAX, { each: true, message: 'Keep a role under 40 characters' })
  customRoles?: string[];

  /*
   * Postal address, collected on the last step of signup and required there.
   *
   * These four went required only once both clients had the three-step form
   * that asks for them — requiring a field no client sends turns every signup
   * into a 400, which is exactly what shipping the server first did.
   *
   * Line two and the postal code stay optional. Plenty of Philippine
   * addresses have neither, and rejecting somebody for having no ZIP is
   * rejecting them for where they live.
   *
   * Accounts made before this have no address and are not broken: the columns
   * are nullable and nothing reads them yet. The requirement lives here, at
   * the point of collection where it can be explained, rather than as a
   * constraint that would make older rows illegal.
   *
   * Private: never returned on a public profile, never shown to another user.
   *
   * Round 6 (2026-12-21): sign-up asks for a name, an email and a password,
   * and nothing else. What somebody does and where they work are asked once
   * they are in, by the Finish setting up banner, so the city, province and
   * country are optional here too. Older apps still send all of them, and a
   * city they send is still saved.
   *
   * The street, line two and the postal code are accepted, so an older app's
   * sign-up is not refused for sending them, and then thrown away: nothing
   * read them, and Virgo no longer keeps a street. The columns go a release
   * after this one.
   */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  addressLine1?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  addressLine2?: string;

  @IsOptional()
  @IsString()
  @MinLength(2, { message: 'Give a city or municipality' })
  @MaxLength(120)
  addressCity?: string;

  @IsOptional()
  @IsString()
  @MinLength(2, { message: 'Give a province or region' })
  @MaxLength(120)
  addressProvince?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  addressPostal?: string;

  /*
   * Upper-cased here rather than trusted from the client. Both forms send
   * "PH", but the endpoint accepted "ph" from anything that did not, and the
   * column would then hold both — which splits every count by country in two,
   * and counting by country is the reason this is collected at all.
   *
   * Length runs after the transform, so " ph " is still two characters.
   */
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @IsOptional()
  @IsString()
  @Length(2, 2, { message: 'Use a two-letter country code' })
  addressCountry?: string;

  /** What they trade as, if that is not their own name. */
  @IsOptional()
  @IsString()
  @MaxLength(120)
  studioName?: string;

  /** An Instagram handle, a page, or a URL — whatever they actually use. */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  socialHandle?: string;

  /*
   * Somebody else's referral code, if they were invited.
   *
   * Upper-cased and trimmed here for the same reason the country code is:
   * codes are generated upper-case, and a person retyping one from a message
   * types whatever their keyboard gave them. Matching should not depend on
   * that.
   *
   * An unknown code is not an error — see AuthService.register. Validation
   * here is only about shape.
   */
  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @IsString()
  @MaxLength(32)
  referralCode?: string;
}

export class LoginDto {
  @IsEmail({}, { message: 'A valid email address is required' })
  @MaxLength(255)
  email!: string;

  @IsString()
  @MaxLength(72)
  password!: string;

  /** Lift a pause of your own and sign in. See AuthService.login. */
  @IsOptional()
  @IsBoolean()
  unpause?: boolean;
}

/**
 * Moving an account nobody has confirmed yet to the address its owner meant.
 * The password proves it is theirs, as signing in would; the address it was
 * made with is the one to find it by.
 */
export class ChangeUnconfirmedEmailDto {
  @IsEmail({}, { message: 'A valid email address is required' })
  @MaxLength(255)
  email!: string;

  @IsString()
  @MaxLength(72)
  password!: string;

  @IsEmail({}, { message: 'That doesn’t look like an email address' })
  @MaxLength(255)
  newEmail!: string;
}

export class CompleteTwoFactorLoginDto {
  @IsString()
  @MinLength(32)
  @MaxLength(128)
  challengeToken!: string;

  @IsString()
  @Matches(/^(?:\d{6}|[A-Za-z2-7 -]{10,32})$/, {
    message: 'Enter the 6-digit email code or a recovery code',
  })
  code!: string;
}

export class BeginTwoFactorSetupDto {
  @IsString()
  @MaxLength(72)
  password!: string;
}

export class ConfirmTwoFactorSetupDto {
  @IsString()
  @MinLength(32)
  @MaxLength(128)
  challengeToken!: string;

  @IsString()
  @Matches(/^\d{6}$/, { message: 'Enter the 6-digit email code' })
  code!: string;
}

export class ResendTwoFactorCodeDto {
  @IsString()
  @MinLength(32)
  @MaxLength(128)
  challengeToken!: string;
}

export class BeginTwoFactorSecurityActionDto extends BeginTwoFactorSetupDto {
  // 'delete': deleting a workspace or an album, which asks for a code when
  // two-factor is on (see ReauthService). 'pay_details': adding, changing or
  // removing a way clients pay, which asks the same.
  @IsIn(['disable', 'recovery', 'delete', 'pay_details'])
  action!: 'disable' | 'recovery' | 'delete' | 'pay_details';
}

export class TwoFactorSecurityActionDto extends ResendTwoFactorCodeDto {
  @IsString()
  @Matches(/^(?:\d{6}|[A-Za-z2-7 -]{10,32})$/, {
    message: 'Enter the 6-digit email code or a recovery code',
  })
  code!: string;
}

export class RefreshDto {
  @IsString()
  refreshToken!: string;
}

/** A device on its way out of an account. See AuthController.forgetDevice. */
export class ForgetDeviceDto {
  @IsString()
  @MaxLength(512)
  refreshToken!: string;

  @IsString()
  @MaxLength(4096)
  pushToken!: string;
}

/**
 * Apple asked again, in place of a password, by an account that signs in with
 * Apple. An account Apple made has a password nobody knows, so without this it
 * could be neither paused nor deleted from the app.
 */
export class AppleConfirmationDto {
  @IsString()
  @MinLength(20)
  @MaxLength(6000)
  identityToken!: string;

  /** The one-time value this confirmation began with, before hashing. */
  @IsString()
  @MinLength(16)
  @MaxLength(200)
  nonce!: string;

  /**
   * The one-time code from the same Apple sheet. Deleting trades it for a
   * token and revokes that, which ends the Apple sign-in along with the
   * account.
   */
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  authorizationCode?: string;
}

/**
 * Pausing an account.
 *
 * The password is required rather than relying on the bearer token: an
 * unlocked, borrowed phone is a session, not the account's owner, and this is
 * one of the two actions that cannot be undone by signing in again. An account
 * that signs in with Apple may send Apple's confirmation instead.
 */
export class DisableAccountDto {
  @ValidateIf((dto: DisableAccountDto) => dto.apple === undefined)
  @IsString()
  @MaxLength(72)
  password?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => AppleConfirmationDto)
  apple?: AppleConfirmationDto;

  @Type(() => Number)
  @IsInt()
  @Min(1, { message: 'Pause for at least one day' })
  @Max(365, { message: 'Pause for at most a year' })
  days!: number;
}

export class DeleteAccountDto {
  /** Not needed when Apple's confirmation is sent instead. */
  @ValidateIf((dto: DeleteAccountDto) => dto.apple === undefined)
  @IsString()
  @MaxLength(72)
  password?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => AppleConfirmationDto)
  apple?: AppleConfirmationDto;

  /**
   * The word DELETE, typed out.
   *
   * Belt and braces on top of the password: a password can be in a manager and
   * filled without reading the dialog, and this is the one action in the app
   * with nothing behind it to undo.
   */
  @IsString()
  @Matches(/^DELETE$/, { message: 'Type DELETE to confirm' })
  confirm!: string;
}

export class UpdateProfileDto {
  // ValidateIf lets an explicit null through (clearing the field) while still
  // validating a supplied string. A plain @IsOptional() would also skip null,
  // but this makes the "null clears it" contract explicit.
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  displayName?: string | null;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsUrl({ require_tld: false })
  @MaxLength(2048)
  avatarUrl?: string | null;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(160)
  title?: string | null;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(40)
  phone?: string | null;

  // Not @IsUrl: people type "riyakapoor.com" without a scheme, and rejecting
  // that would be pedantic for a display-only field.
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(255)
  website?: string | null;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(160)
  location?: string | null;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(1000)
  bio?: string | null;

  /**
   * Whether name search can surface this account.
   *
   * Not nullable like the rest: this is a setting, and "unset" is not a state
   * it can be in.
   */
  @IsOptional()
  @IsBoolean()
  discoverable?: boolean;

  /**
   * Required if supplied at all.
   *
   * ArrayMinSize as well as ArrayMaxSize: roles are what Nearby filters on, so
   * an account with none is invisible to anyone searching for the thing they
   * actually do. Sign-up already demands at least one; without this, the edit
   * screen would be a way to undo that.
   */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(USER_ROLES.length)
  @IsIn(USER_ROLES as readonly string[], { each: true, message: 'Unknown role' })
  roles?: string[];

  /**
   * Roles in their own words, for what the list above does not name. A few,
   * and short: they are shown on a profile, not matched on. Sorted and tidied
   * by the service; one that turns out to be on the list becomes the listed
   * role.
   */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(CUSTOM_ROLES_MAX, { message: 'Add up to three roles of your own' })
  @IsString({ each: true })
  @MinLength(CUSTOM_ROLE_MIN, { each: true, message: 'A role needs at least two letters' })
  @MaxLength(CUSTOM_ROLE_MAX, { each: true, message: 'Keep a role under 40 characters' })
  customRoles?: string[];

  /*
   * The address, editable after signup — people move.
   *
   * City, province and country may be changed but not emptied: signup
   * demands them, so an edit screen that accepted a blank would be a way to
   * undo that. The street is the exception: signup no longer asks for it, so
   * null empties it, as with line two. Omit the
   * key to leave the address alone, which is also what lets the accounts that
   * predate migration 050 save the rest of their profile without being made
   * to invent an address they were never asked for.
   *
   * ValidateIf on `undefined` rather than @IsOptional, which is the whole
   * point here: @IsOptional skips null *and* undefined, so `{"addressCity":
   * null}` sailed past every validator below and wrote a null into a column
   * signup will not let you leave empty. Verified — it emptied a city.
   * ValidateIf skips only a genuinely absent key, and @IsString then rejects
   * the null.
   */
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString({ message: 'Give a street address' })
  @MinLength(4, { message: 'Give a street address' })
  @MaxLength(200)
  addressLine1?: string | null;

  @ValidateIf((_, value) => value !== undefined)
  @IsString({ message: 'Give a city or municipality' })
  @MinLength(2, { message: 'Give a city or municipality' })
  @MaxLength(120)
  addressCity?: string;

  @ValidateIf((_, value) => value !== undefined)
  @IsString({ message: 'Give a province or region' })
  @MinLength(2, { message: 'Give a province or region' })
  @MaxLength(120)
  addressProvince?: string;

  /** Upper-cased at the boundary, exactly as at signup — see RegisterDto. */
  @ValidateIf((_, value) => value !== undefined)
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @IsString({ message: 'Use a two-letter country code' })
  @Length(2, 2, { message: 'Use a two-letter country code' })
  addressCountry?: string;

  /*
   * These four are nullable, because they are genuinely optional: an address
   * with no unit number and no ZIP is a complete address, and somebody who
   * closes their studio should be able to empty the field rather than leave a
   * business name that is no longer theirs.
   */
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(200)
  addressLine2?: string | null;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(20)
  addressPostal?: string | null;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(120)
  studioName?: string | null;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(200)
  socialHandle?: string | null;

  /*
   * Two profile switches, each saved by the apps in a PATCH of its own so a
   * rolled-back API's 400 for an unknown key only reverts that one switch.
   *
   * Settings like `discoverable`, so never null, but held to it with the
   * address fields' ValidateIf rather than @IsOptional: @IsOptional lets a
   * null through, and these columns are NOT NULL, so it would reach the
   * database as a 500 rather than stop here as a 400.
   *
   * There is no coverUrl. A cover is set only through PATCH /me/profile/cover,
   * from a key the server re-encoded, and with forbidNonWhitelisted a body
   * that carries one here is refused.
   */
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  availableForBookings?: boolean;

  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  showStudio?: boolean;
}

export class ForgotPasswordDto {
  @IsEmail({}, { message: 'A valid email address is required' })
  @MaxLength(255)
  email!: string;
}

export class ResetPasswordDto {
  @IsString()
  @MinLength(20)
  @MaxLength(256)
  token!: string;

  // The same floor and 72-byte bcrypt ceiling as registration.
  @IsString()
  @MinLength(8, { message: 'Password must be at least 8 characters' })
  @FitsBcrypt()
  password!: string;
}

export class VerifyEmailDto {
  @IsString()
  @MinLength(20)
  @MaxLength(256)
  token!: string;
}

export class ChangePasswordDto {
  @IsString()
  @MaxLength(72)
  currentPassword!: string;

  // The same floor and 72-byte bcrypt ceiling as registration.
  @IsString()
  @MinLength(8, { message: 'Password must be at least 8 characters' })
  @FitsBcrypt()
  newPassword!: string;
}

/** The password is asked for again: a session alone must not be able to move the account's inbox. */
export class ChangeEmailDto {
  @IsString()
  @MaxLength(72)
  password!: string;

  @IsEmail({}, { message: 'A valid email address is required' })
  @MaxLength(255)
  newEmail!: string;
}

/**
 * A sign-in with Apple, as the phone hands it over.
 *
 * The token is Apple's and is checked before anything in it is believed (see
 * AppleIdentityService). The name is the phone's word, not Apple's: Apple
 * gives it to the app once, on the first sign-in, and never puts it in the
 * token. It is only ever used to name a brand-new account.
 */
export class AppleSignInDto {
  @IsString()
  @MinLength(20)
  @MaxLength(6000)
  identityToken!: string;

  /** The one-time value this sign-in began with, before hashing. */
  @IsString()
  @MinLength(16)
  @MaxLength(200)
  nonce!: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  displayName?: string;

  /** Lifts a pause of the person's own, as signing in with a password can. */
  @IsOptional()
  @IsBoolean()
  unpause?: boolean;
}

/** A sign-in with Apple begun in a browser: the web app or the desktop app. */
export class AppleWebStartDto {
  @IsIn(['web', 'desktop'])
  surface!: 'web' | 'desktop';
}

/**
 * The page that began a sign-in with Apple, back with what it was given: its
 * own secret from the start, and the code Apple's answer sent it.
 */
export class AppleWebClaimDto {
  @IsString()
  @MinLength(20)
  @MaxLength(100)
  attempt!: string;

  @IsString()
  @MinLength(20)
  @MaxLength(100)
  secret!: string;

  @IsString()
  @MinLength(20)
  @MaxLength(100)
  code!: string;

  /** Lifts a pause of the person's own, as signing in with a password can. */
  @IsOptional()
  @IsBoolean()
  unpause?: boolean;
}

/** A sign-in with Google: the web app, the desktop app, or a phone. */
export class GoogleStartDto {
  @IsIn(['web', 'desktop', 'phone'])
  surface!: 'web' | 'desktop' | 'phone';
}

/**
 * The page or app that began a sign-in with Google, back with what it was
 * given: its own secret from the start, and the code Google's answer sent it.
 */
export class GoogleClaimDto {
  @IsString()
  @MinLength(20)
  @MaxLength(100)
  attempt!: string;

  @IsString()
  @MinLength(20)
  @MaxLength(100)
  secret!: string;

  @IsString()
  @MinLength(20)
  @MaxLength(100)
  code!: string;

  /** Lifts a pause of the person's own, as signing in with a password can. */
  @IsOptional()
  @IsBoolean()
  unpause?: boolean;
}
