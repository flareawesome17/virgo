/**
 * A local photo's edit (L2a): read when the editor opens it, and saved as it
 * changes. Saving changes the catalog at once and the photo's sidecar a
 * second later; the RAW itself is never written to.
 *
 * POST takes many photos at once, for paste to many and sync; one photo is a
 * list of one.
 */
import { saveEdits } from '@/lib/library/catalog';
import { writeSidecarsSoon } from '@/lib/library/jobs';
import { idFrom, jsonError, NO_STORE, refusal } from '@/lib/library/guard';
import { openEdit, recipeText, toLocalEdit } from '@/lib/library/edit-wire';

export const dynamic = 'force-dynamic';

/** Photos one request may save: a whole shoot's picks. */
const MAX_ITEMS = 2_000;

export async function GET(request: Request): Promise<Response> {
  const refused = refusal(request);
  if (refused) return refused;
  const id = idFrom(new URL(request.url).searchParams.get('id'));
  const found = id ? await openEdit(id) : null;
  if (!found) return jsonError(404, 'This photo isn’t in the Library any more.');
  return Response.json(found, { headers: NO_STORE });
}

export async function POST(request: Request): Promise<Response> {
  const refused = refusal(request);
  if (refused) return refused;
  const body = (await request.json().catch(() => null)) as { items?: unknown } | null;
  const items = Array.isArray(body?.items) ? body.items : null;
  if (!items || !items.length || items.length > MAX_ITEMS) return jsonError(400, 'Which photos?');
  const parsed: { id: number; recipe: string | null }[] = [];
  for (const item of items as Record<string, unknown>[]) {
    const id = idFrom(String(item?.id));
    const recipe = recipeText(item?.recipe);
    if (!id || recipe === undefined) return jsonError(400, 'That edit can’t be kept.');
    parsed.push({ id, recipe });
  }
  const saved = saveEdits(parsed);
  writeSidecarsSoon();
  return Response.json({ saved: saved.map(toLocalEdit) }, { headers: NO_STORE });
}
