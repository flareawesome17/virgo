/**
 * Finding a photo's subject and sky for masks (Phase 4b), on this computer.
 *
 * The editor asks for a model's matte for the photo it has open; the answer
 * is a greyscale picture in the photograph's own coordinates, which
 * masks-raster.ts scales onto a mask's layer. Answers are kept for the last
 * few photos, so stepping back and forth doesn't find them again.
 */
import { IS_DESKTOP } from '@/lib/desktop';
import { MATTE_EDGE, MODELS, pageModelsBase, type ModelName } from './detect-models';
import { matteSize } from './detect-math';
import type { FindPhase, FromWorker, ToWorker } from './detect-protocol';
import type { MatteImage } from './masks-raster';

export type FindStatus =
  | { phase: FindPhase; loaded?: number; total?: number }
  | { phase: 'ready'; backend: 'webgpu' | 'wasm' | 'native' }
  | { phase: 'failed'; message: string };

type Listener = (model: ModelName, status: FindStatus) => void;

const KEPT = 12;

/**
 * Models that run in the desktop app's own server rather than in the page
 * (native-finder.ts): BiRefNet is too big for onnxruntime-web.
 */
const NATIVE: ReadonlySet<ModelName> = new Set(IS_DESKTOP ? ['subject'] : []);

type NativeLine =
  | { type: 'progress'; phase: FindPhase; loaded?: number; total?: number }
  | { type: 'done'; width: number; height: number; matte: string }
  | { type: 'failed'; message: string };

function fromBase64(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function canvas(width: number, height: number): OffscreenCanvas | HTMLCanvasElement {
  return typeof OffscreenCanvas !== 'undefined'
    ? new OffscreenCanvas(width, height)
    : Object.assign(document.createElement('canvas'), { width, height });
}

/** `source` drawn at `width` × `height`, as RGBA bytes. */
function pixels(source: CanvasImageSource, width: number, height: number): Uint8ClampedArray {
  const surface = canvas(width, height);
  const ctx = surface.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!ctx) throw new Error('This computer could not read the photo.');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, width, height);
  return ctx.getImageData(0, 0, width, height).data;
}

function matteImage(id: string, matte: Uint8Array, width: number, height: number): MatteImage {
  const surface = canvas(width, height);
  const ctx = surface.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!ctx) throw new Error('This computer could not draw the mask.');
  const image = ctx.createImageData(width, height);
  for (let i = 0; i < matte.length; i++) {
    const v = matte[i];
    image.data[i * 4] = v;
    image.data[i * 4 + 1] = v;
    image.data[i * 4 + 2] = v;
    image.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(image, 0, 0);
  return { id, image: surface, grey: { data: matte, width, height } };
}

class Finder {
  private worker: Worker | null = null;
  private nextId = 1;
  private waiting = new Map<number, { key: string; resolve: (m: MatteImage) => void; reject: (e: Error) => void; width: number; height: number }>();
  private kept = new Map<string, Promise<MatteImage>>();
  private listeners = new Set<Listener>();
  /** Stops the native requests in flight, when the editor closes. */
  private native = new AbortController();
  /** The last word on each model, for an editor that opens after it was said. */
  readonly status = new Map<ModelName, FindStatus>();

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private tell(model: ModelName, status: FindStatus): void {
    this.status.set(model, status);
    for (const listener of this.listeners) listener(model, status);
  }

  private start(): Worker {
    if (this.worker) return this.worker;
    const worker = new Worker(new URL('./detect.worker.ts', import.meta.url), { type: 'module', name: 'virgo-mask-finder' });
    worker.onmessage = (event: MessageEvent<FromWorker>) => this.heard(event.data);
    worker.onerror = (event) => {
      event.preventDefault();
      this.fail(new Error('The subject and sky finder stopped. Try again.'));
    };
    this.worker = worker;
    return worker;
  }

  private heard(message: FromWorker): void {
    if (message.type === 'progress') {
      this.tell(message.model, { phase: message.phase, loaded: message.loaded, total: message.total });
      return;
    }
    const job = this.waiting.get(message.id);
    if (!job) return;
    this.waiting.delete(message.id);
    if (message.type === 'failed') {
      this.kept.delete(job.key);
      this.tell(message.model, { phase: 'failed', message: message.message });
      job.reject(new Error(message.message));
      return;
    }
    this.tell(message.model, { phase: 'ready', backend: message.backend });
    try {
      job.resolve(matteImage(`${job.key}:${message.id}`, message.matte, message.width, message.height));
    } catch (err) {
      this.kept.delete(job.key);
      job.reject(err instanceof Error ? err : new Error(String(err)));
    }
  }

  private fail(error: Error): void {
    for (const job of this.waiting.values()) {
      this.kept.delete(job.key);
      job.reject(error);
    }
    this.waiting.clear();
    this.worker?.terminate();
    this.worker = null;
  }

  /** The matte `model` finds in `source`, the photo known as `photoKey`. */
  find(photoKey: string, model: ModelName, source: CanvasImageSource & { width: number; height: number }): Promise<MatteImage> {
    const key = `${photoKey}|${model}`;
    const known = this.kept.get(key);
    if (known) {
      this.kept.delete(key);
      this.kept.set(key, known);
      return known;
    }
    const out = matteSize(source.width, source.height, MATTE_EDGE);
    const promise = NATIVE.has(model) ? this.findNatively(key, model, source, out) : this.findInWorker(key, model, source, out);
    promise.catch(() => this.kept.delete(key));
    this.kept.set(key, promise);
    while (this.kept.size > KEPT) this.kept.delete(this.kept.keys().next().value!);
    return promise;
  }

  private findInWorker(
    key: string,
    model: ModelName,
    source: CanvasImageSource,
    out: { width: number; height: number },
  ): Promise<MatteImage> {
    const spec = MODELS[model];
    return new Promise<MatteImage>((resolve, reject) => {
      try {
        const worker = this.start();
        const id = this.nextId++;
        const input = pixels(source, spec.input, spec.input);
        const guide = spec.refine ? pixels(source, out.width, out.height) : undefined;
        this.waiting.set(id, { key, resolve, reject, ...out });
        const message: ToWorker = { type: 'find', id, model, base: pageModelsBase(), input, guide, out };
        worker.postMessage(message, guide ? [input.buffer, guide.buffer] : [input.buffer]);
      } catch (err) {
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  /** The desktop app's own server finds it (app/desktop-editor/subject). */
  private async findNatively(
    key: string,
    model: ModelName,
    source: CanvasImageSource,
    out: { width: number; height: number },
  ): Promise<MatteImage> {
    const side = MODELS[model].input;
    let said: Error | null = null;
    const fail = (message: string): never => {
      this.tell(model, { phase: 'failed', message });
      said = new Error(message);
      throw said;
    };

    let response: Response;
    try {
      const input = pixels(source, side, side);
      response = await fetch(`/desktop-editor/${model}?width=${out.width}&height=${out.height}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream', 'X-Virgo-Editor': '1' },
        body: new Blob([input as Uint8ClampedArray<ArrayBuffer>]),
        signal: this.native.signal,
      });
    } catch (err) {
      if (this.native.signal.aborted) throw new Error('The editor was closed.');
      return fail(err instanceof Error && err.message.includes('photo') ? err.message : 'The subject finder isn’t answering. Try again.');
    }
    if (!response.ok || !response.body) {
      const body = (await response.json().catch(() => null)) as { message?: string } | null;
      return fail(body?.message ?? 'The subject finder isn’t answering. Try again.');
    }

    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffered = '';
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (value) buffered += value;
        let newline: number;
        while ((newline = buffered.indexOf('\n')) >= 0) {
          const line = JSON.parse(buffered.slice(0, newline)) as NativeLine;
          buffered = buffered.slice(newline + 1);
          if (line.type === 'progress') {
            this.tell(model, { phase: line.phase, loaded: line.loaded, total: line.total });
          } else if (line.type === 'failed') {
            return fail(line.message);
          } else {
            this.tell(model, { phase: 'ready', backend: 'native' });
            return matteImage(`${key}:${this.nextId++}`, fromBase64(line.matte), line.width, line.height);
          }
        }
        if (done) break;
      }
    } catch {
      if (this.native.signal.aborted) throw new Error('The editor was closed.');
      if (said) throw said;
      return fail('The subject finder stopped. Try again.');
    }
    return fail('The subject finder stopped. Try again.');
  }

  /** The matte already found, if it has been. */
  has(photoKey: string, model: ModelName): boolean {
    return this.kept.has(`${photoKey}|${model}`);
  }

  /** Stops the finder and lets its models' memory go; found mattes stay. */
  release(): void {
    this.fail(new Error('The editor was closed.'));
    this.native.abort();
    this.native = new AbortController();
    this.status.clear();
  }
}

let finder: Finder | null = null;

export function maskFinder(): Finder {
  finder ??= new Finder();
  return finder;
}
