/**
 * Develops a camera RAW file for the photo editor, in the desktop app (L2b).
 *
 * GET ?id=<Library photo>: the file straight from its drive.
 * POST, the file as the body: an album photo the page has downloaded.
 * Both take ?half=1 (a quarter of the pixels, for editing) and ?edge=<long
 * edge to fit, 0 for as developed).
 *
 * The answer is the pixels (16-bit linear sRGB, little-endian), with what
 * describes them in X-Virgo-Raw (URI-encoded JSON). See
 * lib/photo-edit/native-raw.ts; the page reads it with readDeveloped
 * (lib/photo-edit/raw.ts).
 *
 * The JSON guard: only the editor's fetch asks, and it carries X-Virgo-Library.
 * Anywhere but the desktop build, nothing.
 */
import { existsSync } from 'node:fs';
import { photoFile } from '@/lib/library/catalog';
import { idFrom, jsonError, refusal } from '@/lib/library/guard';
import { DecoderFailed, developNative } from '@/lib/photo-edit/native-raw';

export const dynamic = 'force-dynamic';

/** Larger than any texture a graphics card takes. */
const MAX_EDGE = 65536;

function optionsFrom(url: URL): { half: boolean; maxEdge: number } | null {
  const edge = Number(url.searchParams.get('edge') ?? '0');
  if (!Number.isInteger(edge) || edge < 0 || edge > MAX_EDGE) return null;
  return { half: url.searchParams.get('half') === '1', maxEdge: edge };
}

async function answer(
  request: Request,
  input: { path: string } | { body: ReadableStream<Uint8Array> },
  options: { half: boolean; maxEdge: number },
): Promise<Response> {
  try {
    const { header, pixels, bytes } = await developNative(input, options, request.signal);
    return new Response(pixels, {
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(bytes),
        'Cache-Control': 'no-store',
        'X-Virgo-Raw': encodeURIComponent(JSON.stringify(header)),
      },
    });
  } catch (err) {
    if (err instanceof DecoderFailed) return jsonError(err.status, err.message);
    return jsonError(500, 'This RAW file could not be opened.');
  }
}

export async function GET(request: Request): Promise<Response> {
  const refused = refusal(request);
  if (refused) return refused;
  const url = new URL(request.url);
  const options = optionsFrom(url);
  const id = idFrom(url.searchParams.get('id'));
  if (!options || !id) return jsonError(400, 'That isn’t a photo to develop.');
  const file = photoFile(id);
  if (!file) return jsonError(404, 'This photo isn’t in the Library any more.');
  if (!existsSync(file.path)) return jsonError(404, 'This photo’s drive isn’t connected, or the file was moved.');
  return answer(request, { path: file.path }, options);
}

export async function POST(request: Request): Promise<Response> {
  const refused = refusal(request);
  if (refused) return refused;
  const options = optionsFrom(new URL(request.url));
  if (!options || !request.body) return jsonError(400, 'That isn’t a photo to develop.');
  return answer(request, { body: request.body }, options);
}
