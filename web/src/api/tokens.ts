/**
 * Token storage.
 *
 * localStorage, which is the browser's equivalent of the AsyncStorage the
 * mobile app uses — and carries the same caveat: it is readable by any script
 * running on this origin, so an XSS hole is a session compromise. The API's
 * short access-token lifetime and rotating refresh tokens limit the blast
 * radius; httpOnly cookies would remove it entirely and are the upgrade path.
 *
 * The keys deliberately match mobile's, so the two clients read the same shape
 * and a session seeded by one is legible to the other during development.
 */
const ACCESS_KEY = 'virgo.auth.accessToken';
const REFRESH_KEY = 'virgo.auth.refreshToken';

/**
 * Cached in memory so the request path does not touch storage on every call.
 * Storage stays the source of truth across reloads.
 */
let accessToken: string | null = null;
let refreshToken: string | null = null;
let hydrated = false;
/**
 * Whether this tab's session was ended by another tab clearing storage,
 * rather than by anything this tab did. Reset by the next sign-in.
 */
let clearedElsewhere = false;

/**
 * Async to match the mobile client's signature, so `client.ts` ports across
 * unchanged. It resolves synchronously here.
 */
export async function hydrateTokens(): Promise<void> {
  if (hydrated) return;
  try {
    accessToken = localStorage.getItem(ACCESS_KEY);
    refreshToken = localStorage.getItem(REFRESH_KEY);
  } catch {
    // Private browsing and blocked storage both throw rather than returning
    // null. An in-memory session still works for this tab.
    accessToken = null;
    refreshToken = null;
  }
  hydrated = true;
}

export function getAccessToken(): string | null {
  return accessToken;
}

export function getRefreshToken(): string | null {
  return refreshToken;
}

export async function setTokens(access: string, refresh: string): Promise<void> {
  accessToken = access;
  refreshToken = refresh;
  hydrated = true;
  clearedElsewhere = false;
  try {
    localStorage.setItem(ACCESS_KEY, access);
    localStorage.setItem(REFRESH_KEY, refresh);
  } catch {
    // Keep the in-memory pair: the session survives until the tab closes.
  }
}

export async function clearTokens(): Promise<void> {
  accessToken = null;
  refreshToken = null;
  clearedElsewhere = false;
  try {
    localStorage.removeItem(ACCESS_KEY);
    localStorage.removeItem(REFRESH_KEY);
  } catch {
    // Nothing to clear if storage was never writable.
  }
}

/**
 * Takes up the pair another tab stored, if the stored refresh token is no
 * longer `stale` — the one this tab was holding when it was refused.
 *
 * Tabs share one session. Refresh tokens rotate, so when two tabs wake with
 * the same expired access token only one refresh can win; the other's token
 * has been spent by then, and its 401 says nothing about the session. The
 * winner's new pair is in storage, so the loser reads it from there instead of
 * signing out. Memory only: storage already holds it.
 *
 * False when storage holds no complete pair, holds the same token, or cannot
 * be read.
 */
export function adoptStoredTokens(stale: string | null): boolean {
  let access: string | null;
  let refresh: string | null;
  try {
    access = localStorage.getItem(ACCESS_KEY);
    refresh = localStorage.getItem(REFRESH_KEY);
  } catch {
    return false;
  }
  if (!access || !refresh || refresh === stale) return false;
  accessToken = access;
  refreshToken = refresh;
  hydrated = true;
  return true;
}

/**
 * True while this tab is signed out only because another tab cleared the
 * tokens. That tab tidies up after its own sign-out; this one should not
 * delete what is stored for the account — an older tab that lost a refresh
 * race still clears storage, and the unsent chat messages saved there are not
 * this tab's to throw away.
 */
export function wasSignedOutInAnotherTab(): boolean {
  return clearedElsewhere;
}

/**
 * Signing out in one tab should sign out the others.
 *
 * A browser-only concern with no mobile equivalent: two tabs share an origin
 * and its storage, so without this a second tab keeps a token the user has
 * revoked and carries on as if signed in.
 */
export function watchTokensAcrossTabs(onCleared: () => void): () => void {
  const handle = (event: StorageEvent) => {
    if (event.key !== ACCESS_KEY && event.key !== REFRESH_KEY) return;
    if (event.newValue === null) {
      accessToken = null;
      refreshToken = null;
      clearedElsewhere = true;
      onCleared();
      return;
    }
    // Signed in elsewhere, or refreshed — adopt the new pair rather than
    // sending a token this tab has already had rotated out from under it.
    if (event.key === ACCESS_KEY) accessToken = event.newValue;
    if (event.key === REFRESH_KEY) refreshToken = event.newValue;
  };

  window.addEventListener('storage', handle);
  return () => window.removeEventListener('storage', handle);
}
