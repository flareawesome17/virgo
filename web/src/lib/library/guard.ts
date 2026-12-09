/**
 * Who may ask the app's local server about the Library: the app's own page,
 * and nothing else.
 *
 * The server listens on 127.0.0.1, which any web page in the user's browser
 * can send requests to, and these routes read the user's photo folders. As for
 * the editor's subject route (app/desktop-editor/subject):
 * - JSON calls carry X-Virgo-Library, which turns a request from another
 *   origin into a CORS preflight that nothing here answers, so the browser
 *   never sends it;
 * - Sec-Fetch-Site refuses a cross-site request outright, which is what
 *   guards the image routes, whose <img> requests cannot carry a header;
 * - the Host check refuses a name that merely resolves to 127.0.0.1 (DNS
 *   rebinding), which would otherwise count as same-origin.
 *
 * Anywhere but the desktop build there is nothing here.
 */
const LOCAL_HOST = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/;

export const NO_STORE = { 'Cache-Control': 'no-store' };

export function jsonError(status: number, message: string): Response {
  return Response.json({ message }, { status, headers: NO_STORE });
}

export function refusal(request: Request, { image = false } = {}): Response | null {
  if (process.env.NEXT_PUBLIC_VIRGO_DESKTOP !== '1') return new Response(null, { status: 404 });
  const headers = request.headers;
  const site = headers.get('sec-fetch-site');
  if ((site && site !== 'same-origin') || !LOCAL_HOST.test(headers.get('host') ?? '')) {
    return jsonError(403, 'Not from this app.');
  }
  if (!image && headers.get('x-virgo-library') !== '1') return jsonError(403, 'Not from this app.');
  return null;
}

/** A positive whole number from a route parameter, or null. */
export function idFrom(value: string | null | undefined): number | null {
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}
