/**
 * Works through the photos that have no grid thumbnail yet, a few at a time in
 * workers, the ones on screen first. Culling goes on while it works: a photo
 * without a thumbnail still opens in the loupe from its embedded preview.
 */
import type { ThumbJob, ThumbResult } from './thumb.worker';

export class PreviewMaker {
  private workers: Worker[] = [];
  private idle: Worker[] = [];
  private queue: ThumbJob[] = [];
  private queued = new Set<number>();
  private failed = new Set<number>();
  private onScreen = new Set<number>();
  private stopped = false;
  private readonly onMade: (id: number) => void;

  constructor(onMade: (id: number) => void) {
    this.onMade = onMade;
    const count = Math.max(2, Math.min(4, Math.floor((navigator.hardwareConcurrency || 4) / 2)));
    for (let i = 0; i < count; i += 1) {
      const worker = new Worker(new URL('./thumb.worker.ts', import.meta.url), { type: 'module', name: 'virgo-thumbs' });
      worker.onmessage = (event: MessageEvent<ThumbResult>) => {
        const result = event.data;
        this.queued.delete(result.id);
        if (result.ok) this.onMade(result.id);
        else this.failed.add(result.id);
        this.idle.push(worker);
        this.pump();
      };
      this.workers.push(worker);
      this.idle.push(worker);
    }
  }

  /** Replaces the waiting list. Photos that failed once are not tried again this session. */
  want(jobs: ThumbJob[]): void {
    this.queue = jobs.filter((j) => !this.queued.has(j.id) && !this.failed.has(j.id));
    this.sort();
    this.pump();
  }

  /** The photos the grid is showing now: they jump the queue. */
  showing(ids: number[]): void {
    this.onScreen = new Set(ids);
    this.sort();
  }

  private sort(): void {
    if (!this.onScreen.size) return;
    const first = this.queue.filter((j) => this.onScreen.has(j.id));
    if (!first.length) return;
    this.queue = [...first, ...this.queue.filter((j) => !this.onScreen.has(j.id))];
  }

  private pump(): void {
    while (!this.stopped && this.idle.length && this.queue.length) {
      const job = this.queue.shift()!;
      if (this.queued.has(job.id)) continue;
      this.queued.add(job.id);
      this.idle.pop()!.postMessage(job);
    }
  }

  stop(): void {
    this.stopped = true;
    for (const w of this.workers) w.terminate();
    this.workers = [];
    this.idle = [];
  }
}
