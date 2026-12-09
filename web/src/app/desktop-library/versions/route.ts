/** A local photo's named versions (L2a), as album photos have on Virgo's server. */
import { addVersion, versionCount, versions } from '@/lib/library/catalog';
import { idFrom, jsonError, NO_STORE, refusal } from '@/lib/library/guard';
import { MAX_VERSION_NAME, MAX_VERSIONS, recipeText, toLocalVersion } from '@/lib/library/edit-wire';

export const dynamic = 'force-dynamic';

export async function GET(request: Request): Promise<Response> {
  const refused = refusal(request);
  if (refused) return refused;
  const id = idFrom(new URL(request.url).searchParams.get('id'));
  if (!id) return jsonError(400, 'Which photo?');
  return Response.json(versions(id).map(toLocalVersion), { headers: NO_STORE });
}

export async function POST(request: Request): Promise<Response> {
  const refused = refusal(request);
  if (refused) return refused;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const id = idFrom(String(body?.id));
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  const recipe = recipeText(body?.recipe);
  if (!id || !name || name.length > MAX_VERSION_NAME || recipe == null) return jsonError(400, 'That version can’t be kept.');
  if (versionCount(id) >= MAX_VERSIONS) return jsonError(409, `A photo can keep ${MAX_VERSIONS} versions. Delete one to add another.`);
  const made = addVersion(id, name, recipe);
  if (!made) return jsonError(404, 'This photo isn’t in the Library any more.');
  return Response.json(toLocalVersion(made), { headers: NO_STORE });
}
