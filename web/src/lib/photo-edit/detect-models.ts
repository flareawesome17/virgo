/**
 * The models that find a photo's subject and sky on this computer (Phase 4b),
 * and the runtime that runs them. Nothing about the photo leaves the
 * computer: the files come down once and are checked against these hashes.
 *
 * Sky runs in the page with onnxruntime-web and is kept in the browser's
 * cache. Subject is too big for that runtime, so in the desktop app it runs in
 * the app's own server with onnxruntime-node and is kept in the app's cache
 * folder (native-finder.ts).
 *
 * Both are MIT licensed:
 * - Subject: BiRefNet-lite (Zheng Peng et al.), the onnx-community export,
 *   full precision. https://huggingface.co/onnx-community/BiRefNet_lite-ONNX
 * - Sky: the U²-Net sky model from xiongzhu666/Sky-Segmentation-and-Post-processing,
 *   as hosted at https://huggingface.co/JianyuanWang/skyseg
 *
 * They are served from Virgo's own storage, not from Hugging Face. A file
 * that changes gets a new name here (-v2), so a cached copy is never stale.
 */

export type ModelName = 'subject' | 'sky';

export interface ModelSpec {
  file: string;
  bytes: number;
  sha256: string;
  /** The square picture the model reads, in pixels. */
  input: number;
  /** Refine the answer against the photo's own edges (the sky model answers at 320 px). */
  refine: boolean;
  /** What the editor says while it works. */
  label: string;
}

export const MODELS: Record<ModelName, ModelSpec> = {
  subject: {
    file: 'subject-birefnet-lite-v1.onnx',
    bytes: 224_005_088,
    sha256: '5600024376f572a557870a5eb0afb1e5961636bef4e1e22132025467d0f03333',
    input: 1024,
    refine: false,
    label: 'subject',
  },
  sky: {
    file: 'sky-u2net-v1.onnx',
    bytes: 175_997_079,
    sha256: 'ab9c34c64c3d821220a2886a4a06da4642ffa14d5b30e8d5339056a089aa1d39',
    input: 320,
    refine: true,
    label: 'sky',
  },
};

/** onnxruntime-web, served beside the models so the app bundle stays as it is. */
export const RUNTIME = {
  version: '1.31.1',
  script: 'ort.webgpu.bundle.min.mjs',
  wasm: 'ort-wasm-simd-threaded.asyncify.wasm',
} as const;

export const RUNTIME_DIR = `ort-${RUNTIME.version}`;

/** Where the models and runtime are served from, without a trailing slash. */
export function modelsBase(): string {
  const configured = process.env.NEXT_PUBLIC_EDITOR_MODELS_URL?.trim();
  return (configured || 'https://cdn.virgo.ph/editor-models').replace(/\/+$/, '');
}

/** The longer side of a found matte, in pixels. */
export const MATTE_EDGE = 1024;

export const CACHE_NAME = 'virgo-editor-models-v1';
