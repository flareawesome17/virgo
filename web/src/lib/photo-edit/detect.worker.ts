/// <reference lib="webworker" />
/**
 * Finds a photo's subject or sky, away from the page so the editor keeps
 * moving (Phase 4b). The model comes down once, is checked against its
 * SHA-256 and kept in the Cache API; onnxruntime-web runs it on the graphics
 * card through WebGPU where it can, and on the processor where it cannot.
 */
import type * as Ort from 'onnxruntime-web';
import { finishMatte, hex, toTensor } from './detect-math';
import { CACHE_NAME, MODELS, RUNTIME, RUNTIME_DIR, type ModelName, type ModelSpec } from './detect-models';
import type { FromWorker, ToWorker } from './detect-protocol';

declare const self: DedicatedWorkerGlobalScope;

type Backend = 'webgpu' | 'wasm';
interface Loaded {
  session: Ort.InferenceSession;
  backend: Backend;
}

let runtime: Promise<typeof Ort> | null = null;
const sessions = new Map<ModelName, Promise<Loaded>>();

function post(message: FromWorker, transfer: Transferable[] = []): void {
  self.postMessage(message, transfer);
}

function loadRuntime(base: string): Promise<typeof Ort> {
  runtime ??= (async () => {
    const url = `${base}/${RUNTIME_DIR}/${RUNTIME.script}`;
    const ort = (await import(/* webpackIgnore: true */ url)) as typeof Ort;
    // Only the .wasm: a folder here would make the bundle fetch the loader it already carries.
    ort.env.wasm.wasmPaths = { wasm: `${base}/${RUNTIME_DIR}/${RUNTIME.wasm}` };
    // Threads need a cross-origin-isolated page, which this app is not.
    ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
    ort.env.logLevel = 'error';
    return ort;
  })().catch((err: unknown) => {
    runtime = null;
    // "Failed to fetch dynamically imported module: https://…" says nothing to a photographer.
    if (err instanceof Error && /dynamically imported module|importing a module script failed/i.test(err.message)) {
      throw new Error('The sky finder needs one download. Connect to the internet and try again; after that it works offline.');
    }
    throw err;
  });
  return runtime;
}

async function download(base: string, name: ModelName, spec: ModelSpec): Promise<Uint8Array> {
  const url = `${base}/${spec.file}`;
  // The desktop app's own server keeps it on disk already: a second copy in
  // the browser's cache would only take the space twice.
  const local = new URL(url, self.location.href).origin === self.location.origin;
  const cache = 'caches' in self && !local ? await caches.open(CACHE_NAME).catch(() => null) : null;
  const kept = await cache?.match(url).catch(() => undefined);
  if (kept) {
    const bytes = new Uint8Array(await kept.arrayBuffer());
    if (bytes.byteLength === spec.bytes) return bytes;
    await cache?.delete(url);
  }
  const response = await fetch(url, { mode: 'cors', credentials: 'omit' });
  if (!response.ok || !response.body) {
    // The desktop app's server says why (offline, say) in a sentence of its own.
    const said = local ? ((await response.json().catch(() => null)) as { message?: string } | null)?.message : null;
    throw new Error(said ?? `The ${spec.label} finder couldn’t be downloaded (${response.status}).`);
  }
  const bytes = new Uint8Array(spec.bytes);
  const reader = response.body.getReader();
  let at = 0;
  let told = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (at + value.byteLength > spec.bytes) throw new Error(`The ${spec.label} finder downloaded wrong. Try again.`);
    bytes.set(value, at);
    at += value.byteLength;
    if (at - told > 1_000_000 || at === spec.bytes) {
      told = at;
      post({ type: 'progress', model: name, phase: 'download', loaded: at, total: spec.bytes });
    }
  }
  if (at !== spec.bytes) throw new Error(`The ${spec.label} finder’s download stopped early. Try again.`);
  post({ type: 'progress', model: name, phase: 'check', loaded: at, total: spec.bytes });
  const sum = hex(await crypto.subtle.digest('SHA-256', bytes));
  if (sum !== spec.sha256) throw new Error(`The ${spec.label} finder downloaded damaged. Try again.`);
  // Kept for next time. A full disk only means downloading it again.
  await cache?.put(url, new Response(bytes.slice(), { headers: { 'Content-Type': 'application/octet-stream' } })).catch(() => {});
  return bytes;
}

async function hasGpu(): Promise<boolean> {
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
  if (!gpu) return false;
  try {
    return !!(await gpu.requestAdapter());
  } catch {
    return false;
  }
}

function loadSession(base: string, name: ModelName): Promise<Loaded> {
  let found = sessions.get(name);
  if (found) return found;
  found = (async () => {
    const spec = MODELS[name];
    const [ort, bytes] = await Promise.all([loadRuntime(base), download(base, name, spec)]);
    post({ type: 'progress', model: name, phase: 'prepare' });
    if (await hasGpu()) {
      try {
        const session = await ort.InferenceSession.create(bytes, { executionProviders: ['webgpu'], graphOptimizationLevel: 'all' });
        return { session, backend: 'webgpu' as const };
      } catch {
        // Some cards refuse an operator or run short of memory: the processor next.
      }
    }
    const session = await ort.InferenceSession.create(bytes, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
    return { session, backend: 'wasm' as const };
  })();
  found.catch(() => sessions.delete(name));
  sessions.set(name, found);
  return found;
}

async function find(message: Extract<ToWorker, { type: 'find' }>): Promise<void> {
  const { id, model, base, input, guide, out } = message;
  const spec = MODELS[model];
  try {
    const ort = await loadRuntime(base);
    const { session, backend } = await loadSession(base, model);
    post({ type: 'progress', model, phase: 'find' });
    const tensor = new ort.Tensor('float32', toTensor(input, spec.input, spec.input), [1, 3, spec.input, spec.input]);
    let results: Ort.InferenceSession.OnnxValueMapType;
    try {
      results = await session.run({ [session.inputNames[0]]: tensor });
    } catch (err) {
      const text = err instanceof Error ? err.message : String(err);
      if (backend === 'wasm' && /bad_alloc|memory/i.test(text)) {
        throw new Error(`This computer ran out of memory finding the ${spec.label}. It needs a graphics card the editor can use.`);
      }
      throw err;
    } finally {
      tensor.dispose();
    }
    const output = results[session.outputNames[0]];
    const values = (await output.getData()) as Float32Array;
    for (const value of Object.values(results)) value.dispose();
    const matte = finishMatte(values, spec.input, out, spec.refine && guide ? { rgba: guide } : undefined);
    post({ type: 'done', id, model, width: out.width, height: out.height, matte, backend }, [matte.buffer]);
  } catch (err) {
    post({ type: 'failed', id, model, message: err instanceof Error ? err.message : `The ${spec.label} couldn’t be found.` });
  }
}

// One at a time: two models at once would need the memory of both.
let queue: Promise<void> = Promise.resolve();
self.onmessage = (event: MessageEvent<ToWorker>) => {
  const message = event.data;
  if (message.type === 'find') queue = queue.then(() => find(message));
};
