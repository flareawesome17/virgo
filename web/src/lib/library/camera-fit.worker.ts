/**
 * Fits Camera Matching for one camera (photo-edit/camera-match.ts), off the
 * page's thread: each sampled RAW developed plain at a small size by the
 * desktop app's decoder, beside the JPEG its camera put inside it, then the
 * fit, which is kept in the catalog. The page only hears progress.
 */
import { MIN_PHOTOS, fitCamera, pairUp, type CameraFit, type Pair, type Rgb } from '@/lib/photo-edit/camera-match';
import { cameraKey } from '@/lib/photo-edit/lens';
import { RAW_LIFT_EV, type DevelopedHeader } from '@/lib/photo-edit/raw';

export interface FitJob {
  /** The camera as the Library names it. */
  name: string;
  ids: number[];
}

export type FitReply =
  | { kind: 'progress'; done: number }
  | { kind: 'done'; fit: CameraFit }
  | { kind: 'failed'; message: string };

const HEADERS = { 'X-Virgo-Library': '1' };
/** The decoder's long edge for a fit: the fit itself works at FIT_EDGE, this leaves room to average down. */
const DEVELOP_EDGE = 768;
const LIFT = 2 ** RAW_LIFT_EV;

const reply = (message: FitReply) => (self as unknown as Worker).postMessage(message);

const SRGB = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const v = i / 255;
  SRGB[i] = v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}

/** The plain develop, linear, its sensor white at 2 as the editor draws it, and the decoder's camera. */
async function plainOf(id: number): Promise<{ rgb: Rgb; camera: string | null }> {
  const response = await fetch(`/desktop-editor/develop?id=${id}&half=1&edge=${DEVELOP_EDGE}`, { headers: HEADERS, cache: 'no-store' });
  if (!response.ok) throw new Error('not decoded');
  const header = JSON.parse(decodeURIComponent(response.headers.get('X-Virgo-Raw') ?? '')) as DevelopedHeader;
  const words = new Uint16Array(await response.arrayBuffer());
  const { width, height, colors } = header;
  if (words.length !== width * height * colors) throw new Error('short');
  const data = new Float32Array(width * height * 3);
  for (let i = 0; i < width * height; i++) {
    for (let c = 0; c < 3; c++) data[i * 3 + c] = (words[i * colors + (colors === 3 ? c : 0)] / 65535) * LIFT;
  }
  return { rgb: { data, width, height }, camera: header.camera ? cameraKey(header.camera) : null };
}

/** The camera's own JPEG of the photo, upright, linear sRGB. */
async function jpegOf(id: number, edge: number): Promise<Rgb> {
  const response = await fetch(`/desktop-library/preview/${id}`, { headers: HEADERS });
  if (!response.ok) throw new Error('no preview');
  const blob = await response.blob();
  const probe = await createImageBitmap(blob);
  const scale = Math.min(1, edge / Math.max(probe.width, probe.height));
  const width = Math.max(1, Math.round(probe.width * scale));
  const height = Math.max(1, Math.round(probe.height * scale));
  probe.close();
  const bitmap = await createImageBitmap(blob, { resizeWidth: width, resizeHeight: height, resizeQuality: 'high' });
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('no canvas');
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  const pixels = context.getImageData(0, 0, width, height).data;
  const data = new Float32Array(width * height * 3);
  for (let i = 0; i < width * height; i++) {
    data[i * 3] = SRGB[pixels[i * 4]];
    data[i * 3 + 1] = SRGB[pixels[i * 4 + 1]];
    data[i * 3 + 2] = SRGB[pixels[i * 4 + 2]];
  }
  return { data, width, height };
}

self.onmessage = async (event: MessageEvent<FitJob>) => {
  const { name, ids } = event.data;
  try {
    const pairs: Pair[] = [];
    const keys = new Map<string, number>();
    let next = 0;
    let finished = 0;
    // Two at a time, as the decoder runs two photos side by side.
    const one = async () => {
      while (next < ids.length) {
        const id = ids[next++];
        try {
          const plain = await plainOf(id);
          const jpeg = await jpegOf(id, DEVELOP_EDGE);
          const pair = pairUp(id, plain.rgb, jpeg);
          if (pair) {
            pairs.push(pair);
            if (plain.camera) keys.set(plain.camera, (keys.get(plain.camera) ?? 0) + 1);
          }
        } catch {
          // A photo that won't open (a drive pulled) is left out.
        }
        finished++;
        reply({ kind: 'progress', done: (0.6 * finished) / ids.length });
      }
    };
    await Promise.all([one(), one()]);
    const key = [...keys].sort((a, b) => b[1] - a[1])[0]?.[0];
    if (!key || pairs.length < MIN_PHOTOS) {
      reply({ kind: 'failed', message: `Only ${pairs.length} of ${ids.length} photos from the ${name} could be compared with their camera’s JPEG.` });
      return;
    }
    pairs.sort((a, b) => a.id - b.id);
    const fit = fitCamera({ key, name }, '', pairs, { onProgress: (done) => reply({ kind: 'progress', done: 0.6 + 0.38 * done }) });
    const saved = await fetch('/desktop-library/camera-fits', {
      method: 'POST',
      headers: { ...HEADERS, 'Content-Type': 'application/json' },
      body: JSON.stringify(fit),
      cache: 'no-store',
    });
    if (!saved.ok) throw new Error('The fit couldn’t be kept.');
    reply({ kind: 'done', fit });
  } catch (err) {
    reply({ kind: 'failed', message: err instanceof Error ? err.message : 'Camera Matching couldn’t be fitted.' });
  }
};
