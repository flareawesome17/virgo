/** What the Library is doing in the background, for the progress bars. */
import { existsSync } from 'node:fs';
import { roots, thumbsLeft } from '@/lib/library/catalog';
import { jobs, revision } from '@/lib/library/jobs';
import { NO_STORE, refusal } from '@/lib/library/guard';
import type { LibraryStatus } from '@/lib/library/types';

export const dynamic = 'force-dynamic';

export async function GET(request: Request): Promise<Response> {
  const refused = refusal(request);
  if (refused) return refused;
  const online = roots().filter((r) => existsSync(r.path)).map((r) => r.id);
  const out: LibraryStatus = { revision: revision(), jobs: jobs(), thumbsLeft: thumbsLeft(online) };
  return Response.json(out, { headers: NO_STORE });
}
