/// <reference lib="webworker" />
/**
 * Finds a photo's subject, sky, people or an object, away from the page so
 * the editor keeps moving (Phase 4b, masking Phase 4). A model comes down
 * once, is checked against its SHA-256 and kept in the Cache API;
 * onnxruntime-web runs it on the graphics card through WebGPU where it can,
 * and on the processor where it cannot.
 */
import type * as Ort from 'onnxruntime-web';
import { bestMask, finishMatte, hex, softmaxPlanes, toTensor, toTensorSigned } from './detect-math';
import { CACHE_NAME, MODELS, PEOPLE_CLASSES, RUNTIME, RUNTIME_DIR, type ModelFile, type ModelName } from './detect-models';
import type { FromWorker, ToWorker } from './detect-protocol';

declare const self: DedicatedWorkerGlobalScope;

type Backend = 'webgpu' | 'wasm';
interface Loaded {
  session: Ort.InferenceSession;
  backend: Backend;
}

let runtime: Promise<typeof Ort> | null = null;
/** Sessions by file: a model's first file, and SAM's decoder beside it. */
const sessions = new Map<string, Promise<Loaded>>();

/** What SAM made of the last photos it studied, so a second box on one is quick. */
interface Study {
  photo: string;
  embeddings: Record<string, Ort.Tensor>;
}
const STUDIES_KEPT = 2;
let studies: Study[] = [];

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
      throw new Error('The mask finder needs one download. Connect to the internet and try again; after that it works offline.');
    }
    throw err;
  });
  return runtime;
}

async function download(base: string, name: ModelName, spec: ModelFile, label: string): Promise<Uint8Array> {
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
    throw new Error(said ?? `The ${label} finder couldn’t be downloaded (${response.status}).`);
  }
  const bytes = new Uint8Array(spec.bytes);
  const reader = response.body.getReader();
  let at = 0;
  let told = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (at + value.byteLength > spec.bytes) throw new Error(`The ${label} finder downloaded wrong. Try again.`);
    bytes.set(value, at);
    at += value.byteLength;
    if (at - told > 1_000_000 || at === spec.bytes) {
      told = at;
      post({ type: 'progress', model: name, phase: 'download', loaded: at, total: spec.bytes });
    }
  }
  if (at !== spec.bytes) throw new Error(`The ${label} finder’s download stopped early. Try again.`);
  post({ type: 'progress', model: name, phase: 'check', loaded: at, total: spec.bytes });
  const sum = hex(await crypto.subtle.digest('SHA-256', bytes));
  if (sum !== spec.sha256) throw new Error(`The ${label} finder downloaded damaged. Try again.`);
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

/**
 * `file` of `name`'s model, ready to run. `gpu: false` keeps it on the
 * processor: SAM's decoder is small, and takes an empty list of points,
 * which the processor handles for certain.
 */
function loadSession(base: string, name: ModelName, file: ModelFile, gpu = true): Promise<Loaded> {
  let found = sessions.get(file.file);
  if (found) return found;
  found = (async () => {
    const [ort, bytes] = await Promise.all([loadRuntime(base), download(base, name, file, MODELS[name].label)]);
    post({ type: 'progress', model: name, phase: 'prepare' });
    if (gpu && (await hasGpu())) {
      try {
        const session = await ort.InferenceSession.create(bytes, { executionProviders: ['webgpu'], graphOptimizationLevel: 'all' });
        return { session, backend: 'webgpu' as const };
      } catch {
        // Some cards refuse an operator or run short of memory: the processor next.
      }
    }
    try {
      const session = await ort.InferenceSession.create(bytes, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
      return { session, backend: 'wasm' as const };
    } catch (err) {
      // onnxruntime's own words are a C++ stack; they go to the console, a sentence to the photographer.
      console.warn(`[mask finder] ${file.file}:`, err);
      throw new Error(`The ${MODELS[name].label} finder couldn’t start on this computer. Try again, or restart the app.`);
    }
  })();
  found.catch(() => sessions.delete(file.file));
  sessions.set(file.file, found);
  return found;
}

/** Runs `session`, saying plainly when the processor runs out of memory. */
async function run(loaded: Loaded, feeds: Record<string, Ort.Tensor>, label: string): Promise<Ort.InferenceSession.OnnxValueMapType> {
  try {
    return await loaded.session.run(feeds);
  } catch (err) {
    const text = err instanceof Error ? err.message : String(err);
    if (loaded.backend === 'wasm' && /bad_alloc|memory/i.test(text)) {
      throw new Error(`This computer ran out of memory finding the ${label}. It needs a graphics card the editor can use.`);
    }
    throw err;
  }
}

async function values(output: Ort.Tensor): Promise<Float32Array> {
  return (await output.getData()) as Float32Array;
}

/** The subject or sky: one answer, one matte. */
async function findOne(message: Extract<ToWorker, { type: 'find' }>): Promise<{ matte: Uint8Array; backend: Backend }> {
  const { model, base, input, guide, out } = message;
  const spec = MODELS[model];
  const ort = await loadRuntime(base);
  const loaded = await loadSession(base, model, spec);
  post({ type: 'progress', model, phase: 'find' });
  const tensor = new ort.Tensor('float32', toTensor(input, spec.input, spec.input), [1, 3, spec.input, spec.input]);
  let results: Ort.InferenceSession.OnnxValueMapType;
  try {
    results = await run(loaded, { [loaded.session.inputNames[0]]: tensor }, spec.label);
  } finally {
    tensor.dispose();
  }
  const answer = await values(results[loaded.session.outputNames[0]]);
  for (const value of Object.values(results)) value.dispose();
  return { matte: finishMatte(answer, spec.input, out, spec.refine && guide ? { rgba: guide } : undefined), backend: loaded.backend };
}

/** People: one matte for each of the model's classes, one after another. */
async function findPeople(message: Extract<ToWorker, { type: 'find' }>): Promise<{ matte: Uint8Array; backend: Backend }> {
  const { base, input, guide, out } = message;
  const spec = MODELS.people;
  const side = spec.input;
  const ort = await loadRuntime(base);
  const loaded = await loadSession(base, 'people', spec);
  post({ type: 'progress', model: 'people', phase: 'find' });
  const tensor = new ort.Tensor('float32', toTensorSigned(input, side, side), [1, side, side, 3]);
  let results: Ort.InferenceSession.OnnxValueMapType;
  try {
    results = await run(loaded, { [loaded.session.inputNames[0]]: tensor }, spec.label);
  } finally {
    tensor.dispose();
  }
  const logits = await values(results[loaded.session.outputNames[0]]);
  for (const value of Object.values(results)) value.dispose();
  const planes = softmaxPlanes(logits, side * side, PEOPLE_CLASSES.length);
  const size = out.width * out.height;
  const all = new Uint8Array(size * planes.length);
  planes.forEach((plane, i) => all.set(finishMatte(plane, side, out, guide ? { rgba: guide } : undefined), i * size));
  return { matte: all, backend: loaded.backend };
}

/** An object: SAM studies the photo once, then finds what is in each box. */
async function findObject(message: Extract<ToWorker, { type: 'find' }>): Promise<{ matte: Uint8Array; backend: Backend }> {
  const { base, input, guide, out, photo = '', box } = message;
  if (!box) throw new Error('An object needs a box drawn round it.');
  const spec = MODELS.object;
  const side = spec.input;
  const ort = await loadRuntime(base);
  const encoder = await loadSession(base, 'object', spec);
  const decoder = await loadSession(base, 'object', spec.decoder!, false);

  let study = studies.find((s) => s.photo === photo);
  if (!study) {
    post({ type: 'progress', model: 'object', phase: 'find' });
    const pixels = new ort.Tensor('float32', toTensor(input, side, side), [1, 3, side, side]);
    let results: Ort.InferenceSession.OnnxValueMapType;
    try {
      results = await run(encoder, { [encoder.session.inputNames[0]]: pixels }, spec.label);
    } finally {
      pixels.dispose();
    }
    // Read back to the processor, where the decoder runs.
    const embeddings: Record<string, Ort.Tensor> = {};
    for (const [key, value] of Object.entries(results)) {
      embeddings[key] = new ort.Tensor('float32', new Float32Array(await values(value)), value.dims);
      value.dispose();
    }
    study = { photo, embeddings };
    for (const old of studies.slice(STUDIES_KEPT - 1)) for (const t of Object.values(old.embeddings)) t.dispose();
    studies = [study, ...studies.slice(0, STUDIES_KEPT - 1)];
  } else {
    studies = [study, ...studies.filter((s) => s !== study)];
  }

  const feeds: Record<string, Ort.Tensor> = {
    ...study.embeddings,
    input_points: new ort.Tensor('float32', new Float32Array(0), [1, 1, 0, 2]),
    input_labels: new ort.Tensor('int64', new BigInt64Array(0), [1, 1, 0]),
    input_boxes: new ort.Tensor('float32', Float32Array.from(box.map((v) => v * side)), [1, 1, 4]),
  };
  const results = await run(decoder, feeds, spec.label);
  const scores = await values(results.iou_scores);
  const masks = await values(results.pred_masks);
  const present = (await values(results.object_score_logits))[0];
  const [, , count, mh, mw] = results.pred_masks.dims;
  for (const value of Object.values(results)) value.dispose();
  for (const key of ['input_points', 'input_labels', 'input_boxes']) feeds[key].dispose();
  if (present < 0) throw new Error('Nothing stood out in that box. Draw it closer round one thing.');
  const best = bestMask(scores.subarray(0, count));
  const logits = masks.subarray(best * mh * mw, (best + 1) * mh * mw);
  const probability = new Float32Array(logits.length);
  for (let i = 0; i < logits.length; i++) probability[i] = 1 / (1 + Math.exp(-logits[i]));
  if (mh !== mw) throw new Error('The object finder answered in a shape the editor doesn’t know.');
  return { matte: finishMatte(probability, mh, out, guide ? { rgba: guide } : undefined), backend: encoder.backend };
}

async function find(message: Extract<ToWorker, { type: 'find' }>): Promise<void> {
  const { id, model } = message;
  try {
    const found = model === 'people' ? await findPeople(message) : model === 'object' ? await findObject(message) : await findOne(message);
    post({ type: 'done', id, model, width: message.out.width, height: message.out.height, matte: found.matte, backend: found.backend }, [found.matte.buffer]);
  } catch (err) {
    post({ type: 'failed', id, model, message: err instanceof Error ? err.message : `The ${MODELS[model].label} couldn’t be found.` });
  }
}

// One at a time: two models at once would need the memory of both.
let queue: Promise<void> = Promise.resolve();
self.onmessage = (event: MessageEvent<ToWorker>) => {
  const message = event.data;
  if (message.type === 'find') queue = queue.then(() => find(message));
};
