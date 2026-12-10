/**
 * Camera Matching's fits (photo-edit/camera-match.ts), kept on this computer:
 * one a camera, made from the camera's own JPEGs in the Library. GET also
 * says which cameras the Library has RAWs from, and which photos to fit each
 * from; the fitting runs on the page, which POSTs what it made.
 */
import { cameraFits, camerasToFit, saveCameraFit } from '@/lib/library/catalog';
import { jsonError, NO_STORE, refusal } from '@/lib/library/guard';
import { FIT_TONE, MAX_PHOTOS } from '@/lib/photo-edit/camera-match';

export const dynamic = 'force-dynamic';

export async function GET(request: Request): Promise<Response> {
  const refused = refusal(request);
  if (refused) return refused;
  return Response.json({ fits: cameraFits(), cameras: camerasToFit(MAX_PHOTOS) }, { headers: NO_STORE });
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** A fit as camera-match.ts makes it, or null: the editor draws it, so nothing else is kept. */
function readFit(body: unknown): Record<string, unknown> | null {
  if (!body || typeof body !== 'object') return null;
  const f = body as Record<string, unknown>;
  const dims = f.dims;
  if (!Array.isArray(dims) || dims.length !== 3 || !dims.every((d) => Number.isInteger(d) && d >= 2 && d <= 64)) return null;
  const cells = (dims as number[]).reduce((a, b) => a * b, 1);
  const ok =
    typeof f.camera === 'string' && f.camera.length > 0 && f.camera.length <= 200 &&
    typeof f.name === 'string' && f.name.length <= 200 &&
    typeof f.style === 'string' && f.style.length <= 100 &&
    Number.isInteger(f.v) &&
    Array.isArray(f.tone) && f.tone.length === FIT_TONE.knots && f.tone.every(finite) &&
    Array.isArray(f.toneEnds) && f.toneEnds.length === 2 && f.toneEnds.every(finite) &&
    Array.isArray(f.table) && f.table.length === cells * 3 && f.table.every(finite) &&
    Number.isInteger(f.photos) && finite(f.deltaE) &&
    Array.isArray(f.dropped) && typeof f.fittedAt === 'string';
  if (!ok) return null;
  return {
    v: f.v, camera: f.camera, name: f.name, style: f.style, tone: f.tone, toneEnds: f.toneEnds, dims, table: f.table,
    photos: f.photos, deltaE: f.deltaE, dropped: (f.dropped as unknown[]).slice(0, 200), fittedAt: f.fittedAt,
  };
}

export async function POST(request: Request): Promise<Response> {
  const refused = refusal(request);
  if (refused) return refused;
  const fit = readFit(await request.json().catch(() => null));
  if (!fit) return jsonError(400, 'That isn’t a camera fit Virgo can draw.');
  saveCameraFit(fit.camera as string, fit.style as string, JSON.stringify(fit));
  return Response.json({ fit }, { headers: NO_STORE });
}
