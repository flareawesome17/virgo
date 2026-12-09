/**
 * A photo's own file, read straight from the drive, for the editor to develop
 * (L2a). Nothing is copied; the editor reads it as it reads an album photo's
 * original, without the internet.
 *
 * A JSON-style guard, not the image one: only the editor's fetch asks for it,
 * and that carries X-Virgo-Library.
 */
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { photoFile } from '@/lib/library/catalog';
import { idFrom, jsonError, refusal } from '@/lib/library/guard';

export const dynamic = 'force-dynamic';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const refused = refusal(request);
  if (refused) return refused;
  const id = idFrom((await params).id);
  const file = id ? photoFile(id) : null;
  if (!file) return jsonError(404, 'This photo isn’t in the Library any more.');
  let size: number;
  try {
    size = (await stat(file.path)).size;
  } catch {
    return jsonError(404, 'This photo’s drive isn’t connected, or the file was moved.');
  }
  const stream = Readable.toWeb(createReadStream(file.path)) as ReadableStream<Uint8Array>;
  return new Response(stream, {
    headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(size),
      'Cache-Control': 'no-store',
    },
  });
}
