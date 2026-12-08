/** Messages between the editor and raw.worker.ts. */
import type { Developed, DevelopOptions } from './raw';

export type ToRawWorker = { bytes: ArrayBuffer; options: DevelopOptions };

export type FromRawWorker = ({ type: 'done' } & Developed) | { type: 'failed'; message: string };
