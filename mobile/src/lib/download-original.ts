import * as FileSystem from 'expo-file-system/legacy';
import { File } from 'expo-file-system';
import { copyRange } from '@/src/lib/file-range';

/**
 * Fetching an original onto the phone before it goes to Photos or the share
 * sheet: in parts side by side for a photograph, with how far it has got.
 *
 * One request was the whole of it, under a spinner. The originals sit in
 * storage in the United States, a third of a second away from the Philippines
 * each way, and a single connection that far off grows its speed slowly; the
 * photographs converted from HEIC are 15 to 22 MB. Four ranges of the same
 * object, fetched at once, each grow their own way and arrive together. The
 * file put together is the original byte for byte; nothing is resized.
 */

/** Below this, the extra round trips of the parts cost more than they save. */
const SPLIT_FROM_BYTES = 4 * 1024 * 1024;

/** Ranges fetched side by side. */
const PARTS = 4;

/**
 * Putting the parts together reads them through JavaScript, so it goes a
 * chunk at a time with a frame between, as cutting upload parts does
 * (src/api/endpoints/storage.ts). That is why only photographs are split: a
 * film's gigabyte through this thread is what once froze the app.
 */
const JOIN_CHUNK_BYTES = 512 * 1024;
const JOIN_PAUSE_MS = 16;

/** Whole percent, 0 to 100, reported only when it changes. */
export type DownloadProgress = (percent: number) => void;

export interface DownloadOptions {
  /** The size the album lists, used until the storage answers with its own. */
  sizeBytes?: number | null;
  /** Fetch in parts. For photographs; see JOIN_CHUNK_BYTES. */
  split?: boolean;
  onProgress?: DownloadProgress;
}

class PartsRefused extends Error {}

/**
 * Downloads `url` to `target` (a file:// URI in the cache) and resolves with
 * its URI. Throws when the file could not be fetched; the caller says so.
 */
export async function downloadOriginal(
  url: string,
  target: string,
  { sizeBytes, split = false, onProgress }: DownloadOptions = {},
): Promise<string> {
  const report = percentReporter(onProgress);
  const size = sizeBytes && sizeBytes > 0 ? sizeBytes : 0;

  if (split && size >= SPLIT_FROM_BYTES) {
    try {
      return await downloadInParts(url, target, size, report);
    } catch {
      // A storage that ignores ranges, a part that failed, an object replaced
      // between parts: one plain request is still right, only slower.
      remove(target);
      report(0, true);
    }
  }

  const task = FileSystem.createDownloadResumable(url, target, {}, (data) => {
    const total = data.totalBytesExpectedToWrite > 0 ? data.totalBytesExpectedToWrite : size;
    if (total > 0) report(data.totalBytesWritten / total);
  });
  const result = await task.downloadAsync();
  if (!result || result.status < 200 || result.status >= 300) {
    if (result) remove(result.uri);
    throw new Error('The file could not be downloaded.');
  }
  report(1);
  return result.uri;
}

async function downloadInParts(
  url: string,
  target: string,
  size: number,
  report: (fraction: number) => void,
): Promise<string> {
  const length = Math.ceil(size / PARTS);
  const written = new Array<number>(PARTS).fill(0);
  let refused = false;
  const parts: { uri: string; start: number; task: FileSystem.DownloadResumable }[] = [];
  /**
   * A storage that ignores Range answers every part with the whole file. That
   * shows in the first progress report as more bytes than the range asked
   * for, so the parts stop there rather than fetching the file four times
   * before the statuses below could say so.
   */
  const refuse = () => {
    if (refused) return;
    refused = true;
    for (const part of parts) part.task.cancelAsync().catch(() => undefined);
  };
  for (let i = 0; i < PARTS; i++) {
    const start = i * length;
    const last = i === PARTS - 1;
    // The last range is open: should the listed size be out of date, the
    // remainder still comes, and Content-Range below says what the whole is.
    const range = last ? `bytes=${start}-` : `bytes=${start}-${start + length - 1}`;
    const uri = `${target}.part${i}`;
    const task = FileSystem.createDownloadResumable(url, uri, { headers: { Range: range } }, (data) => {
      if (!last && data.totalBytesExpectedToWrite > length) {
        refuse();
        return;
      }
      written[i] = data.totalBytesWritten;
      // The join is the last few percent.
      report((0.97 * written.reduce((sum, n) => sum + n, 0)) / size);
    });
    parts.push({ uri, start, task });
  }

  try {
    const results = await Promise.all(parts.map((part) => part.task.downloadAsync()));
    if (refused) throw new PartsRefused();

    let total = -1;
    let etag: string | undefined;
    results.forEach((result, i) => {
      // 206 for every part, from one version of the object.
      if (!result || result.status !== 206) throw new PartsRefused();
      const contentRange = header(result.headers, 'content-range') ?? '';
      const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(contentRange.trim());
      if (!match || Number(match[1]) !== parts[i].start) throw new PartsRefused();
      if (total === -1) total = Number(match[3]);
      if (Number(match[3]) !== total) throw new PartsRefused();
      const tag = header(result.headers, 'etag');
      if (etag === undefined) etag = tag;
      else if (tag !== etag) throw new PartsRefused();
      // A range that ran past a shorter object came back short; the open last
      // one is checked by the total.
      const expected = Number(match[2]) - Number(match[1]) + 1;
      if (new File(parts[i].uri).size !== expected) throw new PartsRefused();
    });
    const lastEnd = parts[PARTS - 1].start + (new File(parts[PARTS - 1].uri).size ?? 0);
    if (lastEnd !== total) throw new PartsRefused();

    await join(parts.map((part) => part.uri), target);
    if (new File(target).size !== total) throw new PartsRefused();
    report(1);
    return target;
  } finally {
    for (const part of parts) {
      // A part still going when another failed is stopped, not left to finish.
      part.task.cancelAsync().catch(() => undefined);
      remove(part.uri);
    }
  }
}

async function join(uris: string[], target: string): Promise<void> {
  const out = new File(target);
  out.create({ overwrite: true });
  const sink = out.open();
  try {
    for (const uri of uris) {
      const part = new File(uri);
      const source = part.open();
      try {
        await copyRange(source, sink, 0, part.size ?? 0, {
          chunkBytes: JOIN_CHUNK_BYTES,
          pause: () => new Promise((resolve) => setTimeout(resolve, JOIN_PAUSE_MS)),
        });
      } finally {
        source.close();
      }
    }
  } finally {
    sink.close();
  }
}

/** Reports whole percents, and only when one changes; a reset goes back to 0. */
function percentReporter(onProgress?: DownloadProgress) {
  let last = -1;
  return (fraction: number, reset = false) => {
    if (!onProgress) return;
    const percent = Math.max(0, Math.min(100, Math.floor(fraction * 100)));
    if (reset) last = -1;
    if (percent === last) return;
    last = percent;
    onProgress(percent);
  };
}

/** A response header by name, whatever case the platform delivered it in. */
function header(headers: Record<string, string> | undefined, name: string): string | undefined {
  for (const [key, value] of Object.entries(headers ?? {})) {
    if (key.toLowerCase() === name) return value;
  }
  return undefined;
}

function remove(uri: string): void {
  FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => undefined);
}
