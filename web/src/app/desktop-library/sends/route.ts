/**
 * Send to Virgo's queue (L3), kept in the catalog so a send survives quitting
 * and going offline. The page does the work — it renders each photo and
 * uploads it, signed in as the account the send belongs to — and records each
 * step here; nothing in this route talks to Virgo.
 */
import { changeSend, createSend, removeSend, retrySendFailures, sends } from '@/lib/library/catalog';
import { jsonError, NO_STORE, refusal } from '@/lib/library/guard';
import type { NewSend, SendChange } from '@/lib/library/types';

export const dynamic = 'force-dynamic';

const MAX_PHOTOS = 50_000;

const text = (value: unknown, max = 300): string | null => (typeof value === 'string' && value.trim() && value.length <= max ? value.trim() : null);

function newSend(body: unknown): NewSend | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as Record<string, unknown>;
  const account = text(b.account, 100);
  const albumName = text(b.albumName);
  const albumId = b.albumId == null ? null : text(b.albumId, 100);
  const workspaceId = b.workspaceId == null ? null : text(b.workspaceId, 100);
  const longEdge = b.longEdge == null ? null : Number(b.longEdge);
  const quality = Number(b.quality);
  if (!account || !albumName || (b.albumId != null && !albumId)) return null;
  // A new album needs somewhere to be made.
  if (!albumId && !workspaceId) return null;
  if (longEdge !== null && !(Number.isInteger(longEdge) && longEdge >= 256 && longEdge <= 30_000)) return null;
  if (!(Number.isInteger(quality) && quality >= 1 && quality <= 100)) return null;
  if (!Array.isArray(b.photos) || !b.photos.length || b.photos.length > MAX_PHOTOS) return null;
  const photos: NewSend['photos'] = [];
  for (const p of b.photos as unknown[]) {
    const id = Number((p as { id?: unknown })?.id);
    const section = (p as { section?: unknown })?.section;
    const replaces = (p as { replaces?: unknown })?.replaces;
    if (!Number.isInteger(id) || id <= 0) return null;
    photos.push({ id, section: section == null ? null : text(section, 120), replaces: replaces == null ? null : text(replaces, 500) });
  }
  return {
    account, albumId, albumName, workspaceId,
    workspaceName: b.workspaceName == null ? null : text(b.workspaceName),
    longEdge, quality, sections: b.sections === true, photos,
  };
}

function sendId(request: Request): number | null {
  const id = Number(new URL(request.url).searchParams.get('id'));
  return Number.isInteger(id) && id > 0 ? id : null;
}

export async function GET(request: Request): Promise<Response> {
  const refused = refusal(request);
  if (refused) return refused;
  return Response.json(sends(), { headers: NO_STORE });
}

export async function POST(request: Request): Promise<Response> {
  const refused = refusal(request);
  if (refused) return refused;
  const input = newSend(await request.json().catch(() => null));
  if (!input) return jsonError(400, 'That send isn’t complete.');
  const made = createSend(input);
  if (!made) return jsonError(404, 'None of those photos are in the Library any more.');
  return Response.json(made, { status: 201, headers: NO_STORE });
}

export async function PATCH(request: Request): Promise<Response> {
  const refused = refusal(request);
  if (refused) return refused;
  const id = sendId(request);
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!id || !body) return jsonError(400, 'Change which send?');
  if (body.retry === true) {
    const retried = retrySendFailures(id);
    return retried ? Response.json(retried, { headers: NO_STORE }) : jsonError(404, 'That send isn’t there any more.');
  }
  const change: SendChange = {};
  if (typeof body.paused === 'boolean') change.paused = body.paused;
  if (body.albumId !== undefined) {
    const albumId = text(body.albumId, 100);
    if (!albumId) return jsonError(400, 'Which album?');
    change.albumId = albumId;
  }
  if (body.problem !== undefined) change.problem = body.problem === null ? null : text(body.problem, 500);
  if (body.sectionIds !== undefined) {
    const ids = body.sectionIds as Record<string, unknown>;
    if (!ids || typeof ids !== 'object' || Object.values(ids).some((v) => typeof v !== 'string')) return jsonError(400, 'Which sections?');
    change.sectionIds = ids as Record<string, string>;
  }
  const changed = changeSend(id, change);
  return changed ? Response.json(changed, { headers: NO_STORE }) : jsonError(404, 'That send isn’t there any more.');
}

export async function DELETE(request: Request): Promise<Response> {
  const refused = refusal(request);
  if (refused) return refused;
  const id = sendId(request);
  if (!id) return jsonError(400, 'Cancel which send?');
  removeSend(id);
  return new Response(null, { status: 204, headers: NO_STORE });
}
