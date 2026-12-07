/**
 * Fetching a file into the page while counting it in, for Save.
 *
 * Kept apart from the button so the two ways a save can fail are decided in
 * one place, and can be tested without a browser.
 */

/** The storage answered, and the answer was no. */
export class HttpError extends Error {
  readonly status: number;

  constructor(status: number) {
    super(`HTTP ${status}`);
    this.status = status;
  }
}

/**
 * The storage answered and started sending, then stopped short.
 *
 * Not a sign that the page may not read the file: it was reading it. Saving
 * it again some other way would hide that this copy never arrived.
 */
export class DownloadInterrupted extends Error {
  readonly received: number;
  readonly expected: number | null;

  constructor(received: number, expected: number | null, options?: { cause?: unknown }) {
    super(expected ? `The download stopped at ${received} of ${expected} bytes.` : 'The download stopped part way.', options);
    this.received = received;
    this.expected = expected;
  }
}

/**
 * The file at `url` as a Blob, calling `onPercent` as it comes in.
 *
 * Throws HttpError for a refusal and DownloadInterrupted when the body broke
 * off or came up short. Anything else, a fetch that never got an answer the
 * page may read, is thrown as fetch threw it.
 *
 * The bytes go straight into the browser's own Blob, not into an array of
 * chunks here first. Holding the chunks and then copying them into a Blob
 * kept two copies of the file in memory at the end, about 2 GB for a 1 GB
 * film; a Blob the browser builds itself is one copy, which Chrome can also
 * keep on disk.
 */
export async function fetchWithProgress(
  url: string,
  expected: number,
  onPercent: (percent: number) => void,
  fetchImpl: typeof fetch = fetch,
): Promise<Blob> {
  const response = await fetchImpl(url, { credentials: 'omit' });
  if (!response.ok) throw new HttpError(response.status);
  // Content-Length is the size on the wire. It can only be smaller than what
  // arrives (compression), never larger, so fewer bytes than it means a cut.
  const length = Number(response.headers.get('content-length')) || null;
  const total = length ?? expected;
  const type = response.headers.get('content-type') ?? '';

  let received = 0;
  let last = -1;
  const counter = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      received += chunk.byteLength;
      if (total) {
        const percent = Math.min(99, Math.floor((received / total) * 100));
        if (percent !== last) {
          last = percent;
          onPercent(percent);
        }
      }
      controller.enqueue(chunk);
    },
  });

  let blob: Blob;
  try {
    blob = response.body
      ? await new Response(response.body.pipeThrough(counter), { headers: type ? { 'content-type': type } : {} }).blob()
      : await response.blob();
  } catch (error) {
    throw new DownloadInterrupted(received, length, { cause: error });
  }
  if (length && blob.size < length) throw new DownloadInterrupted(blob.size, length);
  return blob;
}
