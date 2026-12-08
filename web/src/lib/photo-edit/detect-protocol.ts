/** Messages between the editor and detect.worker.ts. */
import type { ModelName } from './detect-models';

export type FindPhase = 'download' | 'check' | 'prepare' | 'find';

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
};

export type FromWorker =
  | { type: 'progress'; model: ModelName; phase: FindPhase; loaded?: number; total?: number }
  | { type: 'done'; id: number; model: ModelName; width: number; height: number; matte: Uint8Array; backend: 'webgpu' | 'wasm' }
  | { type: 'failed'; id: number; model: ModelName; message: string };
