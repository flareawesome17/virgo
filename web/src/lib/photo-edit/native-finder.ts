/**
 * Finding a photo's subject inside the desktop app, with ONNX Runtime's own
 * build for this computer rather than the browser's (Phase 4b).
 *
 * BiRefNet does not run in onnxruntime-web: its decoder needs more storage
 * buffers than WebGPU gives a shader on common laptop graphics, and the
 * processor fallback runs out of WebAssembly's 4 GB. The desktop app already
 * runs this server on the user's own computer, so the model runs here
 * instead, in the app's Node process, where neither limit exists.
 *
 * Server only. onnxruntime-node is not one of web/'s dependencies: its install
 * script fetches CUDA libraries on Linux, which the web image has no use for.
 * desktop/scripts/stage-web.mjs puts it beside server.js for the platforms the
 * app ships it on, and it is looked up there at run time, out of sight of the
 * bundler and the standalone tracer.
 */
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { availableParallelism, homedir } from 'node:os';
import { once } from 'node:events';
import { join } from 'node:path';
import { MODELS, modelsBase } from './detect-models';
import { finishMatte, toTensor } from './detect-math';
import { partedDownload, PartedDownloadError } from './parted-download';

/** Only the subject runs natively; the sky model is happy in the browser. */
export const NATIVE_MODEL = MODELS.subject;

/** The photo squeezed to the model's square, as RGBA bytes. */
export const NATIVE_INPUT_BYTES = NATIVE_MODEL.input * NATIVE_MODEL.input * 4;

export type NativeProgress = { phase: 'download' | 'check' | 'prepare' | 'find'; loaded?: number; total?: number };

/** What a user can act on, as opposed to an error from deep inside. */
export class FinderError extends Error {}

// The parts of onnxruntime-node used here, typed by hand: the package is not
// installed where TypeScript looks.
type Tensor = { data: Float32Array };
type Session = {
  run(feeds: Record<string, unknown>): Promise<Record<string, Tensor>>;
  release(): Promise<void>;
  inputNames: readonly string[];
  outputNames: readonly string[];
};
type Runtime = {
  InferenceSession: { create(path: string, options: Record<string, unknown>): Promise<Session> };
  Tensor: new (type: 'float32', data: Float32Array, dims: number[]) => unknown;
};

const IDENTIFIER = 'ph.virgo.desktop';

/**
 * Where downloaded models are kept: the app's own cache folder, never the
 * install folder, which on Windows is read-only under Program Files.
 */
export function modelsDir(): string {
  if (process.env.VIRGO_EDITOR_MODELS_DIR) return process.env.VIRGO_EDITOR_MODELS_DIR;
  // The environment before homedir(): Next's file tracer works out homedir()
  // at build time and walks this folder on the build machine (library
  // catalog.ts has the story).
  const home = process.env.USERPROFILE || process.env.HOME || homedir();
  if (process.platform === 'win32') {
    return join(process.env.LOCALAPPDATA || join(home, 'AppData', 'Local'), IDENTIFIER, 'editor-models');
  }
  if (process.platform === 'darwin') return join(home, 'Library', 'Caches', IDENTIFIER, 'editor-models');
  return join(process.env.XDG_CACHE_HOME || join(home, '.cache'), IDENTIFIER, 'editor-models');
}

let runtime: Runtime | null = null;

/**
 * onnxruntime-node, from beside server.js in the app (its working folder), or
 * from VIRGO_EDITOR_RUNTIME_DIR in development.
 */
function loadRuntime(): Runtime {
  if (runtime) return runtime;
  const base = process.env.VIRGO_EDITOR_RUNTIME_DIR || process.cwd();
  // Through getBuiltinModule so neither bundler sees a require to follow: the
  // package is not in web/node_modules, and in the web image it never will be.
  const { createRequire } = process.getBuiltinModule('node:module');
  const load = createRequire(join(base, 'package.json'));
  try {
    runtime = load('onnxruntime-node') as Runtime;
  } catch {
    throw new FinderError('Finding the subject isn’t available on this computer yet.');
  }
  return runtime;
}

/** The model on disk, downloaded and checked first if it isn't there yet. */
async function modelFile(progress: (p: NativeProgress) => void): Promise<string> {
  const dir = modelsDir();
  const path = join(dir, NATIVE_MODEL.file);
  // Only ever renamed into place after its hash matched, so a file of the right
  // size here is the checked one.
  if (existsSync(path) && statSync(path).size === NATIVE_MODEL.bytes) return path;

  mkdirSync(dir, { recursive: true });
  const partial = `${path}.part`;
  const total = NATIVE_MODEL.bytes;
  progress({ phase: 'download', loaded: 0, total });

  const hash = createHash('sha256');
  let loaded = 0;
  const file = createWriteStream(partial);
  try {
    // In parts side by side: one connection to the storage can crawl (parted-download.ts).
    for await (const part of partedDownload(`${modelsBase()}/${NATIVE_MODEL.file}`, total)) {
      hash.update(part);
      loaded += part.byteLength;
      progress({ phase: 'download', loaded, total });
      if (!file.write(part)) await once(file, 'drain');
    }
    await new Promise<void>((resolve, reject) => file.end((err?: Error | null) => (err ? reject(err) : resolve())));
  } catch (err) {
    file.destroy();
    rmSync(partial, { force: true });
    if (err instanceof PartedDownloadError && err.wrongAnswer) {
      throw new FinderError('The subject finder didn’t download correctly. Try again.');
    }
    throw new FinderError(
      loaded === 0
        ? 'The subject finder needs one download (224 MB). Connect to the internet and try again; after that it works offline.'
        : 'The subject finder’s download was cut off. Try again.',
    );
  }

  progress({ phase: 'check' });
  if (loaded !== total || hash.digest('hex') !== NATIVE_MODEL.sha256) {
    rmSync(partial, { force: true });
    throw new FinderError('The subject finder didn’t download correctly. Try again.');
  }
  renameSync(partial, path);
  return path;
}

let session: Promise<Session> | null = null;
let idle: ReturnType<typeof setTimeout> | null = null;

/** How long a loaded model stays in memory with nothing to do (about 400 MB). */
const KEEP_MS = 3 * 60_000;

function openSession(path: string): Promise<Session> {
  const ort = loadRuntime();
  // The processor, not the graphics chip. DirectML lost the device outright on
  // an Intel laptop chip, with or without graph fusion, and a failure there
  // can blank the screen for a moment; the processor answers in about 9 s.
  // The arena and memory pattern are off because with them a 1024 × 1024 run
  // held 8 to 12 GB; without, about 420 MB, at the same speed.
  return ort.InferenceSession.create(path, {
    executionProviders: ['cpu'],
    enableCpuMemArena: false,
    enableMemPattern: false,
    // One core left for the app itself.
    intraOpNumThreads: Math.max(1, availableParallelism() - 1),
  });
}

function scheduleRelease(): void {
  if (idle) clearTimeout(idle);
  idle = setTimeout(() => {
    const open = session;
    session = null;
    idle = null;
    void open?.then((s) => s.release()).catch(() => undefined);
  }, KEEP_MS);
  idle.unref?.();
}

let queue: Promise<unknown> = Promise.resolve();

/**
 * The subject matte for one photo: `input` is the photo squeezed to the
 * model's square, `out` the matte's size. One at a time; a second request
 * waits its turn rather than doubling the memory.
 */
export function findSubject(
  input: Uint8Array,
  out: { width: number; height: number },
  progress: (p: NativeProgress) => void,
): Promise<Uint8Array> {
  const job = queue.then(async () => {
    if (idle) clearTimeout(idle);
    try {
      loadRuntime();
      const path = await modelFile(progress);
      if (!session) {
        progress({ phase: 'prepare' });
        session = openSession(path);
        session.catch(() => {
          session = null;
        });
      }
      const s = await session.catch(() => {
        throw new FinderError('This computer couldn’t start the subject finder.');
      });
      progress({ phase: 'find' });
      const side = NATIVE_MODEL.input;
      const tensor = new (loadRuntime().Tensor)('float32', toTensor(input, side, side), [1, 3, side, side]);
      let result: Record<string, Tensor>;
      try {
        result = await s.run({ [s.inputNames[0]]: tensor });
      } catch {
        throw new FinderError('The subject finder stopped partway. Try again.');
      }
      return finishMatte(result[s.outputNames[0]].data, side, out);
    } finally {
      scheduleRelease();
    }
  });
  queue = job.catch(() => undefined);
  return job;
}
