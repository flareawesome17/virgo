/**
 * Finds the picture to show for one camera RAW, in a worker thread of its
 * own. See raw-preview.ts.
 *
 * Every camera stores a JPEG inside its RAW files, usually the full frame,
 * rendered as the camera would have shown it. That is what is used. A file
 * without one worth showing — none, or a postage stamp — is developed instead,
 * at half size, which skips the demosaic.
 *
 * LibRaw is the WebAssembly build (@colorhythm/libraw-wasm). It is an ES
 * module and this is CommonJS, so it is loaded with a real import(), kept
 * out of TypeScript's reach so it is not turned into a require().
 */
import { parentPort, workerData } from 'node:worker_threads';

/** Below this long edge an embedded preview is a thumbnail, not a picture. */
export const MIN_PREVIEW_EDGE = 1600;

/** LibRaw's image kinds; the wrapper hands them over by name, C by number. */
const isJpeg = (type: number | string) => type === 'LIBRAW_IMAGE_JPEG' || type === 1;
const isBitmap = (type: number | string) => type === 'LIBRAW_IMAGE_BITMAP' || type === 2;

/** What the thread sends back. `turn` is the quarter turns (clockwise) still to apply. */
export type PreviewReply =
  | {
      ok: true;
      kind: 'jpeg' | 'rgb';
      data: Uint8Array;
      /** For `rgb`: the pixels' size and channels. */
      width: number;
      height: number;
      channels: number;
      turn: 0 | 1 | 2 | 3;
      /** The developed photograph's size, upright. */
      full: { width: number; height: number };
      /** The camera's clock as EXIF writes it, `YYYY:MM:DD HH:MM:SS`, or null. */
      shot: string | null;
    }
  | { ok: false; error: string };

interface Image {
  /** The wrapper's name for libraw_processed_image_t's `type`. */
  type_: number | string;
  width: number;
  height: number;
  colors: number;
  bits: number;
  data: Uint8Array;
}

interface LibRawInstance {
  status: string;
  open(buffer: Uint8Array): void;
  unpack(): void;
  unpackThumb(): void;
  dcrawMakeMemThumb(): Image;
  dcrawProcess(): void;
  dcrawMakeMemImage(): Image;
  getIWidth(): number;
  getIHeight(): number;
  getFlip(): number;
  getImgOther(): { timestamp?: number | bigint };
  /** The preview as the file describes it; a JPEG's size is only known here. */
  getThumbnail(): { twidth?: number; theight?: number };
  setHalfSize(value: number): void;
  setOutputBps(value: number): void;
  setUseCameraWb(value: number): void;
  setOutputColor(value: number): void;
  dispose(): void;
}

interface LibRawModule {
  LibRaw: { initialize(): Promise<unknown>; new (): LibRawInstance };
}

const importModule = new Function('specifier', 'return import(specifier)') as (specifier: string) => Promise<unknown>;

/** LibRaw's orientation code as clockwise quarter turns. */
export function quarterTurns(flip: number): 0 | 1 | 2 | 3 {
  if (flip === 3) return 2;
  if (flip === 5) return 3;
  if (flip === 6) return 1;
  return 0;
}

/** A Unix time from LibRaw (made with the C library's local time) as the wall clock it came from. */
export function wallClockOf(timestamp: number): string | null {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return null;
  const date = new Date(timestamp * 1000);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}:${two(date.getMonth() + 1)}:${two(date.getDate())} ${two(date.getHours())}:${two(date.getMinutes())}:${two(date.getSeconds())}`;
}

export async function previewInThisThread(source: Uint8Array): Promise<PreviewReply> {
  const { LibRaw } = (await importModule('@colorhythm/libraw-wasm')) as LibRawModule;
  await LibRaw.initialize();
  const raw = new LibRaw();
  // The constructor finishes setting up a moment after the module is ready.
  while (raw.status !== 'ready') await new Promise((resolve) => setImmediate(resolve));
  try {
    raw.open(source);
    const flip = raw.getFlip();
    const turn = quarterTurns(flip);
    const sideways = turn % 2 === 1;
    const width = raw.getIWidth();
    const height = raw.getIHeight();
    const full = sideways ? { width: height, height: width } : { width, height };
    const stamp = Number(raw.getImgOther()?.timestamp ?? 0);
    const shot = wallClockOf(stamp);

    try {
      raw.unpackThumb();
      const thumb = raw.dcrawMakeMemThumb();
      const said = raw.getThumbnail();
      const long = Math.max(thumb.width, thumb.height, said.twidth ?? 0, said.theight ?? 0);
      // A preview of no stated size is taken on trust; it is rare.
      const bigEnough = long === 0 || long >= Math.min(MIN_PREVIEW_EDGE, Math.max(full.width, full.height));
      if (bigEnough && isJpeg(thumb.type_)) {
        return { ok: true, kind: 'jpeg', data: thumb.data, width: thumb.width, height: thumb.height, channels: 3, turn, full, shot };
      }
      if (bigEnough && isBitmap(thumb.type_) && thumb.bits === 8 && (thumb.colors === 3 || thumb.colors === 1)) {
        return { ok: true, kind: 'rgb', data: thumb.data, width: thumb.width, height: thumb.height, channels: thumb.colors, turn, full, shot };
      }
    } catch {
      // No preview, or one LibRaw cannot hand over: develop instead.
    }

    // Half size is decided when the file is opened. LibRaw's defaults
    // otherwise: camera white balance, sRGB, its own brightening, 8 bits.
    raw.setHalfSize(1);
    raw.open(source);
    raw.setOutputBps(8);
    raw.setUseCameraWb(1);
    raw.setOutputColor(1);
    raw.unpack();
    raw.dcrawProcess();
    const image = raw.dcrawMakeMemImage();
    if (image.bits !== 8 || (image.colors !== 3 && image.colors !== 1)) {
      return { ok: false, error: `LibRaw developed ${image.colors} channels at ${image.bits} bits` };
    }
    // Developed pixels come out turned already.
    return { ok: true, kind: 'rgb', data: image.data, width: image.width, height: image.height, channels: image.colors, turn: 0, full, shot };
  } catch (err) {
    const code = typeof err === 'object' && err && 'code' in err ? ` (LibRaw ${String((err as { code: unknown }).code)})` : '';
    return { ok: false, error: `${err instanceof Error ? err.message : String(err)}${code}` };
  } finally {
    raw.dispose();
  }
}

if (parentPort) {
  const port = parentPort;
  const { source } = workerData as { source: Uint8Array };
  previewInThisThread(source)
    .then((reply) => {
      if (reply.ok) {
        // A view into LibRaw's memory is copied out before it is sent.
        const data = reply.data.slice();
        port.postMessage({ ...reply, data }, [data.buffer as ArrayBuffer]);
      } else {
        port.postMessage(reply);
      }
    })
    .catch((err: unknown) => {
      port.postMessage({ ok: false, error: err instanceof Error ? err.message : String(err) } satisfies PreviewReply);
    });
}
