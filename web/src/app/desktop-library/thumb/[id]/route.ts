/**
 * Grid thumbnails, kept in the app's data folder.
 *
 * The page makes them, from the embedded preview, in workers that resize with
 * the browser's own JPEG decoder; this route only keeps and serves them. About
 * 30 KB each: 12,000 photos cost under 400 MB, and the grid never has to
 * decode a 24-megapixel JPEG to draw a 200-pixel square.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { photoFile, setThumb, thumbPath } from '@/lib/library/catalog';
import { idFrom, jsonError, NO_STORE, refusal } from '@/lib/library/guard';

export const dynamic = 'force-dynamic';

const MAX = 2 * 1024 * 1024;

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const refused = refusal(request, { image: true });
  if (refused) return refused;
  const id = idFrom((await params).id);
  if (!id) return new Response(null, { status: 404 });
  const body = await readFile(thumbPath(id).file).catch(() => null);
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
  const body = new Uint8Array(await request.arrayBuffer());
  if (body.length < 4 || body.length > MAX || body[0] !== 0xff || body[1] !== 0xd8) {
    return jsonError(400, 'Not a thumbnail.');
  }
  const { dir, file } = thumbPath(id);
  await mkdir(dir, { recursive: true });
  await writeFile(`${file}.partial`, body);
  await rename(`${file}.partial`, file);
  setThumb(id, true);
  return new Response(null, { status: 204, headers: NO_STORE });
}
