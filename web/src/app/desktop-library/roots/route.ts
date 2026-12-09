/**
 * The folders in the Library: list them, add one, take one out.
 * Taking a folder out forgets its photos and their cull; the files are not touched.
 */
import { existsSync } from 'node:fs';
import { rm, stat } from 'node:fs/promises';
import { basename, isAbsolute, relative, resolve } from 'node:path';
import { addRoot, removeRoot, rootCounts, roots, thumbPath } from '@/lib/library/catalog';
import { copyRoot, scanSoon } from '@/lib/library/jobs';
import { idFrom, jsonError, NO_STORE, refusal } from '@/lib/library/guard';
import type { LibraryRoot } from '@/lib/library/types';

export const dynamic = 'force-dynamic';

export async function GET(request: Request): Promise<Response> {
  const refused = refusal(request);
  if (refused) return refused;
  const out: LibraryRoot[] = roots().map((r) => {
    const { count, folders } = rootCounts(r.id);
    return {
      id: r.id,
      path: r.path,
      name: r.name,
      count,
      online: existsSync(r.path),
      writeXmp: r.writeXmp,
      folders,
      scannedAt: r.scannedAt,
    };
  });
  return Response.json(out, { headers: NO_STORE });
}

/** `inner` is `outer` or inside it. */
function within(inner: string, outer: string): boolean {
  const rel = relative(outer, inner);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

export async function POST(request: Request): Promise<Response> {
  const refused = refusal(request);
  if (refused) return refused;
  const body = (await request.json().catch(() => null)) as {
    path?: unknown; exclude?: unknown; writeXmp?: unknown; copyTo?: unknown;
  } | null;
  if (!body || typeof body.path !== 'string' || !isAbsolute(body.path)) return jsonError(400, 'Choose a folder.');
  const path = resolve(body.path);
  const info = await stat(path).catch(() => null);
  if (!info?.isDirectory()) return jsonError(400, 'That folder isn’t there.');

  for (const r of roots()) {
    if (within(path, r.path)) return jsonError(409, `It’s already in the library, in “${r.name}”.`);
    if (within(r.path, path)) return jsonError(409, `“${r.name}” is inside it and already in the library. Take that one out first.`);
  }

  let copyTo: string | null = null;
  if (typeof body.copyTo === 'string' && body.copyTo) {
    if (!isAbsolute(body.copyTo)) return jsonError(400, 'Choose where the copy goes.');
    copyTo = resolve(body.copyTo);
    if (within(copyTo, path)) return jsonError(400, 'The copy can’t go inside the folder it copies.');
  }
  const exclude = Array.isArray(body.exclude) ? body.exclude.filter((e): e is string => typeof e === 'string') : [];

  const id = addRoot({ path, name: basename(path) || path, exclude, writeXmp: body.writeXmp !== false, copyTo });
  scanSoon(id);
  if (copyTo) void copyRoot(id, copyTo);
  return Response.json({ id }, { status: 201, headers: NO_STORE });
}

export async function DELETE(request: Request): Promise<Response> {
  const refused = refusal(request);
  if (refused) return refused;
  const id = idFrom(new URL(request.url).searchParams.get('id'));
  if (!id) return jsonError(400, 'Which folder?');
  const ids = removeRoot(id);
  // Its thumbnails, after the answer: thousands of deletes need not hold it up.
  void Promise.all(ids.map((photo) => rm(thumbPath(photo).file, { force: true }).catch(() => undefined)));
  return new Response(null, { status: 204, headers: NO_STORE });
}

