import type { Readable } from 'node:stream';
import type { Socket } from 'node:net';

/** A read from storage that nothing moved on for too long, and was closed. */
export class StorageStalledError extends Error {
  constructor(ms: number) {
    super(`Nothing was read from storage for ${Math.round(ms / 1000)} seconds`);
    this.name = 'StorageStalledError';
  }
}

/** The connection under a response body, or under the SDK's checksum wrapper around one. */
function socketOf(body: Readable): Socket | undefined {
  const { socket, source } = body as Readable & { socket?: Socket; source?: { socket?: Socket } };
  return socket ?? source?.socket;
}

/**
 * Closes `body` once its connection has been still for `ms`, whoever's fault
 * that is: storage that has stopped sending, or a reader who has stopped
 * reading. Calls `onStalled` when it does.
 *
 * The second is what this is really for. A body nobody reads fills its
 * buffers and then sits there, and its connection with it, until the process
 * ends: neither side ever sends anything again, so nothing times out. Every
 * known way to leave one behind is closed at its source; this is so that the
 * next one costs a connection for a few minutes instead of for good.
 *
 * A body read slowly is left alone, since any byte at all starts the time
 * again. One waiting its turn in a zip can be closed here, and is opened
 * again from where it was when its turn comes (see bytesOf in zip.ts).
 */
export function closeWhenIdle(body: Readable, ms: number, onStalled?: () => void): void {
  const socket = socketOf(body);
  if (!socket || body.destroyed) return;
  const stalled = () => {
    onStalled?.();
    body.destroy(new StorageStalledError(ms));
  };
  socket.setTimeout(ms);
  socket.on('timeout', stalled);
  // The connection outlives this body: it goes back to the pool for the next.
  body.once('close', () => {
    socket.off('timeout', stalled);
    // Unless the pool has set its own time for keeping it already.
    if (!socket.destroyed && socket.timeout === ms) socket.setTimeout(0);
  });
}
