import type { Server } from 'node:http';

/**
 * Takes no more connections, and resolves when what is being sent has been,
 * or after `withinMs`, when the rest are cut off. Resolves to how many were.
 */
export async function finishResponses(server: Server, withinMs: number): Promise<number> {
  const done = new Promise<void>((resolve) => server.close(() => resolve()));
  // Again and again: a connection that is kept open is idle only once what it
  // is sending now has been sent.
  const idle = setInterval(() => server.closeIdleConnections(), 250);
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<'late'>((resolve) => {
    timer = setTimeout(() => resolve('late'), withinMs);
  });
  const outcome = await Promise.race([done, late]);
  clearTimeout(timer);
  clearInterval(idle);
  if (outcome !== 'late') return 0;
  const cut = await new Promise<number>((resolve) =>
    server.getConnections((_err, count) => resolve(count ?? 0)),
  );
  server.closeAllConnections();
  await done;
  return cut;
}
