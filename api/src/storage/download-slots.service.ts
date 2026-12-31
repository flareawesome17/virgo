import { Injectable } from '@nestjs/common';

/**
 * Downloads one visitor may have running from storage at once.
 *
 * Each holds one of the connections kept for downloads (64; see
 * StorageService), or two for a zip sent as it is made, for as long as its
 * client takes to read it. Without a limit one visitor with 64 slow ones left
 * everybody else's waiting. Twice what the gallery's own "Download all" asks
 * for on a phone, so that two phones on one connection never meet it.
 */
export const DOWNLOADS_PER_VISITOR = 6;

/** What someone past that is told, where there is nothing better to do for them. */
export const TOO_MANY_DOWNLOADS_MESSAGE = `You already have ${DOWNLOADS_PER_VISITOR} downloads running. Wait for one to finish, then try again.`;

/** Gives the place back. Safe to call more than once. */
export type ReleaseSlot = () => void;

interface Visitor {
  running: number;
  /** Those waiting for a place, longest first. */
  line: (() => void)[];
}

/**
 * Who has how many downloads running from storage.
 *
 * Only what reads from storage takes a place. A file or a zip already on this
 * host's disk holds none of its connections, however slowly it is sent.
 *
 * In memory, for this process alone, and on purpose: the connections it shares
 * out are this process's own, and a restart ends the downloads that were being
 * counted. So a visitor whose downloads are spread over two download workers
 * may have twice as many running, from twice the connections.
 */
@Injectable()
export class DownloadSlotsService {
  private readonly byVisitor = new Map<string, Visitor>();

  /** How many visitors have a download running. */
  get visitors(): number {
    return this.byVisitor.size;
  }

  /**
   * A place for one more download, or null when this visitor has as many as
   * they may. A visitor is an address (`visitorOf`) or, signed in, an account
   * (`user:<id>`): one office line is many photographers. With `waitMs`, waits that long for one of theirs to finish
   * first; `signal` is them leaving, which ends the wait.
   *
   * Whoever gets a place must release it, however the download ends.
   */
  async take(
    visitor: string,
    { waitMs = 0, signal }: { waitMs?: number; signal?: AbortSignal } = {},
  ): Promise<ReleaseSlot | null> {
    if (signal?.aborted) return null;
    const entry = this.byVisitor.get(visitor) ?? { running: 0, line: [] };
    if (entry.running < DOWNLOADS_PER_VISITOR) {
      entry.running += 1;
      this.byVisitor.set(visitor, entry);
      return this.releaser(visitor, entry);
    }
    if (waitMs <= 0) return null;
    return new Promise((resolve) => {
      const settle = (place: ReleaseSlot | null) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', leave);
        resolve(place);
      };
      const next = () => settle(this.releaser(visitor, entry));
      const leave = () => {
        entry.line.splice(entry.line.indexOf(next), 1);
        settle(null);
      };
      const timer = setTimeout(leave, waitMs);
      signal?.addEventListener('abort', leave, { once: true });
      entry.line.push(next);
    });
  }

  private releaser(visitor: string, entry: Visitor): ReleaseSlot {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      // Straight to the next in line: counted down first, a newcomer could
      // take it from under them.
      const next = entry.line.shift();
      if (next) {
        next();
        return;
      }
      entry.running -= 1;
      if (entry.running === 0) this.byVisitor.delete(visitor);
    };
  }
}
