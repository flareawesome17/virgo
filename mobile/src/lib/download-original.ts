import { Platform } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import { File, type FileHandle } from 'expo-file-system';
import {
  AT_ONCE,
  DownloadFailed,
  DownloadStopped,
  downloadParts,
  mayHaveExpired,
  planParts,
  type PartsPlan,
} from '@/src/lib/download-parts';
import { copyRange } from '@/src/lib/file-range';

/**
 * Fetching an original onto the phone before it goes to Photos or the share
 * sheet: in parts side by side, with how far it has got.
 *
 * One request was the whole of it, under a spinner. The originals sit in
 * storage in the United States, a third of a second away from the Philippines
 * each way, and a single connection that far off grows its speed slowly: 6 to
 * 7 Mbit/s, on a line where four together got 20. The file put together is
 * the original byte for byte; nothing is resized.
 *
 * Films are fetched this way too, in more parts of about 16 MB. They were
 * left out because putting parts together goes through JavaScript, and a
 * film's gigabyte through that thread at once froze the app. Each part is now
 * added as it arrives, a little at a time while the others are still coming,
 * so there is no long join at the end.
 */

/** How much of a part is copied before a frame is let through. */
const JOIN_CHUNK_BYTES = 512 * 1024;
const JOIN_PAUSE_MS = 16;

/** Whole percent, 0 to 100, reported only when it grows. */
export type DownloadProgress = (percent: number) => void;

export interface DownloadOptions {
  /** The size the album lists. Without it the file is fetched whole. */
  sizeBytes?: number | null;
  onProgress?: DownloadProgress;
  /**
   * A fresh link to the same file, for when this one has run out. They last
   * an hour, and an album can have been on the screen, or in the phone's
   * saved copy of it, for longer.
   */
  renew?: () => Promise<string>;
  /** Stops it: it throws DownloadStopped, and leaves nothing behind. */
  signal?: AbortSignal;
}

/**
 * Downloads `url` to `target` (a file:// URI in the cache) and resolves with
 * its URI. Throws when the file could not be fetched; the caller says so.
 */
export async function downloadOriginal(
  url: string,
  target: string,
  { sizeBytes, onProgress, renew, signal }: DownloadOptions = {},
): Promise<string> {
  const report = percentReporter(onProgress);
  const size = sizeBytes && sizeBytes > 0 ? sizeBytes : 0;

  const plan = planParts(size);
  if (plan) {
    try {
      return await inParts(url, target, size, plan, report, renew, signal);
    } catch (error) {
      remove(target);
      // Asked for again already, part by part: whole would fare no better.
      if (error instanceof DownloadFailed || error instanceof DownloadStopped) throw error;
      // A storage that ignores ranges, an object replaced between parts, a
      // file that could not be put together: one plain request is still
      // right, only slower.
      report(0, true);
    }
  }
  return whole(url, target, size, report, renew, signal);
}

/** The file in one request. */
async function whole(
  url: string,
  target: string,
  size: number,
  report: ReturnType<typeof percentReporter>,
  renew?: () => Promise<string>,
  signal?: AbortSignal,
): Promise<string> {
  if (signal?.aborted) throw new DownloadStopped();
  const task = FileSystem.createDownloadResumable(url, target, {}, (data) => {
    const total = data.totalBytesExpectedToWrite > 0 ? data.totalBytesExpectedToWrite : size;
    if (total > 0) report(data.totalBytesWritten / total);
  });
  const stop = () => void task.cancelAsync().catch(() => undefined);
  signal?.addEventListener('abort', stop);
  const result = await task.downloadAsync().finally(() => signal?.removeEventListener('abort', stop));
  if (signal?.aborted) {
    remove(target);
    throw new DownloadStopped();
  }
  if (!result || result.status < 200 || result.status >= 300) {
    if (result) remove(result.uri);
    if (result && renew && mayHaveExpired(result.status)) {
      // The refusal arrived in full, and was reported as the whole file.
      report(0, true);
      return whole(await renew(), target, size, report, undefined, signal);
    }
    throw new DownloadFailed(result?.status);
  }
  report(1);
  return result.uri;
}

async function inParts(
  url: string,
  target: string,
  size: number,
  plan: PartsPlan,
  report: (fraction: number) => void,
  renew?: () => Promise<string>,
  signal?: AbortSignal,
): Promise<string> {
  const fileOf = (index: number) => `${target}.part${index}`;
  let whole: FileHandle | undefined;
  let length = 0;

  const append = async (index: number): Promise<void> => {
    const uri = fileOf(index);
    const part = new File(uri);
    const bytes = part.size ?? 0;
    if (!whole) {
      // The first part becomes the file, so its bytes are never copied.
      await FileSystem.deleteAsync(target, { idempotent: true });
      await FileSystem.moveAsync({ from: uri, to: target });
      whole = new File(target).open();
      whole.offset = bytes;
    } else {
      const source = part.open();
      try {
        await copyRange(source, whole, 0, bytes, {
          chunkBytes: JOIN_CHUNK_BYTES,
          pause: () => wait(JOIN_PAUSE_MS),
        });
      } finally {
        source.close();
      }
      remove(uri);
    }
    length += bytes;
  };

  try {
    const total = await downloadParts(
      url,
      plan,
      {
        fetch: (index, link, range, onBytes) => {
          const task = FileSystem.createDownloadResumable(
            link,
            fileOf(index),
            { headers: { Range: range } },
            (data) => onBytes(data.totalBytesWritten, data.totalBytesExpectedToWrite),
          );
          return {
            answer: task.downloadAsync().then((result) =>
              result
                ? {
                    status: result.status,
                    contentRange: header(result.headers, 'content-range'),
                    etag: header(result.headers, 'etag'),
                    bytes: new File(fileOf(index)).size ?? 0,
                  }
                : null,
            ),
            cancel: () => {
              task
                .cancelAsync()
                .catch(() => undefined)
                .then(() => remove(fileOf(index)));
            },
          };
        },
        append,
        renew,
        wait,
      },
      {
        // An iPhone's downloads belong to the system and go on while the app
        // is in the background, where nothing here runs to start the next
        // part. So they are all handed over at once, and it takes them four
        // at a time. Android runs every one it is given.
        started: Platform.OS === 'ios' ? plan.count : AT_ONCE,
        onBytes: (bytes) => report((0.99 * bytes) / size),
        signal,
      },
    );
    whole?.close();
    whole = undefined;
    if (length !== total || new File(target).size !== total) throw new Error('The parts don’t add up.');
    report(1);
    return target;
  } finally {
    try {
      whole?.close();
    } catch {
      // Closed already, or gone with the file.
    }
    for (let index = 0; index < plan.count; index++) remove(fileOf(index));
  }
}

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Reports whole percents, and only when one is new: a part asked for again
 * starts over, and the number on the screen should not. A reset goes back
 * to 0.
 */
function percentReporter(onProgress?: DownloadProgress) {
  let last = -1;
  return (fraction: number, reset = false) => {
    if (!onProgress) return;
    const percent = Math.max(0, Math.min(100, Math.floor(fraction * 100)));
    if (reset) last = -1;
    if (percent <= last) return;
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
