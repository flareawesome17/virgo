/**
 * The round trip (L4): the albums photos were sent to from this computer,
 * how each is kept, the client's picks there as the page last read them from
 * Virgo, and the updates and "kept in step" rounds that add to the queue.
 * Like the send queue, nothing here talks to Virgo: the page does, signed in.
 */
import {
  changeVirgoAlbum, queueUpdates, removedFromAlbum, setClientPicks, stepAlbum, virgoAlbums,
} from '@/lib/library/catalog';
import { jsonError, NO_STORE, refusal } from '@/lib/library/guard';
import type { VirgoAlbumChange } from '@/lib/library/types';

export const dynamic = 'force-dynamic';

const MAX_KEYS = 50_000;

const text = (value: unknown, max = 100): string | null => (typeof value === 'string' && value.trim() && value.length <= max ? value.trim() : null);

export async function GET(request: Request): Promise<Response> {
  const refused = refusal(request);
  if (refused) return refused;
  const account = text(new URL(request.url).searchParams.get('account'));
  if (!account) return jsonError(400, 'Whose albums?');
  return Response.json(virgoAlbums(account), { headers: NO_STORE });
}

export async function PATCH(request: Request): Promise<Response> {
  const refused = refusal(request);
  if (refused) return refused;
  const b = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const account = text(b?.account);
  const albumId = text(b?.albumId);
  if (!b || !account || !albumId) return jsonError(400, 'Which album?');
  const change: VirgoAlbumChange = {};
  for (const field of ['keepInStep', 'askFirst', 'rejectRemoves', 'picksBack', 'gone'] as const) {
    if (typeof b[field] === 'boolean') change[field] = b[field] as boolean;
  }
  const album = changeVirgoAlbum(account, albumId, change);
  return album ? Response.json(album, { headers: NO_STORE }) : jsonError(404, 'Nothing was sent to that album from here.');
}

export async function POST(request: Request): Promise<Response> {
  const refused = refusal(request);
  if (refused) return refused;
  const b = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const account = text(b?.account);
  const albumId = text(b?.albumId);
  if (!b || !account || !albumId) return jsonError(400, 'Which album?');
  switch (b.action) {
    case 'picks': {
      const keys = Array.isArray(b.keys) ? b.keys.filter((k): k is string => typeof k === 'string' && k.length <= 500) : null;
      if (!keys || keys.length > MAX_KEYS) return jsonError(400, 'Which picks?');
      return Response.json({ picked: setClientPicks(account, albumId, keys) }, { headers: NO_STORE });
    }
    case 'update': {
      const ids = Array.isArray(b.photoIds) ? b.photoIds.map(Number).filter((n) => Number.isInteger(n) && n > 0) : undefined;
      return Response.json({ queued: queueUpdates(account, albumId, ids) }, { headers: NO_STORE });
    }
    case 'step':
      return Response.json(stepAlbum(account, albumId), { headers: NO_STORE });
    case 'removed': {
      const ids = Array.isArray(b.photoIds) ? b.photoIds.map(Number).filter((n) => Number.isInteger(n) && n > 0) : [];
      removedFromAlbum(account, albumId, ids);
      return Response.json({ removed: ids.length }, { headers: NO_STORE });
    }
    default:
      return jsonError(400, 'Do what with the album?');
  }
}
