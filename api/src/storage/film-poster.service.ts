import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { Injectable, Logger } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { blurDataUrl } from './blur';
import { scaleLongEdge } from './frame-scale';
import { remoteInputArgs } from './remote-input';
import { Semaphore } from './semaphore';
import { StorageService } from './storage.service';

const run = promisify(execFile);

export function posterKeyFor(key: string): string {
  return `${key.replace(/\.[^./]+$/, '')}-poster.webp`;
}

/**
 * How long ffmpeg may take over one frame.
 *
 * The seek is before the input, so ffmpeg reads the container's index and
 * the one keyframe it needs — a second or two even over B2. One that has not
 * finished by now is not going to.
 */
const GRAB_TIMEOUT_MS = 45_000;

/** Only has to outlast the probe and the grab. */
const SOURCE_URL_TTL_SECONDS = 10 * 60;

/** Grabs at once, across uploads, posts and the backfill. Each is one decode. */
const grabs = new Semaphore(2);

/** A film whose frame failed this often is left with the video icon. */
export const MAX_POSTER_ATTEMPTS = 3;

/** Films given a poster per backfill run; one at a time, every two minutes. */
const BACKFILL_BATCH = 10;

/** How long a run holds the films it took. Ten frames take a minute or two. */
const BACKFILL_LEASE_MINUTES = 15;

/** Longest edge of a poster. The same as the 720p proxy's. */
const POSTER_EDGE = 1280;

/**
 * Transfer functions that mark a film as HDR: PQ (HDR10, Dolby Vision
 * profile 8.1) and HLG (an iPhone's default since the 12).
 */
const HDR_TRANSFERS = new Set(['smpte2084', 'arib-std-b67']);

export function isHdrTransfer(transfer: string | null | undefined): boolean {
  return HDR_TRANSFERS.has((transfer ?? '').toLowerCase());
}

/**
 * HDR brought down to SDR before it is scaled.
 *
 * An HDR frame written to an 8-bit WebP as it is looks grey and flat: its
 * values are meant for a display that maps them, and a still has no such
 * step. This converts to linear light, maps it with Hable's curve into
 * BT.709, and hands an 8-bit 4:2:0 frame to the scaler. zscale is zimg,
 * which Debian's ffmpeg is built with; where it is missing the grab is
 * retried without it (grabPoster), so a film still gets a frame.
 */
export const TONEMAP_FILTER =
  'zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,' +
  'tonemap=tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv420p';

/** Where the frame is taken: a tenth of the way in, capped at one second. */
export function posterSeconds(durationMs: number | null): string {
  return Math.max(0, Math.min(1, durationMs ? durationMs / 10_000 : 1)).toFixed(2);
}

/**
 * ffmpeg's arguments for one poster.
 *
 * Upright because ffmpeg turns frames by the display matrix as it decodes
 * them (autorotate is on by default), and scaled from that decoded frame
 * (frame-scale.ts) rather than from a probed size, which is what once
 * stretched portrait HDR films.
 */
export function posterArgs(
  source: string,
  durationMs: number | null,
  hdr: boolean,
  output: string,
): string[] {
  const scale = scaleLongEdge(POSTER_EDGE);
  return [
    '-v', 'error',
    '-ss', posterSeconds(durationMs),
    ...remoteInputArgs(source),
    '-i', source,
    '-map', '0:v:0',
    '-frames:v', '1',
    '-an',
    '-vf', hdr ? `${TONEMAP_FILTER},${scale}` : scale,
    '-quality', '78',
    '-y', output,
  ];
}

/** The first video stream's transfer function, or null when it cannot be read. */
async function probeTransfer(source: string): Promise<string | null> {
  try {
    const { stdout } = await run(
      'ffprobe',
      [
        '-v', 'error',
        '-select_streams', 'v:0',
        '-show_entries', 'stream=color_transfer',
        '-of', 'json',
        ...remoteInputArgs(source),
        source,
      ],
      { maxBuffer: 256 * 1024, timeout: 60_000 },
    );
    const parsed = JSON.parse(String(stdout)) as { streams?: { color_transfer?: string }[] };
    return parsed.streams?.[0]?.color_transfer ?? null;
  } catch {
    return null;
  }
}

async function grabOnce(source: string, durationMs: number | null, hdr: boolean): Promise<Buffer> {
  const folder = await mkdtemp(join(tmpdir(), 'virgo-poster-'));
  const output = join(folder, 'poster.webp');
  try {
    await run('ffmpeg', posterArgs(source, durationMs, hdr, output), { timeout: GRAB_TIMEOUT_MS });
    return await readFile(output);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

/**
 * One frame of a film as WebP. `transfer` is the film's colour transfer when
 * the caller has already probed it; undefined asks ffprobe.
 */
export async function grabPoster(
  source: string,
  durationMs: number | null,
  transfer: string | null | undefined,
  onFallback?: (reason: string) => void,
): Promise<Buffer> {
  const hdr = isHdrTransfer(transfer === undefined ? await probeTransfer(source) : transfer);
  if (!hdr) return grabOnce(source, durationMs, false);
  try {
    return await grabOnce(source, durationMs, true);
  } catch (error) {
    onFallback?.(error instanceof Error ? error.message : String(error));
    return grabOnce(source, durationMs, false);
  }
}

/**
 * Poster frames for films.
 *
 * Every film is given one as the media worker processes it (attach), so an
 * album shows a frame instead of the Virgo video icon. A film posted before it
 * has one is given one then (ensure), and the films stored while posters were
 * only made for posts are worked through by the backfill.
 *
 * Posters are written beside their film in the private bucket, like a photo's
 * thumbnail, and reach the apps as `posterUrl`, a signed URL.
 */
@Injectable()
export class FilmPosterService {
  private readonly logger = new Logger(FilmPosterService.name);
  private readonly inFlight = new Map<string, Promise<string | null>>();
  private backfilling = false;

  constructor(
    private readonly db: DatabaseService,
    private readonly storage: StorageService,
  ) {}

  /**
   * The film's poster key, making it first when it has none.
   *
   * Only for a film the media worker has finished with: its duration says
   * where to take the frame from, and an upload still being probed is given
   * its poster by the worker. **Never throws** — null means there is no
   * poster, and the caller says so.
   */
  ensure(key: string): Promise<string | null> {
    return this.once(key, () => this.make(key));
  }

  /**
   * A poster for a film the media worker is processing, from the source URL
   * and probe it already has. Recorded at once, so the album shows the frame
   * while the playback copy is still encoding. **Never throws.**
   */
  attach(
    key: string,
    source: string,
    durationMs: number | null,
    transfer: string | null,
  ): Promise<string | null> {
    return this.once(key, () => this.render(key, source, durationMs, transfer));
  }

  /**
   * Gives a poster to films stored without one, newest first, one at a time.
   *
   * The films uploaded while posters were made only for posts, and any whose
   * frame failed fewer than MAX_POSTER_ATTEMPTS times. Each is a single seek
   * and decode, so it runs beside the media worker rather than waiting on it.
   */
  async backfill(): Promise<void> {
    if (this.backfilling) return;
    this.backfilling = true;
    let made = 0;
    try {
      // Claimed, so two processes never take the same films. One that fails
      // waits out the lease before it is tried again.
      const films = await this.db.query<{ key: string }>(
        `update user_files
            set poster_next_at = now() + ($3 * interval '1 minute')
          where key in (
                  select key
                    from user_files
                   where poster_key is null
                     and processing_status = 'ready'
                     and content_type like 'video/%'
                     and poster_attempts < $2
                     and coalesce(poster_next_at, '-infinity') <= now()
                   order by created_at desc, key
                   for update skip locked
                   limit $1
                )
          returning key`,
        [BACKFILL_BATCH, MAX_POSTER_ATTEMPTS, BACKFILL_LEASE_MINUTES],
      );
      for (const film of films) {
        if (await this.ensure(film.key)) made++;
      }
      if (made > 0) this.logger.log(`Gave ${made} film(s) a poster`);
    } catch (error) {
      this.logger.warn(
        `Poster backfill stopped: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      this.backfilling = false;
    }
  }

  /** One job per film at a time, whoever asks. */
  private once(key: string, job: () => Promise<string | null>): Promise<string | null> {
    const running = this.inFlight.get(key);
    if (running) return running;
    const started = job().finally(() => this.inFlight.delete(key));
    this.inFlight.set(key, started);
    return started;
  }

  private async make(key: string): Promise<string | null> {
    try {
      const file = await this.db.queryOne<{
        poster_key: string | null;
        content_type: string | null;
        duration_ms: string | number | null;
        processing_status: string | null;
      }>(
        `select poster_key, content_type, duration_ms, processing_status
           from user_files where key = $1`,
        [key],
      );
      if (!file) return null;
      if (file.poster_key) return file.poster_key;
      if (!(file.content_type ?? '').toLowerCase().startsWith('video/')) return null;
      if (file.processing_status !== 'ready') return null;

      const source = await this.storage.mediaUrl(key, SOURCE_URL_TTL_SECONDS);
      if (!source) return null;
      const durationMs = file.duration_ms == null ? null : Number(file.duration_ms);
      return await this.render(key, source, durationMs, undefined);
    } catch (error) {
      this.logger.warn(
        `No poster for ${key}: ${error instanceof Error ? error.message : String(error)}`.slice(0, 300),
      );
      return null;
    }
  }

  /**
   * Grabs, stores and records the frame. A failure is counted against the
   * film (poster_attempts) and answered with null.
   */
  private async render(
    key: string,
    source: string,
    durationMs: number | null,
    transfer: string | null | undefined,
  ): Promise<string | null> {
    try {
      const body = await grabs.run(() =>
        grabPoster(source, durationMs, transfer, (reason) =>
          this.logger.warn(`Poster for ${key} taken without tonemapping: ${reason}`.slice(0, 300)),
        ),
      );
      const posterKey = posterKeyFor(key);
      await this.storage.putDerived(posterKey, body, 'image/webp');
      const blur = await blurDataUrl(body);
      await this.db.query(
        `update user_files
            set poster_key = $2,
                blur_data_url = coalesce(blur_data_url, $3)
          where key = $1`,
        [key, posterKey, blur],
      );
      return posterKey;
    } catch (error) {
      this.logger.warn(
        `No poster for ${key}: ${error instanceof Error ? error.message : String(error)}`.slice(0, 300),
      );
      await this.db
        .query(
          `update user_files set poster_attempts = least(poster_attempts + 1, 32767) where key = $1`,
          [key],
        )
        .catch(() => undefined);
      return null;
    }
  }
}
