/**
 * Developing camera RAW files in the desktop app (L2b): the app's server runs
 * virgo-raw (desktop/raw), LibRaw built into a program of its own, once per
 * photo. RAW files are edited only in the desktop app; the website has no
 * decoder.
 *
 * The shell tells the server where the program is (VIRGO_RAW_BIN, beside the
 * app's executable). It writes one line of JSON (the size, the photograph's
 * full size, the camera and lens) and then the pixels: 16-bit linear sRGB,
 * little-endian. A RAW that makes LibRaw crash ends that one run, not the
 * server.
 *
 * Server only.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { Readable } from 'node:stream';
import { rawProblem, type DevelopedHeader as DecoderHeader } from './raw';

export class DecoderFailed extends Error {
  /** The HTTP status the route answers with. */
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'DecoderFailed';
    this.status = status;
  }
}

/** The program, when this copy of the app has it. */
export function rawDecoder(): string | null {
  const bin = process.env.VIRGO_RAW_BIN;
  return bin && existsSync(bin) ? bin : null;
}

/**
 * Two at a time. A full-size develop holds a few hundred MB, and the editor
 * never needs more than the photo in hand and the next one.
 */
const MAX_RUNNING = 2;
const holder = globalThis as unknown as { __virgoRawTurns?: { running: number; waiting: (() => void)[] } };
const turns = (holder.__virgoRawTurns ??= { running: 0, waiting: [] });

async function takeTurn(signal: AbortSignal): Promise<() => void> {
  while (turns.running >= MAX_RUNNING && !signal.aborted) {
    await new Promise<void>((resolve, reject) => {
      const go = () => {
        signal.removeEventListener('abort', stop);
        resolve();
      };
      const stop = () => {
        turns.waiting.splice(turns.waiting.indexOf(go), 1);
        reject(new DecoderFailed('Stopped.', 499));
      };
      turns.waiting.push(go);
      signal.addEventListener('abort', stop, { once: true });
    });
  }
  turns.running += 1;
  let given = false;
  return () => {
    if (given) return;
    given = true;
    turns.running -= 1;
    turns.waiting.shift()?.();
  };
}

function parseHeader(line: string): DecoderHeader {
  const header = JSON.parse(line) as DecoderHeader;
  const whole = (n: unknown) => typeof n === 'number' && Number.isInteger(n) && n > 0;
  if (!whole(header.width) || !whole(header.height) || (header.colors !== 1 && header.colors !== 3) || !whole(header.full?.width) || !whole(header.full?.height)) {
    throw new Error('virgo-raw said something unexpected.');
  }
  if (header.camera && !Object.keys(header.camera).length) delete header.camera;
  return header;
}

export interface Developing {
  header: DecoderHeader;
  /** width × height × colors 16-bit values, little-endian. */
  pixels: ReadableStream<Uint8Array>;
  bytes: number;
}

/**
 * Develops a RAW from a file on this computer, or from bytes the page sent.
 * Resolves once the picture's size is known, with its pixels still coming.
 */
export async function developNative(
  input: { path: string } | { body: ReadableStream<Uint8Array> },
  options: { half: boolean; maxEdge: number },
  signal: AbortSignal,
): Promise<Developing> {
  const bin = rawDecoder();
  if (!bin) throw new DecoderFailed('This copy of Virgo can’t develop RAW files: its RAW decoder is missing. Reinstall Virgo to put it back.', 503);
  const release = await takeTurn(signal);
  // An abort before the listener below is added would never reach it.
  if (signal.aborted) {
    release();
    throw new DecoderFailed('Stopped.', 499);
  }

  const args = ['develop', ...(options.half ? ['--half'] : []), '--max-edge', String(options.maxEdge), 'path' in input ? input.path : '-'];
  const child = spawn(bin, args, { stdio: ['body' in input ? 'pipe' : 'ignore', 'pipe', 'pipe'], windowsHide: true });
  // Piped, so both are there.
  const stdout = child.stdout!;
  const stderr = child.stderr!;
  child.once('close', release);
  child.once('error', release);
  const kill = () => child.kill();
  signal.addEventListener('abort', kill, { once: true });
  child.once('close', () => signal.removeEventListener('abort', kill));

  if ('body' in input && child.stdin) {
    // The program stops reading when it fails; the rest of the upload is not wanted.
    child.stdin.on('error', () => {});
    Readable.fromWeb(input.body as Parameters<typeof Readable.fromWeb>[0]).on('error', kill).pipe(child.stdin);
  }

  let errText = '';
  stderr.setEncoding('utf8');
  stderr.on('data', (text: string) => {
    if (errText.length < 4096) errText += text;
  });
  const failure = (code: number | null) => {
    if (signal.aborted) return new DecoderFailed('Stopped.', 499);
    const said = /"code":\s*(-?\d+)/.exec(errText);
    if (said) return new DecoderFailed(rawProblem(Number(said[1])), 422);
    return new DecoderFailed(code === null ? 'The RAW decoder stopped.' : 'This RAW file could not be opened.', 500);
  };

  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const pixels = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
    },
    pull() {
      stdout.resume();
    },
    cancel() {
      kill();
    },
  });

  return new Promise<Developing>((resolve, reject) => {
    let head: Buffer[] = [];
    let header: DecoderHeader | null = null;
    child.once('error', () => reject(new DecoderFailed('The RAW decoder could not be started.', 500)));
    stdout.on('data', (chunk: Buffer) => {
      if (header) {
        controller.enqueue(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength));
        if ((controller.desiredSize ?? 1) <= 0) stdout.pause();
        return;
      }
      head.push(chunk);
      const all = Buffer.concat(head);
      const end = all.indexOf(10);
      if (end < 0) {
        head = [all];
        if (all.length > 64 * 1024) {
          kill();
          reject(new DecoderFailed('The RAW decoder said something unexpected.', 500));
        }
        return;
      }
      try {
        header = parseHeader(all.subarray(0, end).toString('utf8'));
      } catch (err) {
        kill();
        reject(new DecoderFailed(err instanceof Error ? err.message : 'The RAW decoder said something unexpected.', 500));
        return;
      }
      const rest = all.subarray(end + 1);
      if (rest.length) controller.enqueue(new Uint8Array(rest.buffer, rest.byteOffset, rest.byteLength));
      resolve({ header, pixels, bytes: header.width * header.height * header.colors * 2 });
    });
    child.once('close', (code) => {
      if (!header) {
        reject(failure(code));
        return;
      }
      // Already cancelled by the page: nothing to tell it.
      try {
        if (code === 0) controller.close();
        else controller.error(failure(code));
      } catch {}
    });
  });
}
