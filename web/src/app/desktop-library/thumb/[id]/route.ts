/**
 * Grid thumbnails, kept in the app's data folder.
 *
 * The page makes them, from the embedded preview, in workers that resize with
 * the browser's own JPEG decoder; this route only keeps and serves them. About
 * 30 KB each: 12,000 photos cost under 400 MB, and the grid never has to
 * decode a 24-megapixel JPEG to draw a 200-pixel square.
 *
 * Edited photos have a second one with the edit on it (L2b), drawn by the
 * editor after each save: `?edit=<the edit's updated_at>` keeps it, and the
 * grid asks for it with `?e=` while the catalog says it shows the edit there
 * is now (LibraryPhoto.et).
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { editedThumbPath, photoFile, setEditedThumb, setThumb, thumbPath } from '@/lib/library/catalog';
import { idFrom, jsonError, NO_STORE, refusal } from '@/lib/library/guard';
import { bumpRevision } from '@/lib/library/jobs';

export const dynamic = 'force-dynamic';

const MAX = 2 * 1024 * 1024;

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const refused = refusal(request, { image: true });
  if (refused) return refused;
  const id = idFrom((await params).id);
  if (!id) return new Response(null, { status: 404 });
  const edited = new URL(request.url).searchParams.has('e');
  const body = (edited ? await readFile(editedThumbPath(id).file).catch(() => null) : null) ?? (await readFile(thumbPath(id).file).catch(() => null));
  if (!body) return new Response(null, { status: 404, headers: NO_STORE });
  return new Response(new Uint8Array(body) as unknown as BodyInit, {
    headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=31536000, immutable' },
  });
}

export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const refused = refusal(request);
  if (refused) return refused;
  const id = idFrom((await params).id);
  if (!id || !photoFile(id)) return jsonError(404, 'No such photo.');
  const editParam = new URL(request.url).searchParams.get('edit');
  const editAt = editParam == null ? null : Number(editParam);
  if (editAt != null && !(Number.isSafeInteger(editAt) && editAt > 0)) return jsonError(400, 'Not an edit.');
  const body = new Uint8Array(await request.arrayBuffer());
  if (body.length < 4 || body.length > MAX || body[0] !== 0xff || body[1] !== 0xd8) {
    return jsonError(400, 'Not a thumbnail.');
  }
  const { dir, file } = editAt == null ? thumbPath(id) : editedThumbPath(id);
  await mkdir(dir, { recursive: true });
  await writeFile(`${file}.partial`, body);
  await rename(`${file}.partial`, file);
  if (editAt == null) setThumb(id, true);
  // The edit moved on while this was drawn: kept, but the grid shows it only
  // once a thumbnail for the newer edit marks it.
  else if (!setEditedThumb(id, editAt)) return new Response(null, { status: 409, headers: NO_STORE });
  // The grid reads the catalog again and asks for this one.
  else bumpRevision();
  return new Response(null, { status: 204, headers: NO_STORE });
}
