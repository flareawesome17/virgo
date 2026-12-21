import { api, sessionEnded } from '../client';
import { clearTokens, getRefreshToken, setTokens } from '../tokens';
import type {
  AppleConfirmation,
  AppleSignInResult,
  AppleWebClaim,
  AppleWebStart,
  GoogleSignInClaim,
  GoogleSignInResult,
  GoogleSignInStart,
  AuthResult,
  AuthUser,
  LoginResult,
  RegisterResult,
  UpdateProfileInput,
  TwoFactorSetup,
  TwoFactorSetupResult,
  TwoFactorStatus,
} from '../types';

export interface Credentials {
  email: string;
  password: string;
}

/**
 * Auth endpoints.
 *
 * register/login/refresh are `anonymous` — they must not carry a stale
 * Authorization header, and a 401 from them means "bad credentials", not
 * "token expired", so the refresh-retry would be wrong.
 */
/**
 * Everything signup collects beyond the credentials.
 *
 * Gathered across three steps — credentials, then what they do, then where
 * they are — and sent once at the end. The wizard is progressive disclosure
 * of a single form, not three saves: abandoning it halfway should leave no
 * half-made account behind.
 *
 * The city, province and country are required, as in RegisterDto. The street
 * is not (2026-12-18): nothing reads it, and the phone stopped asking for it
 * at sign-up. Line two and the postal code never were: plenty of Philippine
 * addresses have neither, and rejecting somebody for having no ZIP is
 * rejecting them for where they live.
 *
 * This type tightened last, after both clients had the form. A required
 * field in a shared type is a compile error in whichever client has not
 * caught up yet, which is the useful direction for that error to point.
 */
export interface SignupProfile {
  displayName?: string;
  roles: string[];
  /** Typed in, for what the list lacks. One of the two must have something. */
  customRoles?: string[];
  addressLine1?: string;
  addressLine2?: string;
  addressCity: string;
  addressProvince: string;
  addressPostal?: string;
  /** Two letters, ISO 3166-1. */
  addressCountry: string;
  /** What they trade as, if that is not their own name. */
  studioName?: string;
  /** A handle, a page or a URL — whatever they actually use. */
  socialHandle?: string;
  /**
   * Somebody else's referral code, if they were invited.
   *
   * A code that matches nobody is not an error: the account is created either
   * way and no referral is recorded. Rejecting the signup would punish the
   * wrong person for a typo, and the reward was the referrer's to lose.
   */
  referralCode?: string;
}

export const authApi = {
  /**
   * Creates the account. Does NOT sign in.
   *
   * No tokens come back and none are stored: the address has to be confirmed
   * first, and `login` refuses an unverified account. Registering used to
   * return a session, which meant the verification link was decorative —
   * anybody could use the app by typing an address they did not own.
   */
  async register(
    credentials: Credentials & SignupProfile,
  ): Promise<RegisterResult> {
    return api.post<RegisterResult>('/auth/register', {
      body: credentials,
      anonymous: true,
    });
  },

  /** The roles a sign-up may choose from, as the server defines them. */
  listRoles(): Promise<{ data: string[]; total: number }> {
    return api.get('/auth/roles', { anonymous: true });
  },

  /**
   * Starts a password reset.
   *
   * Always resolves, whether or not the address has an account — the server
   * deliberately gives the same answer either way, so the UI must not imply
   * otherwise.
   */
  forgotPassword(email: string): Promise<{ accepted: boolean; message: string }> {
    return api.post('/auth/forgot-password', { body: { email }, anonymous: true });
  },

  resetPassword(token: string, password: string): Promise<{ reset: boolean }> {
    return api.post('/auth/reset-password', {
      body: { token, password },
      anonymous: true,
    });
  },

  verifyEmail(token: string): Promise<{ verified: boolean }> {
    return api.post('/auth/verify-email', { body: { token }, anonymous: true });
  },

  /** Re-sends the confirmation link to the signed-in user's own address. */
  resendVerification(): Promise<{ accepted: boolean }> {
    return api.post('/auth/resend-verification');
  },

  /**
   * Re-sends the confirmation link to an address, with no session.
   *
   * The authenticated version above is unreachable once verification blocks
   * sign-in — which is exactly when someone needs it. Always resolves, whether
   * or not the address exists.
   */
  requestVerification(email: string): Promise<{ accepted: boolean; message: string }> {
    return api.post('/auth/request-verification', { body: { email }, anonymous: true });
  },

  /**
   * "Wrong address? Change it" before the account is confirmed: moves the same
   * account to the new address and sends the link there. The password proves
   * it is theirs; signing up again used to make a second account instead.
   */
  changeUnconfirmedEmail(
    email: string,
    password: string,
    newEmail: string,
  ): Promise<{ accepted: boolean; email: string }> {
    return api.post('/auth/change-unconfirmed-email', {
      body: { email, password, newEmail },
      anonymous: true,
    });
  },

  /** `unpause` lifts a pause of your own and signs in (the API checks it is only that). */
  async login(credentials: Credentials & { unpause?: boolean }): Promise<LoginResult> {
    const result = await api.post<LoginResult>('/auth/login', {
      body: credentials,
      anonymous: true,
    });
    if (!('twoFactorRequired' in result)) {
      await setTokens(result.accessToken, result.refreshToken);
    }
    return result;
  },

  /**
   * Signs in with a token Apple signed. `nonce` is the one-time value in the
   * clear; Apple was given its SHA-256. `displayName` only on the first
   * sign-in, which is the only time Apple passes a name on.
   */
  async apple(proof: {
    identityToken: string;
    nonce: string;
    displayName?: string;
  }): Promise<AppleSignInResult> {
    const result = await api.post<AppleSignInResult>('/auth/apple', {
      body: proof,
      anonymous: true,
    });
    if (!('twoFactorRequired' in result)) {
      await setTokens(result.accessToken, result.refreshToken);
    }
    return result;
  },

  /**
   * Whether this server signs in with Apple from a browser. The web and the
   * desktop app show the button only when it does.
   */
  appleWebAvailable(): Promise<{ available: boolean }> {
    return api.get('/auth/apple/web', { anonymous: true });
  },

  /**
   * Begins a sign-in with Apple in a browser. Send the browser to `url`;
   * keep `secret` with this page, for the claim once Apple has answered.
   */
  startAppleWeb(surface: 'web' | 'desktop'): Promise<AppleWebStart> {
    return api.post('/auth/apple/web/start', { body: { surface }, anonymous: true });
  },

  /** The session for a browser sign-in Apple has answered. */
  async claimAppleWeb(claim: AppleWebClaim): Promise<AppleSignInResult> {
    const result = await api.post<AppleSignInResult>('/auth/apple/web/claim', {
      body: claim,
      anonymous: true,
    });
    if (!('twoFactorRequired' in result)) {
      await setTokens(result.accessToken, result.refreshToken);
    }
    return result;
  },

  /**
   * Whether this server signs in with Google. The apps show the button only
   * when it does.
   */
  googleAvailable(): Promise<{ available: boolean }> {
    return api.get('/auth/google', { anonymous: true });
  },

  /**
   * Begins a sign-in with Google. Send the browser to `url`; keep `secret`
   * here, for the claim once Google has answered.
   */
  startGoogle(surface: 'web' | 'desktop' | 'phone'): Promise<GoogleSignInStart> {
    return api.post('/auth/google/start', { body: { surface }, anonymous: true });
  },

  /** The session for a sign-in Google has answered. */
  async claimGoogle(claim: GoogleSignInClaim): Promise<GoogleSignInResult> {
    const result = await api.post<GoogleSignInResult>('/auth/google/claim', {
      body: claim,
      anonymous: true,
    });
    if (!('twoFactorRequired' in result)) {
      await setTokens(result.accessToken, result.refreshToken);
    }
    return result;
  },

  async completeTwoFactorLogin(
    challengeToken: string,
    code: string,
  ): Promise<AuthResult> {
    const result = await api.post<AuthResult>('/auth/login/2fa', {
      body: { challengeToken, code },
      anonymous: true,
    });
    await setTokens(result.accessToken, result.refreshToken);
    return result;
  },

  twoFactorStatus(): Promise<TwoFactorStatus> {
    return api.get('/auth/2fa/status');
  },

  beginTwoFactorSetup(password: string): Promise<TwoFactorSetup> {
    return api.post('/auth/2fa/setup', { body: { password } });
  },

  async confirmTwoFactorSetup(
    challengeToken: string,
    code: string,
  ): Promise<TwoFactorSetupResult> {
    const result = await api.post<TwoFactorSetupResult>('/auth/2fa/confirm', {
      body: { challengeToken, code },
    });
    await setTokens(result.accessToken, result.refreshToken);
    return result;
  },

  resendTwoFactorCode(
    challengeToken: string,
  ): Promise<{ sent: true; expiresIn: '10m'; email: string }> {
    return api.post('/auth/2fa/resend', {
      body: { challengeToken },
      anonymous: true,
    });
  },

  /**
   * 'delete': the code a workspace or album delete asks for with two-factor
   * on. 'pay_details': the one adding, changing or removing a way to pay asks for.
   */
  beginTwoFactorSecurityAction(
    password: string,
    action: 'disable' | 'recovery' | 'delete' | 'pay_details',
  ): Promise<TwoFactorSetup> {
    return api.post('/auth/2fa/security-code', {
      body: { password, action },
    });
  },

  async disableTwoFactor(
    challengeToken: string,
    code: string,
  ): Promise<{ disabled: true; user: AuthUser }> {
    const result = await api.delete<{ disabled: true; user: AuthUser }>('/auth/2fa', {
      body: { challengeToken, code },
    });
    // Every session is revoked with it. Clearing the tokens alone left this
    // device's alarms and push registration behind for an account it was no
    // longer signed in to.
    const refused = getRefreshToken();
    await clearTokens();
    sessionEnded(refused);
    return result;
  },

  regenerateTwoFactorRecoveryCodes(
    challengeToken: string,
    code: string,
  ): Promise<{ recoveryCodes: string[] }> {
    return api.post('/auth/2fa/recovery-codes', {
      body: { challengeToken, code },
    });
  },

  async logout(): Promise<void> {
    const refreshToken = getRefreshToken();
    try {
      if (refreshToken) {
        await api.post<void>('/auth/logout', {
          body: { refreshToken },
          anonymous: true,
        });
      }
    } finally {
      // Local sign-out must succeed even if the server call fails; otherwise a
      // network blip would strand the user in a signed-in UI they cannot use.
      await clearTokens();
    }
  },

  /**
   * Takes this device's push token off the account it is leaving.
   *
   * By refresh token, which a forced sign-out still has even though the
   * server no longer honours it. Callers treat it as best effort: a server
   * from before the endpoint answers 404, and signing out goes ahead anyway.
   */
  forgetDevice(refreshToken: string, pushToken: string): Promise<void> {
    return api.post<void>('/auth/forget-device', {
      body: { refreshToken, pushToken },
      anonymous: true,
    });
  },

  me(): Promise<AuthUser> {
    return api.get<AuthUser>('/auth/me');
  },

  /**
   * Updates the signed-in user's own profile. The server takes the id from the
   * JWT, so there is no user id to pass. Pass `null` to clear a field.
   */
  updateMe(input: UpdateProfileInput): Promise<AuthUser> {
    return api.patch<AuthUser>('/auth/me', { body: input });
  },

  // ─── Credentials ───────────────────────────────────────────────────────────

  /**
   * Changes the password. Every other device is signed out; this one gets a
   * fresh pair, stored here, because its old refresh token was revoked too.
   *
   * A wrong current password is a 403 with code WRONG_PASSWORD, not a 401, so
   * the client does not mistake it for an expired session.
   */
  async changePassword(currentPassword: string, newPassword: string): Promise<AuthResult> {
    const result = await api.post<AuthResult>('/auth/me/password', {
      body: { currentPassword, newPassword },
    });
    await setTokens(result.accessToken, result.refreshToken);
    return result;
  },

  /**
   * Sends a confirmation link to a new address. The account keeps its current
   * address until that link is opened.
   */
  requestEmailChange(password: string, newEmail: string): Promise<{ pendingEmail: string }> {
    return api.post('/auth/me/email', { body: { password, newEmail } });
  },

  /** Redeems the link from requestEmailChange. No session needed. */
  confirmEmailChange(token: string): Promise<{ email: string }> {
    return api.post('/auth/confirm-email', { body: { token }, anonymous: true });
  },

  // ─── Closing the account ───────────────────────────────────────────────────

  /**
   * Pauses the account for a number of days.
   *
   * Every session is revoked server-side, including this one, so the caller
   * must clear its own tokens afterwards rather than waiting for the next
   * request to fail.
   */
  disableAccount(
    password: string,
    days: number,
  ): Promise<{ disabledUntil: string }> {
    return api.post('/auth/me/disable', { body: { password, days } });
  },

  /** Lifts a pause early, while a session is still valid. */
  enableAccount(): Promise<AuthUser> {
    return api.post('/auth/me/enable');
  },

  /**
   * Deletes the account, its data and its uploaded files. Irreversible.
   *
   * `confirm` is the literal word DELETE; the server rejects anything else.
   */
  deleteAccount(
    password: string,
  ): Promise<{ deleted: true; filesDeleted: number }> {
    return api.delete('/auth/me', { body: { password, confirm: 'DELETE' } });
  },

  /**
   * Pauses an account that signs in with Apple, confirmed with Apple instead
   * of a password.
   */
  disableAccountWithApple(
    apple: AppleConfirmation,
    days: number,
  ): Promise<{ disabledUntil: string }> {
    return api.post('/auth/me/disable', { body: { apple, days } });
  },

  /**
   * Deletes an account that signs in with Apple, confirmed with Apple. The
   * server also ends the account's Sign in with Apple.
   */
  deleteAccountWithApple(
    apple: AppleConfirmation,
  ): Promise<{ deleted: true; filesDeleted: number }> {
    return api.delete('/auth/me', { body: { apple, confirm: 'DELETE' } });
  },
};
