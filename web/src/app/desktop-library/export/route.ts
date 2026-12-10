/**
 * Export to a folder: the page draws each photo with its edit and hands the
 * JPEG here, which writes it into the folder the person chose.
 *
 * Nothing already there is replaced: a name that is taken gets " (2)" and so
 * on, so exporting twice into the same folder keeps both. GET checks the
 * folder before an export starts, so a typo or an unplugged drive says so in
 * the dialog rather than on the first photo.
 */
import { stat, unlink, writeFile } from 'node:fs/promises';
import { basename, isAbsolute, join, resolve } from 'node:path';
import { jsonError, NO_STORE, refusal } from '@/lib/library/guard';
import { numberedAgain, safeFileName } from '@/lib/library/export-plan';

export const dynamic = 'force-dynamic';

/** Larger than any JPEG the editor makes (a 100-megapixel photo at quality 100 is about 60 MB). */
const MAX_BYTES = 256 * 1024 * 1024;
/** Tries at a free name before giving up. */
const MAX_TRIES = 1000;

async function folderFrom(url: URL): Promise<string | Response> {
  const dir = url.searchParams.get('dir') ?? '';
  if (!dir || !isAbsolute(dir)) return jsonError(400, 'Choose a folder to export to.');
  const path = resolve(dir);
  const found = await stat(path).catch(() => null);
  if (!found) return jsonError(404, 'That folder isn’t there. Its drive may be unplugged.');
  if (!found.isDirectory()) return jsonError(400, 'That’s a file, not a folder.');
  return path;
}

export async function GET(request: Request): Promise<Response> {
  const refused = refusal(request);
  if (refused) return refused;
  const folder = await folderFrom(new URL(request.url));
  if (folder instanceof Response) return folder;
  return Response.json({ dir: folder }, { headers: NO_STORE });
}

export async function POST(request: Request): Promise<Response> {
  const refused = refusal(request);
  if (refused) return refused;
  const url = new URL(request.url);
  const folder = await folderFrom(url);
  if (folder instanceof Response) return folder;

  const asked = safeFileName(basename(url.searchParams.get('name') ?? ''));
  const name = /\.jpe?g$/i.test(asked) ? asked : `${asked}.jpg`;
  const body = new Uint8Array(await request.arrayBuffer());
  if (body.length < 4 || body.length > MAX_BYTES || body[0] !== 0xff || body[1] !== 0xd8) {
    return jsonError(400, 'That isn’t a JPEG.');
  }

  for (let n = 1; n <= MAX_TRIES; n++) {
    const tried = n === 1 ? name : numberedAgain(name, n);
    const path = join(folder, tried);
    try {
      // 'wx' fails when the name is taken, so nothing is ever written over.
      await writeFile(path, body, { flag: 'wx' });
      return Response.json({ name: tried, path }, { status: 201, headers: NO_STORE });
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'EEXIST') continue;
      await unlink(path).catch(() => undefined);
      if (code === 'ENOSPC') return jsonError(507, 'The drive is full.');
      if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') return jsonError(403, 'Virgo can’t write to that folder. Choose another.');
      return jsonError(500, 'The photo couldn’t be written to the folder.');
    }
  }
  return jsonError(409, 'Too many photos in that folder have this name.');
}
