/**
 * The models that find a photo's subject, sky, people and objects on this
 * computer (Phase 4b, masking Phase 4), and the runtime that runs them. Nothing about the photo leaves the
 * computer: the files come down once and are checked against these hashes.
 *
 * Sky runs in the page with onnxruntime-web and is kept in the browser's
 * cache. Subject is too big for that runtime, so in the desktop app it runs in
 * the app's own server with onnxruntime-node and is kept in the app's cache
 * folder (native-finder.ts).
 *
 * Subject and Sky are MIT licensed:
 * - Subject: BiRefNet-lite (Zheng Peng et al.), the onnx-community export,
 *   full precision. https://huggingface.co/onnx-community/BiRefNet_lite-ONNX
 * - Sky: the U²-Net sky model from xiongzhu666/Sky-Segmentation-and-Post-processing,
 *   as hosted at https://huggingface.co/JianyuanWang/skyseg
 *
 * People and Object are Apache 2.0 licensed, and run in the page too:
 * - People: Google's MediaPipe multiclass selfie segmenter
 *   (selfie_multiclass_256x256, float32), converted from TFLite to ONNX for
 *   Virgo (scripts/editor-models/README.md says how) and checked against a plain
 *   NumPy run of the original to within 2e-5.
 *   https://ai.google.dev/edge/mediapipe/solutions/vision/image_segmenter
 * - Object: Meta's SAM 2.1 Hiera Tiny, the onnx-community export, full
 *   precision, each half's weights folded into its .onnx file.
 *   https://huggingface.co/onnx-community/sam2.1-hiera-tiny-ONNX
 *
 * They are served from Virgo's own storage, not from Hugging Face. A file
 * that changes gets a new name here (-v2), so a cached copy is never stale.
 */

export type ModelName = 'subject' | 'sky' | 'people' | 'object';

/** One file a model is made of. */
export interface ModelFile {
  file: string;
  bytes: number;
  sha256: string;
}

export interface ModelSpec extends ModelFile {
  /** A second file, run after the first on what it made: SAM's prompt decoder. */
  decoder?: ModelFile;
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
  people: {
    file: 'people-mediapipe-multiclass-v1.onnx',
    bytes: 16_315_754,
    sha256: 'b6bb49fb34bfe1fad237140abf5df0f4aba843400101f670eaeabbda5afea97b',
    input: 256,
    refine: true,
    label: 'people',
  },
  object: {
    file: 'object-sam2.1-tiny-encoder-v1.onnx',
    bytes: 134_429_092,
    sha256: '276054aed484eca872f3a6c7b705abf554033de6d5d3e13c1b3b8f84e1866584',
    decoder: {
      file: 'object-sam2.1-tiny-decoder-v1.onnx',
      bytes: 21_162_352,
      sha256: '63584aef6183aa030df71fcef826fab3a55ab32853c3c075cf3d7cda6d6ca106',
    },
    input: 1024,
    refine: true,
    label: 'object',
  },
};

/** The people model's answers, in its own order. */
export const PEOPLE_CLASSES = ['background', 'hair', 'body-skin', 'face-skin', 'clothes', 'accessories'] as const;

/** Every file the models are made of, with the model each belongs to. */
export function modelFiles(): (ModelFile & { model: ModelName })[] {
  return (Object.entries(MODELS) as [ModelName, ModelSpec][]).flatMap(([model, spec]) => [
    { model, file: spec.file, bytes: spec.bytes, sha256: spec.sha256 },
    ...(spec.decoder ? [{ model, ...spec.decoder }] : []),
  ]);
}

/** A model's download, both its files together. */
export function modelBytes(model: ModelName): number {
  const spec = MODELS[model];
  return spec.bytes + (spec.decoder?.bytes ?? 0);
}

/** onnxruntime-web, served beside the models so the app bundle stays as it is. */
export const RUNTIME = {
  version: '1.31.1',
  script: 'ort.webgpu.bundle.min.mjs',
  wasm: 'ort-wasm-simd-threaded.asyncify.wasm',
} as const;

export const RUNTIME_DIR = `ort-${RUNTIME.version}`;

/**
 * Every file the page's finder loads, by its path under the models base, with
 * what it must be. The desktop app's server keeps these in its own folder
 * (app/desktop-editor/models), so masks work offline after one download.
 */
export const PAGE_FILES: Readonly<Record<string, { bytes: number; sha256: string; type: string }>> = {
  ...Object.fromEntries(
    modelFiles()
      .filter((f) => f.model !== 'subject')
      .map((f) => [f.file, { bytes: f.bytes, sha256: f.sha256, type: 'application/octet-stream' }]),
  ),
  [`${RUNTIME_DIR}/${RUNTIME.script}`]: {
    bytes: 122_491,
    sha256: 'c90275ffcd0e74e8929f527840ce9339399bfd45f11a74887e4b81a893907b70',
    type: 'text/javascript; charset=utf-8',
  },
  [`${RUNTIME_DIR}/${RUNTIME.wasm}`]: {
    bytes: 28_747_738,
    sha256: 'ca319e9539cd0f1e291cf56074760121eaf39650f5dbf84b6e52c07f4b2944ec',
    type: 'application/wasm',
  },
};

/** Where the models and runtime are served from on the internet, without a trailing slash. */
export function modelsBase(): string {
  const configured = process.env.NEXT_PUBLIC_EDITOR_MODELS_URL?.trim();
  return (configured || 'https://cdn.virgo.ph/editor-models').replace(/\/+$/, '');
}

/**
 * Where the page loads them from: in the desktop app, its own server, which
 * downloads each once and then serves it with no internet; elsewhere, the
 * internet.
 */
export function pageModelsBase(): string {
  if (process.env.NEXT_PUBLIC_VIRGO_DESKTOP === '1' && typeof location !== 'undefined') {
    return `${location.origin}/desktop-editor/models`;
  }
  return modelsBase();
}

/** The longer side of a found matte, in pixels. */
export const MATTE_EDGE = 1024;

export const CACHE_NAME = 'virgo-editor-models-v1';
