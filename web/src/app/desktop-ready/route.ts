import { NextResponse } from 'next/server';

/**
 * The desktop shell asking whether the server on 127.0.0.1:41730 is the one it
 * just started.
 *
 * The shell starts this server with a fresh random token in
 * VIRGO_DESKTOP_READY_TOKEN and points its window here only once this route
 * answers with that token. Something else that took the port first — another
 * user's process on a shared machine — cannot know it, so the window is never
 * handed to it; it would otherwise run as the app's origin, with the session
 * in its storage. Fresh on every start, so the token one server gave out says
 * nothing about the next.
 *
 * Anywhere else (web.virgo.ph, any build without the token) there is nothing
 * here.
 */
export const dynamic = 'force-dynamic';

export function GET(): NextResponse {
  const token = process.env.VIRGO_DESKTOP_READY_TOKEN;
  if (process.env.NEXT_PUBLIC_VIRGO_DESKTOP !== '1' || !token) {
    return new NextResponse(null, { status: 404 });
  }
  return new NextResponse(token, {
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}
