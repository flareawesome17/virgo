/**
 * Looks at folders again: new photos are added, changed ones re-read, and
 * ones no longer there marked missing. Cheap when nothing changed, so the
 * page asks for it each time it opens and when a drive comes back.
 */
import { roots } from '@/lib/library/catalog';
import { scanSoon, writeSidecarsSoon } from '@/lib/library/jobs';
import { idFrom, NO_STORE, refusal } from '@/lib/library/guard';

export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  const refused = refusal(request);
  if (refused) return refused;
  const body = (await request.json().catch(() => null)) as { root?: unknown } | null;
  const one = idFrom(String(body?.root ?? ''));
  for (const r of roots()) if (!one || r.id === one) scanSoon(r.id);
  // Anything left unwritten when the app last closed.
  writeSidecarsSoon();
  return new Response(null, { status: 202, headers: NO_STORE });
}
