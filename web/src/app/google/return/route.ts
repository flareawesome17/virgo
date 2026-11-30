import { NextResponse, type NextRequest } from 'next/server';
import { IS_DESKTOP_SERVER, deliver, isAttemptId } from '@/lib/apple-desktop-handoff';

/**
 * Where the system browser lands after signing in with Google for the desktop
 * app. See lib/apple-desktop-handoff.ts.
 *
 * Only in the desktop app's own server: on the web there is no window
 * waiting, and the web's sign-in comes back to /google-return instead.
 */
export function GET(request: NextRequest) {
  if (!IS_DESKTOP_SERVER) return new NextResponse(null, { status: 404 });

  const params = request.nextUrl.searchParams;
  const attempt = params.get('attempt');
  const taken =
    isAttemptId(attempt) && deliver(attempt, { code: params.get('code'), error: params.get('error') });
  const done = taken && !!params.get('code');

  const title = done ? 'Back to Virgo' : 'Sign-in did not finish';
  const body = done
    ? 'You can close this tab. Virgo is signing you in.'
    : taken
      ? 'Go back to the Virgo app to see why, and to try again.'
      : 'This sign-in is not one the Virgo app is waiting for. Go back to the app and choose Continue with Google again.';

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>${title} · Virgo</title>
<style>
  :root { color-scheme: light dark; --bg: #faf7f2; --fg: #1c1917; --muted: #78716c; }
  @media (prefers-color-scheme: dark) { :root { --bg: #141210; --fg: #f5f0e8; --muted: #a8a29e; } }
  html, body { height: 100%; margin: 0; }
  body { display: grid; place-items: center; background: var(--bg); color: var(--fg);
         font: 16px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; padding: 0 16px; }
  main { max-width: 360px; text-align: center; }
  h1 { font-size: 22px; margin: 0 0 8px; letter-spacing: -0.01em; }
  p { margin: 0; color: var(--muted); }
</style>
</head>
<body><main><h1>${title}</h1><p>${body}</p></main></body>
</html>`;

  return new NextResponse(html, {
    status: done || taken ? 200 : 400,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
    },
  });
}
