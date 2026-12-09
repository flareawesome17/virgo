import { FinderError, findSubject, NATIVE_INPUT_BYTES, type NativeProgress } from '@/lib/photo-edit/native-finder';

/**
 * The desktop app's photo editor asking this server, which runs on the same
 * computer, for a photo's subject (Phase 4b). See native-finder.ts for why it
 * is found here rather than in the page.
 *
 * The body is the photo squeezed to the model's square, as RGBA bytes; the
 * matte's size is in the query. The answer streams as lines of JSON: progress
 * while the model downloads and runs, then the matte as base64.
 *
 * Only the app's own page may ask. The server listens on 127.0.0.1, which any
 * web page in the user's browser can send requests to, and each one costs
 * seconds of every core and possibly a 224 MB download:
 * - the X-Virgo-Editor header makes a request from another origin a CORS
 *   preflight, which nothing here answers, so the browser never sends it;
 * - Sec-Fetch-Site refuses a cross-site request outright where the browser
 *   says so;
 * - the Host check refuses a name that merely resolves to 127.0.0.1 (DNS
 *   rebinding), which would otherwise count as same-origin.
 *
 * Anywhere but the desktop build there is nothing here.
 */
export const dynamic = 'force-dynamic';

const LOCAL_HOST = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/;

function refuse(status: number, message: string): Response {
  return Response.json({ message }, { status, headers: { 'Cache-Control': 'no-store' } });
}

function size(value: string | null): number | null {
  const n = Number(value);
  return Number.isInteger(n) && n >= 8 && n <= 1024 ? n : null;
}

export async function POST(request: Request): Promise<Response> {
  if (process.env.NEXT_PUBLIC_VIRGO_DESKTOP !== '1') return new Response(null, { status: 404 });

  const headers = request.headers;
  const site = headers.get('sec-fetch-site');
  if (
    headers.get('x-virgo-editor') !== '1' ||
    (site && site !== 'same-origin') ||
    !LOCAL_HOST.test(headers.get('host') ?? '')
  ) {
    return refuse(403, 'Not from this app.');
  }

  const url = new URL(request.url);
  const width = size(url.searchParams.get('width'));
  const height = size(url.searchParams.get('height'));
  if (!width || !height) return refuse(400, 'The matte size is missing.');

  if (Number(headers.get('content-length')) !== NATIVE_INPUT_BYTES) return refuse(413, 'The photo is the wrong size.');
  const input = new Uint8Array(await request.arrayBuffer());
  if (input.length !== NATIVE_INPUT_BYTES) return refuse(400, 'The photo is the wrong size.');

  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (line: object) => {
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(line)}\n`));
        } catch {
          // The editor stopped listening; the work still finishes, and is
          // simply not sent.
        }
      };
      try {
        const matte = await findSubject(input, { width, height }, (p: NativeProgress) => send({ type: 'progress', ...p }));
        send({ type: 'done', width, height, matte: Buffer.from(matte).toString('base64') });
      } catch (err) {
        const message =
          err instanceof FinderError ? err.message : 'The subject finder stopped. Try again.';
        if (!(err instanceof FinderError)) console.error('desktop-editor/subject:', err);
        send({ type: 'failed', message });
      }
      try {
        controller.close();
      } catch {
        // Already closed by a cancelled request.
      }
    },
  });

  return new Response(body, {
    headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}
