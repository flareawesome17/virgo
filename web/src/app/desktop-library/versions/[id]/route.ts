/** Renaming a version, replacing its recipe, or deleting it. */
import { deleteVersion, updateVersion } from '@/lib/library/catalog';
import { idFrom, jsonError, NO_STORE, refusal } from '@/lib/library/guard';
import { MAX_VERSION_NAME, recipeText, toLocalVersion } from '@/lib/library/edit-wire';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: Params): Promise<Response> {
  const refused = refusal(request);
  if (refused) return refused;
  const id = idFrom((await params).id);
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const changes: { name?: string; recipe?: string } = {};
  if (body && 'name' in body) {
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name || name.length > MAX_VERSION_NAME) return jsonError(400, 'That name can’t be kept.');
    changes.name = name;
  }
  if (body && 'recipe' in body) {
    const recipe = recipeText(body.recipe);
    if (recipe == null) return jsonError(400, 'That version can’t be kept.');
    changes.recipe = recipe;
  }
  const changed = id ? updateVersion(id, changes) : null;
  if (!changed) return jsonError(404, 'That version is gone.');
  return Response.json(toLocalVersion(changed), { headers: NO_STORE });
}

export async function DELETE(request: Request, { params }: Params): Promise<Response> {
  const refused = refusal(request);
  if (refused) return refused;
  const id = idFrom((await params).id);
  if (id) deleteVersion(id);
  return new Response(null, { status: 204, headers: NO_STORE });
}
