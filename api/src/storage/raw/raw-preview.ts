import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import sharp from 'sharp';
import { Semaphore } from '../semaphore';
import type { PreviewReply } from './raw-preview.worker';

/**
 * A camera RAW's picture, upright, as a JPEG every derivative can be made
 * from — thumbnail, display copies, blur, a showcase's copies.
 *
 * sharp cannot be handed a RAW. It reads many of them without complaint,
 * because CR2, NEF, ARW, DNG and PEF are TIFFs on the outside, and what it
 * reads is the first picture in the file: often a 160 px preview. That is a
 * thumbnail that "worked" and a photograph recorded at 160 × 120.
 */
export interface RawStill {
  jpeg: Buffer;
  /** The JPEG's size, upright. */
  width: number;
  height: number;
  /** The developed photograph's size, upright: what the row records. */
  full: { width: number; height: number };
  /** The camera's clock as EXIF writes it, or null. */
  shot: string | null;
}

/** Past this a RAW is not read at all (thumbnails.service's MAX_SOURCE_BYTES is for everything else). */
export const MAX_RAW_SOURCE_BYTES = 150 * 1024 * 1024;

/**
 * Long enough for a half-size develop of a medium-format file in
 * WebAssembly; an embedded JPEG takes well under a second.
 */
export const RAW_DECODE_TIMEOUT_MS = 120_000;

/**
 * One at a time across the process: each holds the file twice (here and in
 * the thread) and LibRaw's own memory besides.
 */
const rawDecodes = new Semaphore(1);

/** The worker's file beside this one; see heic-decoder.ts for why two forms. */
function workerEntry(): { file: string; execArgv?: string[] } {
  if (__filename.endsWith('.ts')) {
    return {
      file: join(__dirname, 'raw-preview.worker.ts'),
      execArgv: ['--require', 'ts-node/register/transpile-only'],
    };
  }
  return { file: join(__dirname, 'raw-preview.worker.js') };
}

function previewInThread(source: Buffer, timeoutMs: number): Promise<Extract<PreviewReply, { ok: true }>> {
  const { file, execArgv } = workerEntry();
  return new Promise((resolve, reject) => {
    const worker = new Worker(file, { workerData: { source: new Uint8Array(source) }, execArgv });
    let settled = false;
    const finish = (outcome: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      outcome();
      // Ended either way, so LibRaw's memory goes with it.
      void worker.terminate();
    };
    const timer = setTimeout(() => {
      finish(() => reject(new Error(`RAW preview took longer than ${Math.round(timeoutMs / 1000)} s`)));
    }, timeoutMs);
    worker.once('message', (reply: PreviewReply) => {
      finish(() => (reply.ok ? resolve(reply) : reject(new Error(`LibRaw could not read it: ${reply.error}`))));
    });
    worker.once('error', (err) => finish(() => reject(err)));
    worker.once('exit', (code) => {
      finish(() => reject(new Error(`The RAW reader stopped (exit ${code}) before it answered`)));
    });
  });
}

/** The picture to show for `source`, a camera RAW. Rejects when LibRaw cannot read it. */
export function rawStill(source: Buffer, timeoutMs: number = RAW_DECODE_TIMEOUT_MS): Promise<RawStill> {
  return rawDecodes.run(async () => {
    const reply = await previewInThread(source, timeoutMs);
    const data = Buffer.from(reply.data.buffer, reply.data.byteOffset, reply.data.byteLength);
    // A preview JPEG goes to plain pixels first. LibRaw's orientation is the
    // camera's word, and sharp applies a JPEG's own EXIF turn even under an
    // explicit angle — twice turned, for a camera that tags its preview too.
    const pixels =
      reply.kind === 'jpeg'
        ? await sharp(data, { failOn: 'none' }).raw().toBuffer({ resolveWithObject: true })
        : { data, info: { width: reply.width, height: reply.height, channels: reply.channels } };
    // The copy carries no orientation of its own, so nothing downstream
    // turns it a second time.
    const { data: jpeg, info } = await sharp(pixels.data, {
      raw: {
        width: pixels.info.width,
        height: pixels.info.height,
        channels: pixels.info.channels as 1 | 2 | 3 | 4,
      },
    })
      .rotate(reply.turn * 90)
      .jpeg({ quality: 92, chromaSubsampling: '4:4:4' })
      .toBuffer({ resolveWithObject: true });
    return { jpeg, width: info.width, height: info.height, full: reply.full, shot: reply.shot };
  });
}
