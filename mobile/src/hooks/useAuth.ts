/**
 * useAuth Hook
 *
 * Authentication against the NestJS REST API. The public shape is unchanged
 * from the previous backend — `user`, `session`, `isAuthenticated`,
 * `isLoading`, and the `signIn` / `signUp` / `signOut` mutations — so screens
 * consuming it did not need to change.
 */

import {
  clearReminderNotifications,
  forgetMessageActions,
  knownPushToken,
  setAppBadgeCount,
} from '@/src/lib/notifications';
import { forgetPersistedCache } from '@/src/lib/queryClient';
import { forgetUploadQueue } from '@/src/lib/upload-queue-storage';
import { stopNativeUploads } from '@/src/lib/native-uploads';
import { readLastAccount } from '@/src/lib/last-account';
import { useEffect, useMemo } from 'react';
import { setAppleFinishing, setGoogleFinishing, type AppleProof } from '@/src/lib/apple-sign-in';
import {
  useIsRestoring,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import {
  ApiError,
  clearTokens,
  authApi,
  type AppleConfirmation,
  getAccessToken,
  getRefreshToken,
  hydrateTokens,
  queryKeys,
  setAuthFailureHandler,
  settleRefresh,
  type AuthUser,
  type Credentials,
  type GoogleSignInClaim,
  type SignupProfile,
  type UpdateProfileInput,
} from '@/src/api';

/**
 * How pausing or deleting proves it is the account holder: the password, or,
 * for an account that signs in with Apple, Apple asked again on this iPhone.
 */
export interface ClosingProof {
  password?: string;
  apple?: AppleConfirmation;
}

export interface User {
  id: string;
  email: string;
}

export class AuthError extends Error {
  /** HTTP status, when the failure came from the API. 0 means transport. */
  status?: number;
  /**
   * Machine-readable reason, when the API gave one. EMAIL_NOT_VERIFIED is the
   * one that matters: it needs a "confirm your email" prompt, not the generic
   * error banner.
   */
  code?: string;
  /** The address the API named, so a resend needs no second ask. */
  email?: string;
  /**
   * Kept because screens read `err.reason` first. It must stay human-readable:
   * putting the status code here made the sign-in screen display "401".
   */
  reason?: string;

  constructor(message: string, status?: number) {
    super(message);
    this.name = 'AuthError';
    this.status = status;
    this.reason = message;
  }
}

/** Kept for backwards compatibility with screens importing it. */
export const authKeys = {
  session: queryKeys.auth.session,
  user: queryKeys.auth.user,
};

/**
 * Turns a transport/API failure into a message worth showing a person.
 *
 * The API's own messages are already user-safe ("Invalid email or password",
 * "An account with that email already exists"), so they are passed through
 * rather than replaced with something vaguer.
 */
function toAuthError(err: unknown): AuthError {
  if (err instanceof ApiError) {
    if (err.isNetworkError) {
      return new AuthError(
        'Could not reach the server. Check your connection and try again.',
        0,
      );
    }
    if (err.status >= 500) {
      return new AuthError(
        'The server had a problem. Please try again in a moment.',
        err.status,
      );
    }
    const error = new AuthError(err.message, err.status);
    const body = err.body as { code?: string; email?: string } | undefined;
    if (body && typeof body === 'object') {
      error.code = body.code;
      error.email = body.email;
    }
    return error;
  }
  return new AuthError('Something went wrong. Please try again.');
}

/**
 * Everything a session leaves on the device, gone. Signing out, pausing,
 * deleting, and a session the server has stopped honouring all end here, so
 * none of them can forget a step the others remember.
 */
function forgetSession(queryClient: QueryClient) {
  queryClient.setQueryData(queryKeys.auth.session, null);
  // Drop every non-auth query: the next user must not see the previous
  // user's cached workspaces flash on screen before their own load.
  // Of the auth keys only the session (just set) and the account-free role
  // list stay: the two-factor status kept the last account's, and the next
  // person to sign in here was shown it.
  queryClient.removeQueries({
    predicate: (q) =>
      !(q.queryKey[0] === 'auth' && ['session', 'user', 'roles'].includes(String(q.queryKey[1]))),
  });
  // And the copy saved on the phone, now, not at the next throttled write:
  // an app closed before then opened on this account's screens (queryClient).
  forgetPersistedCache();
  // Its notifications' Reply and Mute would otherwise run as the next account.
  forgetMessageActions();
  // Otherwise this account's alarms keep firing on the device after it is
  // gone, including for whoever signs in next.
  void clearReminderNotifications();
  // And its unread count off the home-screen icon, for the same reason.
  void setAppBadgeCount(0);
  // Its files handed to the system stop sending, and Android's "Uploading"
  // notification goes with them. They wait in its saved queue for its next
  // sign-in here (native-uploads.ts).
  void stopNativeUploads();
}

/**
 * Takes this phone off the account that is leaving it, so its pushes stop.
 *
 * Nothing did before. A signed-out phone went on showing the account's
 * message previews on its lock screen — for good after a forced sign-out, or
 * until the next person to sign in there claimed the token.
 *
 * Best effort and capped: signing out never waits on a bad connection, and
 * a server from before the endpoint just answers 404.
 */
async function forgetThisDevice(refreshToken: string | null): Promise<void> {
  if (!refreshToken) return;
  const work = (async () => {
    const pushToken = await knownPushToken();
    if (pushToken) await authApi.forgetDevice(refreshToken, pushToken);
  })().catch(() => {});
  await Promise.race([work, new Promise((resolve) => setTimeout(resolve, 3000))]);
}

/**
 * How many mounted useAuth() calls hold the auth-failure handler.
 *
 * The client has one handler slot and about thirty screens call useAuth. Each
 * used to empty the slot when it unmounted, so backing out of any of them left
 * nobody handling a dead session: the UI stayed signed in while every request
 * failed. Every holder installs the same handler, and the slot is only emptied
 * when the last one goes — which is never while the root layout is mounted.
 */
let authFailureHolders = 0;

export function useAuth() {
  const queryClient = useQueryClient();
  // True while the persisted cache is being read off disk. Safe without a
  // PersistQueryClientProvider — it simply reports false.
  const isRestoring = useIsRestoring();

  // A 401 that survives a refresh attempt means the session is unrecoverable.
  // Handling it centrally flips the app to the signed-out UI once, instead of
  // every screen separately discovering that its queries now fail.
  useEffect(() => {
    authFailureHolders += 1;
    setAuthFailureHandler((refused) => {
      void forgetThisDevice(refused);
      forgetSession(queryClient);
    });
    return () => {
      authFailureHolders -= 1;
      if (authFailureHolders === 0) setAuthFailureHandler(null);
    };
  }, [queryClient]);

  const sessionQuery = useQuery<AuthUser | null>({
    queryKey: queryKeys.auth.session,
    queryFn: async () => {
      // Tokens live in AsyncStorage, so the first call after a cold start has
      // to read them before it can know whether a session exists.
      await hydrateTokens();
      if (!getAccessToken()) return null;

      /*
       * On a launch, open on the account this phone last knew while the
       * server is asked (lib/last-account).
       *
       * Waiting for the answer is what stranded a phone opened offline on
       * "Can't reach the server", and what held the splash for the whole
       * round trip on a slow connection, up to the 20-second timeout. Now the
       * app opens on the saved screens at once. What the server says still
       * wins: a fresh account replaces this one, a refused session signs out
       * (null, below, and forgetSession), and no answer at all leaves this
       * one standing, flagged as an error, to be asked again on reconnect.
       *
       * Marked as written at time zero, so it counts as stale from the start
       * and the reconnect refetch is not skipped as "fresh enough".
       */
      if (queryClient.getQueryData(queryKeys.auth.session) === undefined) {
        const known = await readLastAccount();
        if (known && queryClient.getQueryData(queryKeys.auth.session) === undefined) {
          queryClient.setQueryData(queryKeys.auth.session, known, { updatedAt: 0 });
        }
      }

      try {
        return await authApi.me();
      } catch (err) {
        // A definitive 401 means the stored tokens are dead -> signed out.
        if (err instanceof ApiError && err.isAuthError) return null;
        // Anything else (offline, DNS, timeout, 5xx) is NOT proof of being
        // signed out. Rethrow so the guard can show a retry instead of
        // dumping someone to the login screen over a dropped connection.
        throw err;
      }
    },
    /*
     * Forty-odd components call useAuth, and with a staleTime of 0 every one
     * of them mounting was a /auth/me round-trip — opening a screen cost two
     * or three. A minute covers a burst of navigation.
     *
     * Coming back to the app refetches regardless of age: that is when the
     * account can have changed somewhere else — an email confirmed from the
     * mail app, a plan bought on the web — and the banner or the guard should
     * know straight away, not a minute later. The session is not in the
     * persisted cache, so a cold start always asks; it only opens on the
     * saved account while it does.
     */
    staleTime: 60_000,
    refetchOnWindowFocus: 'always',
    /*
     * Fails fast offline, so the guard can say so.
     *
     * The app-wide default is 'offlineFirst', which runs the first attempt and
     * then *pauses* the retry until the device is back online. A paused query
     * is still pending and has no error, so a phone opened on a plane sat on
     * the launch spinner indefinitely — never reaching the "Can't reach the
     * server" screen that exists for exactly that case.
     *
     * 'always' never pauses, and a connection failure is not retried: the
     * answer will not change in a second, and the screen it lands on retries
     * by itself when the connection comes back (refetchOnReconnect). One retry
     * is kept for anything else — a 502 during a deploy, say.
     */
    networkMode: 'always',
    retry: (failures, err) =>
      failures < 1 && !(err instanceof ApiError && err.isNetworkError),
  });

  const authUser = sessionQuery.data ?? null;
  // The same objects until who is signed in changes. About fifty screens ask
  // this hook who that is, and each was handed a new `user` on every render:
  // anything that depended on it (an effect, a memo, a child's props) ran
  // again each time for the same person.
  const userId = authUser?.id ?? null;
  const userEmail = authUser?.email ?? null;
  const user: User | null = useMemo(
    () => (userId && userEmail !== null ? { id: userId, email: userEmail } : null),
    [userId, userEmail],
  );
  const session = useMemo(() => (authUser ? { user: authUser } : null), [authUser]);

  const signIn = useMutation({
    mutationFn: async ({
      email,
      password,
      unpause,
    }: {
      email: string;
      password: string;
      /** Lift a pause of your own on the way in. */
      unpause?: boolean;
    }) => {
      try {
        return await authApi.login(unpause ? { email, password, unpause } : { email, password });
      } catch (err) {
        throw toAuthError(err);
      }
    },
    onSuccess: (result) => {
      if (!('twoFactorRequired' in result)) {
        queryClient.setQueryData(queryKeys.auth.session, result.user);
      }
    },
  });

  const signInWithApple = useMutation({
    mutationFn: async (proof: AppleProof) => {
      try {
        return await authApi.apple(proof);
      } catch (err) {
        throw toAuthError(err);
      }
    },
    onSuccess: (result) => {
      if ('twoFactorRequired' in result) return;
      // Before the session: the signed-in layout reads this as it mounts.
      const owes =
        (result.user.roles ?? []).length + (result.user.customRoles ?? []).length === 0;
      setAppleFinishing(result.isNew && owes);
      queryClient.setQueryData(queryKeys.auth.session, result.user);
    },
  });

  /**
   * Claims the session for a sign-in Google has answered (lib/google-sign-in).
   * Like a password, it can come back as a two-step challenge, or be refused
   * for a pause until `unpause` is asked.
   */
  const signInWithGoogle = useMutation({
    mutationFn: async (claim: GoogleSignInClaim) => {
      try {
        return await authApi.claimGoogle(claim);
      } catch (err) {
        throw toAuthError(err);
      }
    },
    onSuccess: (result) => {
      if ('twoFactorRequired' in result) return;
      // Before the session: the signed-in layout reads this as it mounts.
      const owes =
        (result.user.roles ?? []).length + (result.user.customRoles ?? []).length === 0;
      setGoogleFinishing(result.isNew && owes);
      queryClient.setQueryData(queryKeys.auth.session, result.user);
    },
  });

  const completeTwoFactorSignIn = useMutation({
    mutationFn: async ({
      challengeToken,
      code,
    }: {
      challengeToken: string;
      code: string;
    }) => {
      try {
        return await authApi.completeTwoFactorLogin(challengeToken, code);
      } catch (err) {
        throw toAuthError(err);
      }
    },
    onSuccess: (result) => {
      queryClient.setQueryData(queryKeys.auth.session, result.user);
    },
  });

  const resendTwoFactorCode = useMutation({
    mutationFn: async (challengeToken: string) => {
      try {
        return await authApi.resendTwoFactorCode(challengeToken);
      } catch (err) {
        throw toAuthError(err);
      }
    },
  });

  /**
   * Takes the whole signup payload rather than picking fields out of it.
   *
   * It used to destructure four names and rebuild the object, which meant
   * every field added to the form had to be added here too or it was silently
   * dropped on the way to the API — which is exactly how displayName came to
   * be collected, validated, and thrown away.
   */
  const signUp = useMutation({
    mutationFn: async (input: Credentials & SignupProfile) => {
      try {
        return await authApi.register(input);
      } catch (err) {
        throw toAuthError(err);
      }
    },
    // No session to seed: registering no longer signs anybody in. The
    // screen sends them to check their inbox, and they sign in after
    // confirming the address.
  });

  const updateProfile = useMutation({
    mutationFn: async (input: UpdateProfileInput) => {
      try {
        return await authApi.updateMe(input);
      } catch (err) {
        throw toAuthError(err);
      }
    },
    onSuccess: (updated) => {
      // Write straight into the session cache so every screen reading `user`
      // reflects the change immediately, without a refetch round-trip.
      queryClient.setQueryData(queryKeys.auth.session, updated);
      // Name, photo, bio and studio are also what your own page and your own
      // public profile show, and those are separate queries.
      queryClient.invalidateQueries({ queryKey: queryKeys.profile.page });
      queryClient.invalidateQueries({ queryKey: queryKeys.publicProfiles.all });
      // A saved address moves you in Nearby, and is where it searches from.
      queryClient.invalidateQueries({ queryKey: ['discover'] });
    },
  });

  /** Signs every other device out; this one keeps going on the pair it is handed. */
  const changePassword = useMutation({
    mutationFn: async ({
      currentPassword,
      newPassword,
    }: {
      currentPassword: string;
      newPassword: string;
    }) => {
      try {
        return await authApi.changePassword(currentPassword, newPassword);
      } catch (err) {
        throw toAuthError(err);
      }
    },
    onSuccess: (result) => {
      queryClient.setQueryData(queryKeys.auth.session, result.user);
    },
  });

  /** Only sends a link: the session's address stays as it is until it is opened. */
  const requestEmailChange = useMutation({
    mutationFn: async ({ password, newEmail }: { password: string; newEmail: string }) => {
      try {
        return await authApi.requestEmailChange(password, newEmail);
      } catch (err) {
        throw toAuthError(err);
      }
    },
  });

  const signOut = useMutation({
    mutationFn: async () => {
      // A refresh that is out is about to replace the refresh token. Revoking
      // the one it replaces would leave the new one alive on the server, so
      // its answer is waited for, briefly (client.ts, settleRefresh).
      await settleRefresh(3000);
      // First: it needs the refresh token, which logout revokes and clears.
      await forgetThisDevice(getRefreshToken());
      await authApi.logout();
    },
    // Settled, not success. logout clears the tokens whether or not the
    // server heard it, then rethrows a network failure — so offline, the
    // tokens were gone but the UI stayed signed in until a second tap.
    onSettled: () => {
      setAppleFinishing(false);
      return forgetSession(queryClient);
    },
  });

  /**
   * Pauses the account, then signs out.
   *
   * The server revokes every refresh token, including this session's, so the
   * local sign-out is not a courtesy — the UI would otherwise sit there until
   * its access token expired and every request started failing.
   */
  const disableAccount = useMutation({
    mutationFn: ({ password, apple, days }: ClosingProof & { days: number }) =>
      apple
        ? authApi.disableAccountWithApple(apple, days)
        : authApi.disableAccount(password ?? '', days),
    onSuccess: async () => {
      // The server withholds a paused account's pushes anyway; this also
      // means coming back registers the phone afresh.
      await forgetThisDevice(getRefreshToken());
      await clearTokens();
      forgetSession(queryClient);
    },
  });

  /** Deletes the account for good, then signs out. */
  const deleteAccount = useMutation({
    mutationFn: ({ password, apple }: ClosingProof) =>
      apple ? authApi.deleteAccountWithApple(apple) : authApi.deleteAccount(password ?? ''),
    // Push tokens go with the account row. Uploads it left queued would only
    // ever fail, and a queue is kept per account, so it has to be cleared.
    onSuccess: async () => {
      if (authUser) await forgetUploadQueue(authUser.id);
      await clearTokens();
      forgetSession(queryClient);
    },
  });

  return {
    user,
    /** Kept for shape compatibility; there is no session object now. */
    session,
    isAuthenticated: !!authUser,
    /*
     * Restoring counts as loading, and leaving it out was the sign-in flash.
     *
     * The persisted cache is read from AsyncStorage on launch, and while that
     * is happening React Query holds every query paused. A paused query is
     * pending but not fetching, and v5's `isLoading` is exactly
     * `isPending && isFetching` — so it reported false with no session data
     * yet. Every guard read that as "resolved, and signed out", showed the
     * welcome screen, and corrected itself a moment later once the restore
     * finished and the session actually loaded.
     *
     * Web has no persister and so never had this window, which is why it only
     * ever showed on a phone.
     */
    isLoading: (isRestoring || sessionQuery.isPending) && !sessionQuery.isError,
    /**
     * True when the session could not be resolved for a reason other than a
     * 401 — almost always the network. Distinct from "signed out": the guard
     * offers a retry instead of redirecting to login.
     */
    isSessionError: sessionQuery.isError,
    /**
     * True while a session check is running, including a retry.
     *
     * Read through a getter on purpose. React Query redraws a component for
     * the fields of a query it has read, and reading `isFetching` here, for
     * everyone, meant every screen that asks who is signed in redrew twice
     * each time the app came back to the front and the session was checked
     * again. Only the one screen that shows the check running reads it now,
     * so only that one hears about it.
     */
    get isCheckingSession() {
      return sessionQuery.isFetching;
    },
    retrySession: sessionQuery.refetch,
    /** Full profile from /auth/me — includes displayName / avatarUrl. */
    profile: authUser,
    updateProfile,
    changePassword,
    requestEmailChange,
    disableAccount,
    deleteAccount,
    signIn,
    signInWithApple,
    signInWithGoogle,
    completeTwoFactorSignIn,
    resendTwoFactorCode,
    signUp,
    signOut,
  };
}
