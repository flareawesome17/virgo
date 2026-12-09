/** What a folder holds, before it is added: the Add dialog's counts. */
import { stat } from 'node:fs/promises';
import { isAbsolute, resolve } from 'node:path';
import { rootByPath } from '@/lib/library/catalog';
import { inspectFolder } from '@/lib/library/jobs';
import { jsonError, NO_STORE, refusal } from '@/lib/library/guard';
import type { FolderInspection } from '@/lib/library/types';

export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  const refused = refusal(request);
  if (refused) return refused;
  const body = (await request.json().catch(() => null)) as { path?: unknown } | null;
  if (!body || typeof body.path !== 'string' || !isAbsolute(body.path)) return jsonError(400, 'Choose a folder.');
  const path = resolve(body.path);
  const info = await stat(path).catch(() => null);
  if (!info?.isDirectory()) return jsonError(404, 'That folder isn’t there.');
  const found = await inspectFolder(path);
  const out: FolderInspection = { ...found, existing: rootByPath(path)?.id ?? null };
  return Response.json(out, { headers: NO_STORE });
}
