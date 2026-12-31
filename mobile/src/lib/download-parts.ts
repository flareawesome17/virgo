/**
 * Fetching one object as ranges side by side, put together in order.
 *
 * What is fetched, checked, asked for again and given up on, apart from the
 * phone's files and network, which come in as a PartsDevice: this is the part
 * that goes wrong by one, and `node --experimental-strip-types --test` loads
 * it (download-parts.test.mjs). Keep this file import-free.
 */

const MB = 1024 * 1024;

/**
 * Below this the extra round trips cost more than they save. Measured from
 * the Philippines against storage in the United States: 1.5 MB took 3.2 s
 * whole and 2.1 s in four parts.
 */
export const SPLIT_FROM_BYTES = 1.5 * MB;

/**
 * Ranges fetched at once. An iPhone opens no more connections than this to
 * one address whatever it is asked for, and four were three times as fast as
 * one.
 */
export const AT_ONCE = 4;

/** What a part of a film comes to, so one that fails is a small loss. */
const PART_BYTES = 16 * MB;

/** Parts at most; past a gigabyte they grow instead. */
const MAX_PARTS = 64;

/** Times one part is asked for before the download is given up on. */
const TRIES = 4;

/** Fresh links asked for in one download. They last an hour each. */
const MAX_RENEWALS = 5;

/**
 * Storage would not serve this as ranges, or the object is not the one that
 * was listed. One plain request is still right.
 */
export class PartsRefused extends Error {}

/** The file could not be fetched, and asking for it whole would do no better. */
export class DownloadFailed extends Error {
  readonly status: number | undefined;

  constructor(status?: number) {
    super('The file couldn’t be downloaded.');
    this.status = status;
  }
}

/** Whoever asked for the file stopped it. Nothing went wrong, and nothing is said. */
export class DownloadStopped extends Error {
  constructor() {
    super('The download was stopped.');
  }
}

/** How a part's request was answered, once its file is on the phone. */
export interface PartAnswer {
  status: number;
  contentRange?: string;
  etag?: string;
  /** Size of the file it was written to. */
  bytes: number;
}

export interface PartRequest {
  /** Null, or a rejection, when the request did not get through. */
  answer: Promise<PartAnswer | null>;
  cancel: () => void;
}

export interface PartsDevice {
  /** Starts fetching a range into the file of part `index`, over whatever is there. */
  fetch(
    index: number,
    url: string,
    range: string,
    onBytes: (written: number, expected: number) => void,
  ): PartRequest;
  /** Puts the file of part `index` at the end of the whole, and removes it. In order, one at a time. */
  append(index: number): Promise<void>;
  /** A link to the same object that has not expired. */
  renew?: () => Promise<string>;
  wait(ms: number): Promise<void>;
}

export interface PartsPlan {
  count: number;
  /** Bytes in each part but the last, which has what is left. */
  length: number;
}

/** How `size` bytes are divided, or null for a file better fetched whole. */
export function planParts(size: number): PartsPlan | null {
  if (!(size >= SPLIT_FROM_BYTES)) return null;
  const count = Math.min(MAX_PARTS, Math.max(AT_ONCE, Math.ceil(size / PART_BYTES)));
  return { count, length: Math.ceil(size / count) };
}

/** Whether a link answered like this may only have run out. */
export function mayHaveExpired(status: number): boolean {
  return status === 400 || status === 401 || status === 403 || status === 410;
}

/**
 * Fetches the parts of `plan` and appends them in order. Resolves with the
 * size of the object, having checked every part is from one version of it.
 *
 * `started` is how many requests are handed to the system together. The
 * system decides how many of those really run (see AT_ONCE).
 */
export async function downloadParts(
  url: string,
  plan: PartsPlan,
  device: PartsDevice,
  {
    started = AT_ONCE,
    onBytes,
    signal,
  }: { started?: number; onBytes?: (total: number) => void; signal?: AbortSignal } = {},
): Promise<number> {
  const { count, length } = plan;
  const last = count - 1;
  const written = new Array<number>(count).fill(0);
  const running = new Set<PartRequest>();
  let failure: { error: unknown } | null = null;
  let object: { total: number; etag: string | undefined } | null = null;

  const arrived = Array.from({ length: count }, () => {
    let resolve!: () => void;
    let reject!: (error: unknown) => void;
    const promise = new Promise<void>((yes, no) => {
      resolve = yes;
      reject = no;
    });
    // Parts after the one that failed are never waited for.
    promise.catch(() => undefined);
    return { promise, resolve, reject };
  });

  /** The first failure ends everything: what is running, and what waits for it. */
  const fail = (error: unknown) => {
    if (failure) return;
    failure = { error };
    for (const request of running) request.cancel();
    for (const part of arrived) part.reject(error);
  };

  const stop = () => fail(new DownloadStopped());
  if (signal?.aborted) stop();
  signal?.addEventListener('abort', stop);

  // One link for every part. Whoever finds it has run out asks for another,
  // and the rest use that one.
  let link = url;
  let renewals = 0;
  let renewing: Promise<void> | null = null;
  const renewed = async (used: string, status: number): Promise<void> => {
    if (used !== link) return;
    if (!device.renew || renewals >= MAX_RENEWALS) throw new DownloadFailed(status);
    renewing ??= device
      .renew()
      .then((fresh) => {
        link = fresh;
        renewals += 1;
      })
      .finally(() => {
        renewing = null;
      });
    await renewing;
  };

  /** Whether the part is on the phone, whole. False for one that was cut short. */
  const accept = (index: number, answer: PartAnswer): boolean => {
    const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec((answer.contentRange ?? '').trim());
    if (!match) throw new PartsRefused();
    const [start, end, total] = [Number(match[1]), Number(match[2]), Number(match[3])];
    if (start !== index * length) throw new PartsRefused();
    if (end !== (index === last ? total - 1 : start + length - 1)) throw new PartsRefused();
    // Replaced while it was being fetched: two halves of two files.
    if (object && (object.total !== total || object.etag !== answer.etag)) throw new PartsRefused();
    object ??= { total, etag: answer.etag };
    return answer.bytes === end - start + 1;
  };

  const fetchPart = async (index: number): Promise<void> => {
    const start = index * length;
    // The last range is open: should the listed size be out of date, the
    // remainder still comes, and Content-Range says what the whole is.
    const range = index === last ? `bytes=${start}-` : `bytes=${start}-${start + length - 1}`;

    for (let tries = 1; !failure; tries++) {
      const used = link;
      let answer: PartAnswer | null = null;
      const request = device.fetch(index, used, range, (bytes, expected) => {
        // Storage that ignores ranges answers each with the whole file. This
        // is where that first shows, before it has all come four times over.
        if (index !== last && expected > length) {
          fail(new PartsRefused());
          return;
        }
        written[index] = bytes;
        onBytes?.(written.reduce((sum, n) => sum + n, 0));
      });
      running.add(request);
      try {
        answer = await request.answer;
      } catch {
        // No answer: the connection, not the file.
      } finally {
        running.delete(request);
      }
      if (failure) return;

      const status = answer?.status;
      if (answer && status === 206 && accept(index, answer)) return;
      // The whole file after all, or a range past the end of a shorter one.
      if (status === 200 || status === 416) throw new PartsRefused();
      if (status !== undefined && mayHaveExpired(status)) {
        await renewed(used, status);
        continue;
      }
      if (status !== undefined && status !== 206 && status < 500 && status !== 429) {
        throw new DownloadFailed(status);
      }
      if (tries >= TRIES) throw new DownloadFailed(status);
      await device.wait(1000 * tries);
    }
  };

  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < count && !failure) {
      const index = next++;
      try {
        await fetchPart(index);
        arrived[index].resolve();
      } catch (error) {
        fail(error);
      }
    }
  };
  for (let i = 0; i < Math.min(Math.max(1, started), count); i++) void worker();

  // Awaited here and nowhere else, so that by the time a failure reaches the
  // caller nothing is still writing to the file it is about to remove.
  try {
    for (let index = 0; index < count; index++) {
      await arrived[index].promise;
      try {
        await device.append(index);
      } catch (error) {
        fail(error);
        throw error;
      }
    }
  } finally {
    signal?.removeEventListener('abort', stop);
  }
  return object!.total;
}
