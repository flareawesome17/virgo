/// <reference lib="webworker" />
/**
 * Develops one camera RAW file away from the page (Phase 5b). One worker per
 * file, ended when it answers, so LibRaw's memory goes back at once.
 */
import { LibRaw } from '@colorhythm/libraw-wasm';
import { developRaw, rawProblem, type LibRawLike } from './raw';
import type { FromRawWorker, ToRawWorker } from './raw-protocol';

declare const self: DedicatedWorkerGlobalScope;

async function ready(): Promise<LibRaw> {
  await LibRaw.initialize();
  const raw = new LibRaw();
  // The constructor finishes setting up a moment after the module is ready.
  while (raw.status !== 'ready') await new Promise((resolve) => setTimeout(resolve, 0));
  return raw;
}

self.onmessage = async (event: MessageEvent<ToRawWorker>) => {
  const { bytes, options } = event.data;
  try {
    const raw = await ready();
    const out = developRaw(raw as unknown as LibRawLike, new Uint8Array(bytes), options);
    const message: FromRawWorker = { type: 'done', ...out };
    const transfer: Transferable[] = [];
    if (out.deep) transfer.push(out.deep.buffer);
    if (out.rgba) transfer.push(out.rgba.buffer);
    self.postMessage(message, transfer);
  } catch (err) {
    const message: FromRawWorker = { type: 'failed', message: rawProblem(err) };
    self.postMessage(message);
  }
};
