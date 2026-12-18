/**
 * "Back to the top of the feed": asked by whoever just put something there.
 *
 * After Post, the form goes back to the Feed tab, which kept its scroll
 * position, so the new post was out of view above and nothing said it had
 * gone up (board 298). The form asks here; the feed, when it is mounted,
 * scrolls to the top. A feed mounted afterwards starts at the top anyway, so
 * a request nobody was listening for is simply dropped.
 */

type Listener = () => void;

const listeners = new Set<Listener>();

/** Scrolls every mounted feed to the top. */
export function askFeedTop(): void {
  for (const listener of listeners) listener();
}

/** For the feed. Returns the unsubscribe. */
export function onFeedTop(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
