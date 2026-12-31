/**
 * The order zips are built in, as every process works it out.
 *
 * - Fair: an owner who has a build running waits for others first, so a
 *   photographer with ten albums cannot take every worker. If nobody else is
 *   waiting they may use them all.
 * - Short first: smaller zips go ahead of big ones, since a small album
 *   finishing in a minute should not wait behind a 10 GB one.
 * - Nobody starves: anything that has waited AGING_SECONDS goes ahead of
 *   smaller, newer ones.
 *
 * CLAIM_ZIP_SQL (zip-store.ts) says the same in SQL, and it is what decides.
 * This copy is for telling a client their place.
 */
export const AGING_SECONDS = 10 * 60;

/** A zip waiting for a builder. */
export interface WaitingZip {
  id: string;
  owner: string;
  files: number;
  queuedAt: Date;
}

function inOrder(waiting: readonly WaitingZip[], now: Date): WaitingZip[] {
  const aged = (z: WaitingZip) =>
    now.getTime() - z.queuedAt.getTime() > AGING_SECONDS * 1000 ? 0 : 1;
  return [...waiting].sort(
    (a, b) =>
      aged(a) - aged(b) || a.files - b.files || a.queuedAt.getTime() - b.queuedAt.getTime(),
  );
}

/**
 * 1 for the next to start; 0 when the zip is not waiting. `running` is the
 * owners of the builds going now, oldest first.
 *
 * Replays the picks rather than reading the sort order, since fairness
 * reorders it: while o1 has a build running, o2's zip goes ahead of o1's
 * smaller ones. Each pick waits for a build to finish, and which one finishes
 * first decides whose builds are still running. That is not known (sizes are
 * often missing, and the storage link's pace varies), so this assumes builds
 * finish in the order they started: the oldest has had the longest to work.
 * When the guess is wrong the place shown changes on the page's next refresh,
 * as it does when a smaller zip joins the queue.
 *
 * How many can run at once is taken from how many are: while anything waits,
 * every builder is busy.
 */
export function placeInLine(
  id: string,
  waiting: readonly WaitingZip[],
  running: readonly string[],
  now = new Date(),
): number {
  if (!waiting.some((zip) => zip.id === id)) return 0;
  const order = inOrder(waiting, now);
  const busy = [...running];
  const builders = Math.max(1, running.length);
  for (let place = 1; ; place++) {
    // Wait for a builder: the oldest builds finish until one is free.
    while (busy.length >= builders) busy.shift();
    const free = order.findIndex((zip) => !busy.includes(zip.owner));
    const [next] = order.splice(Math.max(0, free), 1);
    if (next.id === id) return place;
    busy.push(next.owner);
  }
}
