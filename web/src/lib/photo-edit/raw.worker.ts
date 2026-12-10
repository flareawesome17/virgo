/**
 * Asks the desktop app's RAW decoder for a photo and turns its 16-bit pixels
 * into what the engine takes (raw.ts readDeveloped), off the page's thread.
 *
 * The turning-into is a pass over every pixel: tens of milliseconds for the
 * editor's preview and most of a second for a 61-megapixel photo at full
 * size. On the page's thread that froze the editor while the next photo was
 * opened ahead, and froze everything while Send or Export drew photos.
 */
import { readDeveloped, type DevelopedHeader, type DevelopOptions } from './raw';

export interface RawJob {
  id: number;
  url: string;
  /** The RAW itself, for a photo the decoder can't read from a drive (an album's). */
  body?: Blob;
  options: Pick<DevelopOptions, 'deep' | 'rgba'>;
}

export type RawReply =
  | { id: number; ok: true; out: ReturnType<typeof readDeveloped> }
  | { id: number; ok: false; message: string; aborted?: boolean };

const running = new Map<number, AbortController>();

self.onmessage = async (event: MessageEvent<RawJob | { abort: number }>) => {
  const data = event.data;
  if ('abort' in data) {
    running.get(data.abort)?.abort();
    return;
  }
  const controller = new AbortController();
  running.set(data.id, controller);
  const reply = (message: RawReply, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(message, transfer);
  try {
    const headers = { 'X-Virgo-Library': '1' };
    const response = data.body
      ? await fetch(data.url, { method: 'POST', body: data.body, headers, signal: controller.signal, cache: 'no-store' })
      : await fetch(data.url, { headers, signal: controller.signal, cache: 'no-store' });
    if (!response.ok) {
      const said = (await response.json().catch(() => null)) as { message?: unknown } | null;
      throw new Error(typeof said?.message === 'string' ? said.message : 'This RAW file could not be opened.');
    }
    let header: DevelopedHeader;
    try {
      header = JSON.parse(decodeURIComponent(response.headers.get('X-Virgo-Raw') ?? '')) as DevelopedHeader;
    } catch {
      throw new Error('This RAW file could not be opened.');
    }
    const out = readDeveloped(header, await response.arrayBuffer(), data.options);
    const transfer: Transferable[] = [];
    if (out.deep) transfer.push(out.deep.buffer);
    if (out.rgba) transfer.push(out.rgba.buffer);
    reply({ id: data.id, ok: true, out }, transfer);
  } catch (err) {
    const aborted = controller.signal.aborted;
    reply({ id: data.id, ok: false, aborted, message: err instanceof Error ? err.message : 'This RAW file could not be opened.' });
  } finally {
    running.delete(data.id);
  }
};
