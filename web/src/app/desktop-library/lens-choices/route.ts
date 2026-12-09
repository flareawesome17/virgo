/**
 * The lens chosen for each camera whose photos don't name their lens, kept on
 * this computer (L2a) so lens corrections work offline. The editor also tells
 * Virgo when it is online, so album photos from that camera find it too.
 */
import { lensChoices, saveLensChoice } from '@/lib/library/catalog';
import { jsonError, NO_STORE, refusal } from '@/lib/library/guard';

export const dynamic = 'force-dynamic';

export async function GET(request: Request): Promise<Response> {
  const refused = refusal(request);
  if (refused) return refused;
  return Response.json({ choices: lensChoices() }, { headers: NO_STORE });
}

export async function POST(request: Request): Promise<Response> {
  const refused = refusal(request);
  if (refused) return refused;
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const camera = typeof body?.camera === 'string' ? body.camera.slice(0, 200) : '';
  const lens = body?.lens === null ? null : typeof body?.lens === 'string' ? body.lens.slice(0, 200) : undefined;
  const focal = typeof body?.focal === 'number' && Number.isFinite(body.focal) && body.focal > 0 ? body.focal : null;
  if (!camera || lens === undefined) return jsonError(400, 'Which camera and lens?');
  saveLensChoice(camera, lens, focal);
  return Response.json({ choice: lens == null ? null : { camera, lens, focal } }, { headers: NO_STORE });
}
