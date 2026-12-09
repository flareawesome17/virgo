import { API_BASE_URL, REQUEST_TIMEOUT_MS } from './config';
import { parseRetryAfter } from './confirm-retry';
import { ApiError, extractMessage } from './errors';
import { withoutDotSegments } from './path-segments';
import {
  adoptStoredTokens,
  clearTokens,
  getAccessToken,
  getRefreshToken,
  hydrateTokens,
  setTokens,
} from './tokens';

type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE';

export interface RequestOptions {
  body?: unknown;
  /**
   * Typed as `object` rather than Record<string, unknown> so callers can pass
   * their own param interfaces. TypeScript only gives implicit index
   * signatures to type aliases, not interfaces, so a Record type here would
   * reject every ListXxxParams interface in endpoints/.
   */
  query?: object;
  /** Skips the Authorization header and the refresh-retry. Used by auth calls. */
  anonymous?: boolean;
  signal?: AbortSignal;
  /** For the few calls that are slow by design; everything else gets REQUEST_TIMEOUT_MS. */
  timeoutMs?: number;
}

/**
 * Called when the session cannot be recovered. useAuth registers a handler that
 * clears cached queries so the app falls back to the signed-out UI, rather than
 * every screen independently discovering its queries now 401.
 *
 * It is given the refresh token the server just refused. It is no use for
 * signing in, but it still says whose session this was, which is what taking
 * the device off that account needs (authApi.forgetDevice).
 */
type AuthFailureHandler = (refusedRefreshToken: string | null) => void;
let onAuthFailure: AuthFailureHandler | null = null;

export function setAuthFailureHandler(handler: AuthFailureHandler | null): void {
  onAuthFailure = handler;
}

/**
 * For a call that ends this session on purpose — turning two-factor off
 * revokes every session, this one included. Runs the same handler as a
 * refused refresh, so the device is tidied up the same way.
 */
export function sessionEnded(refusedRefreshToken: string | null): void {
  onAuthFailure?.(refusedRefreshToken);
}

/**
 * In-flight refresh, shared across callers.
 *
 * Screens fire several queries at once, so an expired access token produces a
 * burst of simultaneous 401s. Without this, each would start its own refresh —
 * and since refresh tokens rotate, the first would consume the token and the
 * rest would fail with "invalid refresh token", logging the user out despite a
 * perfectly good session.
 */
let refreshPromise: Promise<RefreshOutcome> | null = null;

function buildUrl(path: string, query?: object): string {
  const url = `${API_BASE_URL}${withoutDotSegments(path.startsWith('/') ? path : `/${path}`)}`;
  if (!query) return url;

  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query as Record<string, unknown>)) {
    if (value === undefined || value === null || value === '') continue;
    params.append(key, String(value));
  }

  const qs = params.toString();
  return qs ? `${url}?${qs}` : url;
}

/**
 * A body that was not JSON.
 *
 * Every route this client calls answers JSON, errors included. Anything else
 * came from something in between — a Wi-Fi login page, a proxy's or
 * Cloudflare's error page — and it used to be handed back as the data: a 200
 * login page became a screen's list (and a crash on `.map`), saved to disk
 * with the rest of the cache for a day, and a 502's HTML became the text of an
 * error message.
 */
class NotJson {
  constructor(readonly text: string) {}
}

async function parseBody(response: Response): Promise<unknown> {
  if (response.status === 204) return null;
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return new NotJson(text);
  }
}

async function rawFetch(
  method: Method,
  path: string,
  options: RequestOptions,
  token: string | null,
): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? REQUEST_TIMEOUT_MS);

  // Honour a caller-supplied signal (React Query passes one on unmount) while
  // still enforcing our own timeout.
  if (options.signal) {
    if (options.signal.aborted) controller.abort();
    else options.signal.addEventListener('abort', () => controller.abort());
  }

  try {
    return await fetch(buildUrl(path, options.query), {
      method,
      headers: {
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      ...(options.body ? { body: JSON.stringify(options.body) } : {}),
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * How a refresh went.
 *
 * 'ok'          a new pair is stored.
 * 'rejected'    the server looked at the refresh token and refused it (400,
 *               401, or 403 for a suspended or unverified account): the
 *               session is over.
 * 'unreachable' no answer worth acting on — offline, a timeout, a 5xx or 429
 *               during a deploy, or a page that is not a token pair (a Wi-Fi
 *               login, a proxy's error). Nothing is known to be wrong with the
 *               tokens, so they are kept.
 *
 * Every failure used to count as 'rejected' and cleared the tokens. With a
 * 15-minute access token a refresh runs on almost every resume, so a flaky
 * connection or a deploy at the wrong moment signed people out.
 */
export type RefreshOutcome = 'ok' | 'rejected' | 'unreachable';

/** Held by whichever tab is refreshing; the others wait their turn. */
const REFRESH_LOCK = 'virgo-refresh';

/**
 * How long a tab without the lock waits, after a refusal, for another tab's
 * refresh of the same token to land in storage.
 */
const UNLOCKED_GRACE_MS = 1500;

/**
 * Refreshes the session, one tab at a time.
 *
 * Tabs share the tokens through storage, and a refresh token works once. Two
 * tabs waking together with the same expired access token both sent it; the
 * server took the first and refused the second, and the tab it refused cleared
 * storage — which signed out the tab that had just succeeded, through the
 * storage listener, and dropped its unsent chat messages with the session.
 *
 * So the refresh runs under a lock every tab on this origin shares, and the
 * first thing done inside it is to look at storage: a tab that waited behind
 * another finds the new pair already there and takes it up without asking the
 * server. Where the browser has no Web Locks (an old WebView), a refusal is
 * checked against storage after a short wait instead, which covers all but
 * the slowest race.
 */
async function refreshSession(): Promise<RefreshOutcome> {
  // The token this tab was holding when it was refused: anything else in
  // storage by the time it gets the lock came from another tab.
  const held = getRefreshToken();
  // Typed as always there; an older WebView has no `navigator.locks` at all.
  const locks: LockManager | undefined =
    typeof navigator !== 'undefined' && 'locks' in navigator ? navigator.locks : undefined;
  if (typeof locks?.request !== 'function') return refreshFrom(held, false);

  let entered = false;
  try {
    return await locks.request(REFRESH_LOCK, () => {
      entered = true;
      return refreshFrom(held, true);
    });
  } catch (err) {
    // The lock manager itself refused (a sandboxed frame, say): refresh the
    // way a single tab would. A failure inside the refresh is not that.
    if (entered) throw err;
    return refreshFrom(held, false);
  }
}

async function refreshFrom(held: string | null, serialised: boolean): Promise<RefreshOutcome> {
  if (adoptStoredTokens(held)) return 'ok';

  const refreshToken = getRefreshToken();
  if (!refreshToken) return 'rejected';

  const outcome = await postRefresh(refreshToken);
  if (outcome !== 'rejected') return outcome;

  // A refusal ends the session only if the token refused is still the one in
  // storage. If another tab has rotated it meanwhile, this tab's was simply
  // spent, and the session carries on under the new pair.
  if (adoptStoredTokens(refreshToken)) return 'ok';
  if (!serialised) {
    // Without the lock the other tab may still be waiting for its answer:
    // the server spends a token before it replies.
    await new Promise((resolve) => setTimeout(resolve, UNLOCKED_GRACE_MS));
    if (adoptStoredTokens(refreshToken)) return 'ok';
  }
  return 'rejected';
}

async function postRefresh(refreshToken: string): Promise<RefreshOutcome> {
  let response: Response;
  try {
    response = await rawFetch(
      'POST',
      '/auth/refresh',
      { body: { refreshToken } },
      null,
    );
  } catch {
    return 'unreachable';
  }
  if (response.status === 400 || response.status === 401 || response.status === 403) {
    return 'rejected';
  }
  if (!response.ok) return 'unreachable';

  let body: { accessToken?: string; refreshToken?: string } | null;
  try {
    body = (await parseBody(response)) as typeof body;
  } catch {
    return 'unreachable';
  }
  if (!body?.accessToken || !body?.refreshToken) return 'unreachable';
  await setTokens(body.accessToken, body.refreshToken);
  return 'ok';
}

function refreshOnce(): Promise<RefreshOutcome> {
  refreshPromise ??= refreshSession().finally(() => {
    refreshPromise = null;
  });
  return refreshPromise;
}

/** A refused refresh: the tokens go, and the app falls back to signed out. */
async function endRefusedSession(): Promise<void> {
  const refused = getRefreshToken();
  await clearTokens();
  onAuthFailure?.(refused);
}

/**
 * A refresh for something other than a REST call — the live socket, refused
 * because its access token had expired. Shares the in-flight refresh and the
 * lock with every request, and ends the session the same way when the server
 * refuses it.
 */
export async function renewSession(): Promise<RefreshOutcome> {
  await hydrateTokens();
  if (!getRefreshToken()) return 'rejected';
  const outcome = await refreshOnce();
  if (outcome === 'rejected') await endRefusedSession();
  return outcome;
}

/**
 * rawFetch, with a transport failure turned into an ApiError.
 *
 * fetch only rejects for transport-level failures; status 0 marks those so
 * callers can distinguish "offline" from "server said no". Both the first try
 * and the retry after a refresh go through here — the retry used to call
 * rawFetch bare, so a connection lost in between surfaced as a TypeError that
 * nothing recognised as offline.
 */
async function send(
  method: Method,
  path: string,
  options: RequestOptions,
  token: string | null,
): Promise<Response> {
  try {
    return await rawFetch(method, path, options, token);
  } catch (err) {
    const aborted = err instanceof Error && err.name === 'AbortError';
    throw new ApiError(
      0,
      aborted ? 'The request timed out.' : 'Could not reach the server.',
      err,
    );
  }
}

/**
 * Sends a request with the session's access token, refreshing it once and
 * trying again if the server says it has expired.
 */
async function sendSignedIn(method: Method, path: string, options: RequestOptions): Promise<Response> {
  // Tokens live in localStorage. On a fresh page load a route's query can fire
  // before anything has read them, which would send no Authorization header and
  // draw a 401 — clearing a session that was actually fine. hydrateTokens is
  // idempotent and resolves immediately after the first call.
  if (!options.anonymous) await hydrateTokens();

  let response = await send(
    method,
    path,
    options,
    options.anonymous ? null : getAccessToken(),
  );

  // One transparent refresh-and-retry on an expired access token.
  if (response.status === 401 && !options.anonymous && getRefreshToken()) {
    const refreshed = await refreshOnce();

    if (refreshed === 'ok') {
      response = await send(method, path, options, getAccessToken());
    } else if (refreshed === 'rejected') {
      await endRefusedSession();
      throw new ApiError(401, 'Your session has expired. Please sign in again.');
    } else {
      // Still signed in; just not reachable. Status 0 is what every caller
      // already reads as "offline" rather than "signed out".
      throw new ApiError(0, 'Could not reach the server.');
    }
  }
  return response;
}

export async function request<T>(
  method: Method,
  path: string,
  options: RequestOptions = {},
): Promise<T> {
  const response = await sendSignedIn(method, path, options);

  let body: unknown;
  try {
    body = await parseBody(response);
  } catch (err) {
    // The connection went while the body was still arriving.
    throw new ApiError(0, 'Could not reach the server.', err);
  }

  // When to ask again, if the server said: a 429 from the rate limiter always
  // does. Read here because the response goes no further than this function.
  const retryAfter = response.ok
    ? undefined
    : parseRetryAfter(response.headers.get('Retry-After'));

  if (body instanceof NotJson) {
    // A 200 that is not ours is a connection problem from where the person
    // sits — they are not reaching the server, whatever did answer.
    if (response.ok) throw new ApiError(0, 'Could not reach the server.', body.text);
    throw new ApiError(
      response.status,
      response.status >= 500
        ? 'The server had a problem. Please try again in a moment.'
        : `Request failed (${response.status})`,
      body.text,
      retryAfter,
    );
  }

  if (!response.ok) {
    throw new ApiError(
      response.status,
      extractMessage(body, `Request failed (${response.status})`),
      body,
      retryAfter,
    );
  }

  return body as T;
}

/**
 * A GET whose answer is a file rather than JSON: the photo editor reads an
 * original through the API when the bucket will not hand it to the page.
 * Errors still arrive as JSON and become the usual ApiError.
 */
export async function requestBlob(path: string, options: RequestOptions = {}): Promise<Blob> {
  const response = await sendSignedIn('GET', path, options);
  if (!response.ok) {
    let body: unknown = null;
    try {
      body = await parseBody(response);
    } catch {
      // The connection went with the error; its status says enough.
    }
    const fallback = `Request failed (${response.status})`;
    throw new ApiError(
      response.status,
      body instanceof NotJson || body === null ? fallback : extractMessage(body, fallback),
      body,
    );
  }
  try {
    return await response.blob();
  } catch (err) {
    throw new ApiError(0, 'Could not reach the server.', err);
  }
}

export const api = {
  get: <T>(path: string, options?: RequestOptions) =>
    request<T>('GET', path, options),
  post: <T>(path: string, options?: RequestOptions) =>
    request<T>('POST', path, options),
  patch: <T>(path: string, options?: RequestOptions) =>
    request<T>('PATCH', path, options),
  delete: <T>(path: string, options?: RequestOptions) =>
    request<T>('DELETE', path, options),
};
