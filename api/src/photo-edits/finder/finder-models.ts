/**
 * The models the editor finds parts of a photo with, as the computer has
 * them (web/src/lib/photo-edit/detect-models.ts). The same files, so a
 * matte found on this server is the one the computer would find.
 */

export type FinderModel = 'subject' | 'sky' | 'people' | 'object';
export const FINDER_MODELS: readonly FinderModel[] = ['subject', 'sky', 'people', 'object'];

/** One file a model is made of. */
export interface ModelFile {
  file: string;
  bytes: number;
  sha256: string;
}

export interface ModelSpec extends ModelFile {
  /** A second file, run on what the first made: SAM's prompt decoder. */
  decoder?: ModelFile;
  /** The square picture the model reads, in pixels. */
  input: number;
  /** Refine the answer against the photo's own edges. */
  refine: boolean;
  /** What a refusal calls it. */
  label: string;
}

export const MODELS: Record<FinderModel, ModelSpec> = {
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
/** The areas of people a mask can take, each its own matte (web masks.ts PERSON_AREAS). */
export const PERSON_AREAS = ['hair', 'face-skin', 'body-skin', 'clothes', 'accessories'] as const;

/** Every file the models are made of. */
export function modelFiles(): ModelFile[] {
  return Object.values(MODELS).flatMap((spec) => [
    { file: spec.file, bytes: spec.bytes, sha256: spec.sha256 },
    ...(spec.decoder ? [spec.decoder] : []),
  ]);
}

/** The smallest side of an object's box, a fraction of the photograph. */
export const MIN_OBJECT_BOX = 0.01;

/**
 * A short name for an object box, the same on every computer and phone:
 * "object-" and 8 hex digits (web masks.ts objectKey).
 */
export function objectKey(box: readonly number[]): string {
  let hash = 0x811c9dc5;
  const text = box.map((v) => v.toFixed(4)).join(',');
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `object-${hash.toString(16).padStart(8, '0')}`;
}

/** The longest edge of a matte, as the computer makes them. */
export const MATTE_EDGE = 1024;
