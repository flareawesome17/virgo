/**
 * A photo's embedded preview: the JPEG the camera put inside the RAW, read
 * straight out of it and turned the right way up (see oriented-jpeg.ts). What
 * the loupe and compare show, and what thumbnails are made from.
 *
 * Its address carries the file's modified time, so it is cached for good;
 * a changed file is a new address.
 */
import { readFile } from 'node:fs/promises';
import { photoFile } from '@/lib/library/catalog';
import { fileSource } from '@/lib/library/jobs';
import { idFrom, refusal } from '@/lib/library/guard';
import { orientedJpeg } from '@/lib/library/oriented-jpeg';

export const dynamic = 'force-dynamic';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const refused = refusal(request, { image: true });
  if (refused) return refused;
  const id = idFrom((await params).id);
  const file = id ? photoFile(id) : null;
  if (!file?.preview) return new Response(null, { status: 404 });

  const etag = `"${file.id}-${file.mtime}"`;
  if (request.headers.get('if-none-match') === etag) return new Response(null, { status: 304, headers: { ETag: etag } });

  let jpeg: Uint8Array;
  try {
    const { offset, length } = file.preview;
    jpeg = offset === 0 && length === file.size
      ? new Uint8Array(await readFile(file.path))
      : await fileSource(file.path, file.size, (s) => s.read(offset, length));
  } catch {
    // The drive went away, or the file did.
    return new Response(null, { status: 404 });
  }
  const body = orientedJpeg(jpeg, file.orientation);
  return new Response(body as unknown as BodyInit, {
    headers: {
      'Content-Type': 'image/jpeg',
      'Content-Length': String(body.length),
      'Cache-Control': 'private, max-age=31536000, immutable',
      ETag: etag,
    },
  });
}
