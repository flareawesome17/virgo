import { NextResponse, type NextRequest } from 'next/server';
import { IS_DESKTOP_SERVER, collect, forget, isAttemptId } from '@/lib/apple-desktop-handoff';

/**
 * The desktop app's window, asking its own server whether Google has answered
 * the sign-in it started. See lib/apple-desktop-handoff.ts.
 *
 * The window's own requests only: a page anywhere else that guessed the
 * address is refused by the browser's fetch metadata, and could not read the
 * answer across origins in any case.
 */
function refused(request: NextRequest): NextResponse | null {
  if (!IS_DESKTOP_SERVER) return new NextResponse(null, { status: 404 });
  const site = request.headers.get('sec-fetch-site');
  if (site && site !== 'same-origin') return new NextResponse(null, { status: 403 });
  return null;
}

const NO_STORE = { 'Cache-Control': 'no-store' };

export function GET(request: NextRequest) {
  const no = refused(request);
  if (no) return no;
  const attempt = request.nextUrl.searchParams.get('attempt');
  if (!isAttemptId(attempt)) return new NextResponse(null, { status: 400 });
  const answer = collect(attempt);
  if (!answer) return NextResponse.json({ error: 'busy' }, { status: 429, headers: NO_STORE });
  return NextResponse.json(answer, { headers: NO_STORE });
}

export function DELETE(request: NextRequest) {
  const no = refused(request);
  if (no) return no;
  const attempt = request.nextUrl.searchParams.get('attempt');
  if (isAttemptId(attempt)) forget(attempt);
  return new NextResponse(null, { status: 204, headers: NO_STORE });
}
