/**
 * A big file from Virgo's storage in parts, several at once, handed on in
 * order (the editor's finders: 176 MB and 224 MB).
 *
 * The storage gives each connection a speed of its own: measured on
 * 2026-12-10, six at once ran at 130 KB/s to 2.4 MB/s, and the desktop app's
 * single connection fetched the sky finder at 260 KB/s, a quarter of an hour.
 * Asking for ranges side by side, and asking a second time for a part that
 * dawdles, makes the download as fast as the line rather than as slow as the
 * unluckiest connection.
 *
 * Server only.
 */

const PART_BYTES = 4 * 1024 * 1024;
/** Connections at once. */
const PARALLEL = 6;
/** Parts that may wait, finished, for an earlier one: 48 MB at most. */
const AHEAD = 12;
/** How long a connection may say nothing before it is given up on. */
const QUIET_MS = 30_000;
/**
 * A part not in by then is asked for again, and the first answer wins: two
 * seconds, and a second for each MB (a fair connection is several times faster).
 */
const hedgeMs = (bytes: number) => 2_000 + bytes / 1_000;
/** Answers asked for per part, the second ask included. */
const ATTEMPTS = 4;

/** `wrongAnswer`: the storage answered, with the wrong thing; otherwise it never answered. */
export class PartedDownloadError extends Error {
  readonly wrongAnswer: boolean;
  constructor(message: string, wrongAnswer = false) {
    super(message);
    this.wrongAnswer = wrongAnswer;
  }
}

/** Bytes `from` to `to` (inclusive) of `url`. */
async function fetchRange(url: string, from: number, to: number, signal: AbortSignal): Promise<Uint8Array> {
  const abort = new AbortController();
  const stop = () => abort.abort(signal.reason);
  if (signal.aborted) stop();
  else signal.addEventListener('abort', stop, { once: true });
  let quiet: ReturnType<typeof setTimeout> | undefined;
  const heard = () => {
    clearTimeout(quiet);
    quiet = setTimeout(() => abort.abort(new PartedDownloadError('no answer')), QUIET_MS);
  };
  heard();
  try {
    const response = await fetch(url, {
      headers: { Range: `bytes=${from}-${to}` },
      cache: 'no-store',
      signal: abort.signal,
    });
    // A range that is the whole file comes back as an ordinary 200; anything
    // longer than asked for is refused below.
    const fits = response.status === 206 || (response.status === 200 && from === 0);
    if (!fits || !response.body) {
      await response.body?.cancel().catch(() => {});
      throw new PartedDownloadError(`The storage answered ${response.status}.`, true);
    }
    const out = new Uint8Array(to - from + 1);
    let at = 0;
    const reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      heard();
      if (at + value.byteLength > out.length) throw new PartedDownloadError('A part came back too long.', true);
      out.set(value, at);
      at += value.byteLength;
    }
    if (at !== out.length) throw new PartedDownloadError('A part came back short.', true);
    return out;
  } finally {
    clearTimeout(quiet);
    signal.removeEventListener('abort', stop);
  }
}

/** One part, asked for again when it is slow or fails; the first full answer wins. */
function fetchPart(url: string, from: number, to: number, signal: AbortSignal): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const own = new AbortController();
    const stop = () => own.abort(signal.reason);
    let asked = 0;
    let running = 0;
    let settled = false;
    let lastError: unknown = null;
    const settle = (then: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(hedge);
      signal.removeEventListener('abort', stop);
      // The other ask, if one is still running.
      own.abort(new PartedDownloadError('answered'));
      then();
    };
    const ask = () => {
      asked++;
      running++;
      fetchRange(url, from, to, own.signal).then(
        (bytes) => settle(() => resolve(bytes)),
        (err: unknown) => {
          running--;
          lastError = err;
          if (settled) return;
          if (signal.aborted) settle(() => reject(signal.reason));
          else if (asked < ATTEMPTS) ask();
          else if (running === 0) settle(() => reject(lastError));
        },
      );
    };
    if (signal.aborted) {
      reject(signal.reason);
      return;
    }
    signal.addEventListener('abort', stop, { once: true });
    const hedge = setTimeout(() => {
      if (!settled && asked < ATTEMPTS) ask();
    }, hedgeMs(to - from + 1));
    ask();
  });
}

/**
 * The file's bytes in order, a part at a time. Stopping early (break, return,
 * or `signal`) stops every connection.
 */
export async function* partedDownload(url: string, total: number, signal?: AbortSignal): AsyncGenerator<Uint8Array> {
  const own = new AbortController();
  const stop = () => own.abort(signal?.reason);
  if (signal?.aborted) stop();
  else signal?.addEventListener('abort', stop, { once: true });

  const count = Math.ceil(total / PART_BYTES);
  const parts = new Map<number, Promise<Uint8Array>>();
  let started = 0;
  let handed = 0;
  let active = 0;
  const pump = () => {
    while (started < count && active < PARALLEL && started < handed + AHEAD && !own.signal.aborted) {
      const index = started++;
      const from = index * PART_BYTES;
      const to = Math.min(total, from + PART_BYTES) - 1;
      active++;
      const part = fetchPart(url, from, to, own.signal);
      const done = () => {
        active--;
        pump();
      };
      part.then(done, done);
      parts.set(index, part);
    }
  };

  try {
    pump();
    while (handed < count) {
      const bytes = await parts.get(handed)!;
      parts.delete(handed);
      handed++;
      pump();
      yield bytes;
    }
  } finally {
    own.abort(new PartedDownloadError('stopped'));
    signal?.removeEventListener('abort', stop);
  }
}
