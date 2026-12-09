/**
 * Which of these photos have an edit, for the editor's filmstrip and for
 * paste to many, which pastes onto what each photo already has.
 */
import { edits } from '@/lib/library/catalog';
import { jsonError, NO_STORE, refusal } from '@/lib/library/guard';
import { idsFrom, toLocalEdit } from '@/lib/library/edit-wire';

export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  const refused = refusal(request);
  if (refused) return refused;
  const body = (await request.json().catch(() => null)) as { ids?: unknown } | null;
  const ids = idsFrom(body?.ids, 100_000);
  if (!ids) return jsonError(400, 'Which photos?');
  return Response.json(edits(ids).map(toLocalEdit), { headers: NO_STORE });
}
