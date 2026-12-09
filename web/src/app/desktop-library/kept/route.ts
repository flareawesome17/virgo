/**
 * What the editor keeps for offline (L2a): the presets as Virgo last sent
 * them, and presets made while offline, waiting to go to Virgo. Stored as the
 * page sends them; only the name and the size are checked.
 */
import { keep, kept } from '@/lib/library/catalog';
import { jsonError, NO_STORE, refusal } from '@/lib/library/guard';
import { KEPT_NAMES, type KeptName } from '@/lib/library/types';

export const dynamic = 'force-dynamic';

const MAX_BYTES = 4 * 1024 * 1024;

function nameFrom(value: string | null): KeptName | null {
  return KEPT_NAMES.find((name) => name === value) ?? null;
}

export async function GET(request: Request): Promise<Response> {
  const refused = refusal(request);
  if (refused) return refused;
  const name = nameFrom(new URL(request.url).searchParams.get('name'));
  if (!name) return jsonError(400, 'Kept what?');
  const found = kept(name);
  return Response.json(found ? { value: JSON.parse(found.value) as unknown, savedAt: found.savedAt } : null, { headers: NO_STORE });
}

export async function PUT(request: Request): Promise<Response> {
  const refused = refusal(request);
  if (refused) return refused;
  const name = nameFrom(new URL(request.url).searchParams.get('name'));
  const text = await request.text();
  if (!name) return jsonError(400, 'Kept what?');
  if (text.length > MAX_BYTES) return jsonError(413, 'That’s too much to keep.');
  try {
    JSON.parse(text);
  } catch {
    return jsonError(400, 'That can’t be kept.');
  }
  keep(name, text);
  return new Response(null, { status: 204, headers: NO_STORE });
}
