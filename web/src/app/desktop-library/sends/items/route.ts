/**
 * The photos of one send (L3): the next ones to send, the ones sent, and the
 * ones that couldn't be, with what happened to each as the page reports it.
 */
import { changeSendItem, sendItems } from '@/lib/library/catalog';
import { jsonError, NO_STORE, refusal } from '@/lib/library/guard';
import type { SendItemState } from '@/lib/library/types';

export const dynamic = 'force-dynamic';

const STATES: readonly SendItemState[] = ['waiting', 'sent', 'failed', 'skipped'];

export async function GET(request: Request): Promise<Response> {
  const refused = refusal(request);
  if (refused) return refused;
  const params = new URL(request.url).searchParams;
  const send = Number(params.get('send'));
  const state = STATES.find((s) => s === params.get('state'));
  const limit = Math.min(Math.max(Number(params.get('limit')) || 50, 1), 500);
  const after = params.has('after') ? Number(params.get('after')) : -1;
  if (!Number.isInteger(send) || send <= 0 || !state || !Number.isInteger(after)) return jsonError(400, 'Which photos?');
  return Response.json(sendItems(send, state, limit, after), { headers: NO_STORE });
}

export async function PATCH(request: Request): Promise<Response> {
  const refused = refusal(request);
  if (refused) return refused;
  const b = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const sendId = Number(b?.sendId);
  const photoId = Number(b?.photoId);
  const state = STATES.find((s) => s === b?.state);
  if (!b || !Number.isInteger(sendId) || !Number.isInteger(photoId) || !state) return jsonError(400, 'Which photo?');
  const error = typeof b.error === 'string' ? b.error.slice(0, 500) : null;
  const key = typeof b.key === 'string' && b.key.length <= 500 ? b.key : null;
  const bytes = Number.isInteger(b.bytes) && Number(b.bytes) >= 0 ? Number(b.bytes) : null;
  const editAt = Number.isInteger(b.editAt) && Number(b.editAt) >= 0 ? Number(b.editAt) : null;
  const send = changeSendItem({ sendId, photoId, state, error, key, bytes, editAt });
  return send ? Response.json(send, { headers: NO_STORE }) : jsonError(404, 'That send isn’t there any more.');
}
