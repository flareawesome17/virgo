/**
 * Where to go after signing in, from a `?next=` the address bar supplied.
 *
 * Only a page of this app. The old check was a pattern on the raw string —
 * a leading `/` not followed by `/` or `\` — and the URL parser does not read
 * the string the pattern read: it drops tabs and newlines anywhere in it, so
 * `?next=/%09/evil.com` passed the pattern as `/<tab>/evil.com` and was
 * followed as `//evil.com`, another site, with a fresh session behind it.
 *
 * So the address is resolved the way the router will resolve it, against this
 * origin, and kept only if it is still on this origin; what is returned is the
 * path, query and fragment of that resolved address, never the input. Control
 * characters are refused outright rather than reasoned about, and so is a
 * result that would itself read as `//host`.
 *
 * Anything refused, or absent, is `/`.
 */
export function safeNextPath(next: unknown, origin: string = currentOrigin()): string {
  if (typeof next !== 'string' || next === '') return '/';
  if (/[\u0000-\u001F\u007F]/.test(next)) return '/';
  if (!next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return '/';

  let base: URL;
  let resolved: URL;
  try {
    base = new URL(origin);
    resolved = new URL(next, base);
  } catch {
    return '/';
  }
  if (resolved.origin !== base.origin) return '/';

  const path = `${resolved.pathname}${resolved.search}${resolved.hash}`;
  // `/a/..//evil.com` resolves on this origin to the path `//evil.com`, which
  // handed to the router is another host again.
  if (!path.startsWith('/') || path.startsWith('//') || path.startsWith('/\\')) return '/';
  return path;
}

/**
 * This page's origin, or a stand-in while rendering on the server. Only the
 * comparison uses it — the answer is a path either way — so the stand-in never
 * reaches the address bar.
 */
function currentOrigin(): string {
  return typeof window === 'undefined' ? 'http://localhost' : window.location.origin;
}
