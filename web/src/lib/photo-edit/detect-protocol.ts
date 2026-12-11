/** Messages between the editor and detect.worker.ts. */
import type { ModelName } from './detect-models';

export type FindPhase = 'download' | 'check' | 'prepare' | 'find';

/**
 * Find `model` in the photo. Sky answers with one matte; people with one per
 * class (PEOPLE_CLASSES), one after another in `matte`; object with the
 * thing in `box`.
 */
export type ToWorker = {
  type: 'find';
  id: number;
  model: ModelName;
  /** Where the models and runtime are served from. */
  base: string;
  /** The photo squeezed to the model's square, RGBA. */
  input: Uint8ClampedArray;
  /** The photo at the matte's size, RGBA, for fitting the answer to its edges. */
  guide?: Uint8ClampedArray;
  out: { width: number; height: number };
  /** For an object: which photo, so its study is kept for the next box. */
  photo?: string;
  /** For an object: left, top, right, bottom, fractions of the photo. */
  box?: [number, number, number, number];
};

export type FromWorker =
  | { type: 'progress'; model: ModelName; phase: FindPhase; loaded?: number; total?: number }
  | { type: 'done'; id: number; model: ModelName; width: number; height: number; matte: Uint8Array; backend: 'webgpu' | 'wasm' }
  | { type: 'failed'; id: number; model: ModelName; message: string };
