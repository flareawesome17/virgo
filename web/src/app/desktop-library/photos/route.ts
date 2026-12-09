/**
 * The photos in a folder (or the whole library), and changes to their cull.
 * A change is saved at once; sidecars follow a second later, in a batch.
 */
import { changePhotos, photos } from '@/lib/library/catalog';
import { revision, writeSidecarsSoon } from '@/lib/library/jobs';
import { idFrom, jsonError, NO_STORE, refusal } from '@/lib/library/guard';
import { LABELS } from '@/lib/library/xmp';
import type { Flag, PhotoChange } from '@/lib/library/types';

export const dynamic = 'force-dynamic';

export async function GET(request: Request): Promise<Response> {
  const refused = refusal(request);
  if (refused) return refused;
  const root = new URL(request.url).searchParams.get('root');
  // Read before the photos, so a scan writing meanwhile shows as newer.
  const at = revision();
  return Response.json(photos(root ? idFrom(root) : null), { headers: { ...NO_STORE, 'X-Library-Revision': String(at) } });
}

export async function PATCH(request: Request): Promise<Response> {
  const refused = refusal(request);
  if (refused) return refused;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const ids = Array.isArray(body?.ids) ? body.ids.filter((id): id is number => Number.isSafeInteger(id) && id > 0) : [];
  if (!body || !ids.length || ids.length > 100_000) return jsonError(400, 'Which photos?');

  const change: PhotoChange = { ids };
  if ('flag' in body) {
    if (body.flag !== -1 && body.flag !== 0 && body.flag !== 1) return jsonError(400, 'Pick, reject or neither.');
    change.flag = body.flag as Flag;
  }
  if ('rating' in body) {
    if (!Number.isInteger(body.rating) || (body.rating as number) < 0 || (body.rating as number) > 5) {
      return jsonError(400, 'Stars go from 0 to 5.');
    }
    change.rating = body.rating as number;
  }
  if ('label' in body) {
    if (body.label !== null && !LABELS.includes(body.label as never)) return jsonError(400, 'That’s not a label.');
    change.label = body.label as string | null;
  }
  const changed = changePhotos(change);
  writeSidecarsSoon();
  return Response.json({ changed }, { headers: NO_STORE });
}
