import type { Response } from 'express';

/**
 * A signal that aborts when the client of `res` leaves, and has already
 * aborted when they left before this was called.
 *
 * Ask for it *before* waiting on storage. A response says 'close' once. Code
 * that waited for storage first and listened afterwards never heard it from a
 * client who had left in between, and kept the read open for nobody, for
 * ever. Each one held one of the API's connections to storage; fifty of them
 * stopped every download, zip and thumbnail (2026-12-27 to 12-31).
 *
 * It also aborts once the response has been sent in full, when there is
 * nothing left to stop.
 */
export function clientGone(res: Response): AbortSignal {
  const gone = new AbortController();
  if (res.destroyed) gone.abort();
  else res.once('close', () => gone.abort());
  return gone.signal;
}
