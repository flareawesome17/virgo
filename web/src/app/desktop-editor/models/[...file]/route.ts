/**
 * The sky finder and its runtime, from the desktop app's own folder (L2a), so
 * Sky and Background masks work with no internet once they have come down.
 *
 * The first request for a file downloads it from Virgo's storage and passes
 * it on as it arrives, so the page shows the download's progress as before;
 * it is kept only once its SHA-256 matches. Every request after that is read
 * from the disk. The page loads them from its own origin, so the storage's
 * CORS rules no longer matter to the desktop app.
 *
 * Only the files in PAGE_FILES, and only for the app's own page (see
 * lib/library/guard.ts: a module import cannot carry a header, so this is the
 * Sec-Fetch-Site and Host check). Anywhere but the desktop build, nothing.
 */
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { jsonError, refusal } from '@/lib/library/guard';
import { modelsBase, PAGE_FILES } from '@/lib/photo-edit/detect-models';
import { modelsDir } from '@/lib/photo-edit/native-finder';

export const dynamic = 'force-dynamic';

/** How long the storage may say nothing, before the answer or between parts of the file. */
const QUIET_MS = 30_000;

/** Downloads in flight, so a second request waits for the first rather than starting another. */
const holder = globalThis as unknown as { __virgoModelDownloads?: Map<string, Promise<void>> };
const downloads = (holder.__virgoModelDownloads ??= new Map());

function served(path: string, spec: { bytes: number; type: string }): Response {
  const stream = Readable.toWeb(createReadStream(path)) as ReadableStream<Uint8Array>;
  return new Response(stream, {
    headers: { 'Content-Type': spec.type, 'Content-Length': String(spec.bytes), 'Cache-Control': 'no-store' },
  });
}

export async function GET(request: Request, { params }: { params: Promise<{ file: string[] }> }): Promise<Response> {
  const refused = refusal(request, { image: true });
  if (refused) return refused;
  const name = (await params).file.join('/');
  const spec = Object.hasOwn(PAGE_FILES, name) ? PAGE_FILES[name] : null;
  if (!spec) return new Response(null, { status: 404 });

  const path = join(modelsDir(), ...name.split('/'));
  // Only ever renamed into place after its hash matched.
  if (existsSync(path) && statSync(path).size === spec.bytes) return served(path, spec);

  const running = downloads.get(name);
  if (running) {
    await running.catch(() => {});
    if (existsSync(path) && statSync(path).size === spec.bytes) return served(path, spec);
    return jsonError(503, 'The download stopped. Try again.');
  }

  // A connection that goes quiet is given up on, so the page says so rather than waiting for ever.
  const abort = new AbortController();
  let quiet: ReturnType<typeof setTimeout> | undefined;
  const heard = () => {
    clearTimeout(quiet);
    quiet = setTimeout(() => abort.abort(new Error('no answer')), QUIET_MS);
  };
  heard();
  let upstream: Response;
  try {
    upstream = await fetch(`${modelsBase()}/${name}`, { cache: 'no-store', signal: abort.signal });
  } catch (err) {
    clearTimeout(quiet);
    console.warn(`[editor models] ${name}:`, err instanceof Error ? err.message : err);
    return jsonError(503, 'The sky finder needs one download. Connect to the internet and try again; after that it works offline.');
  }
  if (!upstream.ok || !upstream.body) {
    clearTimeout(quiet);
    await upstream.body?.cancel().catch(() => {});
    return jsonError(502, `Couldn’t download the sky finder (${upstream.status}). Try again later.`);
  }

  mkdirSync(dirname(path), { recursive: true });
  const partial = `${path}.part`;
  const file = createWriteStream(partial);
  const hash = createHash('sha256');
  let loaded = 0;
  let settle!: (ok: boolean) => void;
  const done = new Promise<void>((resolve, reject) => {
    settle = (ok) => (ok ? resolve() : reject(new Error('download failed')));
  });
  done.catch(() => {}).finally(() => downloads.delete(name));
  downloads.set(name, done);

  const fail = () => {
    clearTimeout(quiet);
    file.destroy();
    rmSync(partial, { force: true });
    settle(false);
  };
  const reader = upstream.body.getReader();
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done: ended, value } = await reader.read();
        if (ended) {
          clearTimeout(quiet);
          await new Promise<void>((resolve, reject) => file.end((err?: Error | null) => (err ? reject(err) : resolve())));
          if (loaded === spec.bytes && hash.digest('hex') === spec.sha256) {
            renameSync(partial, path);
            settle(true);
          } else {
            rmSync(partial, { force: true });
            settle(false);
          }
          controller.close();
          return;
        }
        heard();
        loaded += value.byteLength;
        hash.update(value);
        if (!file.write(value)) await new Promise<void>((resolve) => file.once('drain', () => resolve()));
        controller.enqueue(value);
      } catch (err) {
        fail();
        controller.error(err);
      }
    },
    cancel() {
      // The page went away mid-download: nothing half-written is kept.
      void reader.cancel().catch(() => {});
      fail();
    },
  });
  return new Response(body, {
    headers: { 'Content-Type': spec.type, 'Content-Length': String(spec.bytes), 'Cache-Control': 'no-store' },
  });
}
