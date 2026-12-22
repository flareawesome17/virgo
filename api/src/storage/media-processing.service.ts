import { execFile } from 'node:child_process';
import { rm } from 'node:fs/promises';
import { promisify } from 'node:util';
import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { DatabaseService } from '../database/database.service';
import { takenAtFromVideoTags } from './capture-time';
import { FilmPosterService } from './film-poster.service';
import { RAW_CONTENT_TYPES } from './raw/raw-types';
import { scaleLongEdge } from './frame-scale';
import { MediaLinkService, proxyKeyFor } from './media-link.service';
import { remoteInputArgs } from './remote-input';
import { StorageService } from './storage.service';

const run = promisify(execFile);
const MAX_ATTEMPTS = 3;

/**
 * How long a claim is held before another tick may take it.
 *
 * Widened from 15 when this worker stopped only probing and started
 * transcoding: the lease has to outlast the slowest job it can pick up, or a
 * second tick claims a film that is still encoding and both write the same
 * output. It must stay comfortably above PROXY_TIMEOUT_MS.
 */
const CLAIM_LEASE_MINUTES = 45;

/**
 * Two, not four.
 *
 * Four was sized for pulling a poster frame, which is one seek and one
 * decode. A proxy encode is minutes of saturated CPU, and four at once on a
 * box also running Postgres, the API and two Next servers starves all of
 * them. Throughput here is worth less than the API staying responsive —
 * nothing is waiting on a film that has already finished uploading.
 */
const BATCH_SIZE = 2;

/**
 * Presigned source URLs have to outlive the whole job, not just the probe.
 * ffmpeg reads the original over HTTP for the length of the encode, and a URL
 * that expires mid-transcode fails at whatever percentage it had reached.
 */
const SOURCE_URL_TTL_SECONDS = 60 * 60;

/** Ceiling on one proxy encode. Must stay well under CLAIM_LEASE_MINUTES. */
const PROXY_TIMEOUT_MS = 20 * 60_000;

/** Longest edge of the proxy rendition. 1280 is 720p landscape. */
const PROXY_EDGE = 1280;

interface PendingMedia {
  key: string;
  content_type: string | null;
  processing_attempts: number;
  poster_key: string | null;
}

export interface ProbeStream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  duration?: string;
  /** PQ (`smpte2084`) or HLG (`arib-std-b67`) marks an HDR film. */
  color_transfer?: string;
  tags?: Record<string, string>;
  side_data_list?: { rotation?: number }[];
}

/**
 * Codecs that are a picture, whatever ffprobe calls the stream.
 *
 * ffprobe reports a JPEG as `codec_type: video` — one mjpeg frame is still a
 * video stream by its reckoning — so the stream type cannot be used to tell a
 * photograph from a film. The codec can: no camera records in mjpeg or png,
 * and no photograph arrives as h264, hevc or prores.
 *
 * Listed as stills rather than listing the film codecs, so an unfamiliar
 * codec is treated as a film. That is the safe direction: a film wrongly
 * skipped loses playback in the browser, while a still wrongly processed
 * costs one failed ffmpeg run.
 */
const STILL_IMAGE_CODECS = new Set([
  'mjpeg',
  'png',
  'bmp',
  'tiff',
  'webp',
  'heif',
  'jpegls',
  'jpeg2000',
  'ppm',
  'pgm',
]);

export interface ProbeResult {
  streams?: ProbeStream[];
  format?: { duration?: string; tags?: Record<string, string> };
}

/**
 * The proxy's scale, capped on the LONG edge.
 *
 * Capping the long edge rather than the width is what makes vertical film
 * work. A 1080×1920 phone export capped on width stays 1080 wide and 1920
 * tall — bigger than the source it was meant to shrink; capped on the long
 * edge it becomes 720×1280, which is the intent.
 *
 * Taken from the decoded frame (frame-scale.ts) rather than from the probed
 * size, which is what stretched iPhone HDR films sideways.
 */
export const PROXY_FILTER = scaleLongEdge(PROXY_EDGE);

/**
 * What ffprobe is asked for, for a film's metadata and for the shape check.
 *
 * Every format tag rather than a list: the capture date lives under a
 * different name per recorder (`creation_time`, Apple's
 * `com.apple.quicktime.creationdate`), and naming a dotted key in
 * -show_entries is a parsing gamble not worth taking for a few bytes.
 *
 * `codec_name` is what tells a photograph from a film: ffprobe calls a JPEG a
 * video stream, and the still-image guard in processOne reads the codec to
 * know better. Without it, every image goes down the film path and fails
 * three times.
 *
 * `rotate` among the stream tags is where an ffmpeg older than 5 put the
 * rotation, before the display matrix; see rotationOf.
 *
 * `color_transfer` tells the poster grab an HDR film, whose frame has to be
 * tonemapped (FilmPosterService).
 */
export const PROBE_ENTRIES =
  'stream=codec_type,codec_name,width,height,duration,color_transfer:stream_tags=title,artist,rotate:stream_side_data=rotation:format=duration:format_tags';

/**
 * A film's rotation, in quarter turns' worth of degrees: 0 or 90.
 *
 * From whichever side-data entry has one, not the first. ffprobe prints every
 * entry and only the fields asked for, so an entry without a rotation is an
 * empty object. An iPhone's Dolby Vision film (HDR, the camera's default)
 * carries its "DOVI configuration record" before its display matrix:
 *
 *     "side_data_list": [{}, {"rotation": -90}]
 *
 * Reading the first entry found no rotation there, and every portrait HDR
 * clip was stored as landscape.
 */
export function rotationOf(stream: ProbeStream | undefined): number {
  const fromMatrix = stream?.side_data_list?.find(
    (entry) => typeof entry.rotation === 'number',
  )?.rotation;
  const degrees = fromMatrix ?? Number(stream?.tags?.rotate ?? 0);
  if (!Number.isFinite(degrees)) return 0;
  return Math.abs(Math.round(degrees)) % 180 === 90 ? 90 : 0;
}

/** A film's size as it is shown: its stored size, turned if it is turned. */
export function displayShape(stream: ProbeStream | undefined): {
  width: number | undefined;
  height: number | undefined;
} {
  const turned = rotationOf(stream) === 90;
  return {
    width: turned ? stream?.height : stream?.width,
    height: turned ? stream?.width : stream?.height,
  };
}

/** ffprobe on a source, read as JSON. Throws when ffprobe does. */
export async function probeMedia(sourceUrl: string): Promise<ProbeResult> {
  const { stdout } = await run(
    'ffprobe',
    [
      '-v', 'error',
      '-show_entries', PROBE_ENTRIES,
      '-of', 'json',
      ...remoteInputArgs(sourceUrl),
      sourceUrl,
    ],
    { maxBuffer: 2 * 1024 * 1024, timeout: 120_000 },
  );
  return JSON.parse(stdout) as ProbeResult;
}

/**
 * Durable, restart-safe metadata extraction for video and audio uploads, and
 * a film's playback copy.
 *
 * Each film is given its poster frame here too (FilmPosterService.attach),
 * before the proxy encode, so the album shows the frame while the playback
 * copy is still being made.
 */
@Injectable()
export class MediaProcessingService {
  private readonly logger = new Logger(MediaProcessingService.name);
  private running = false;

  constructor(
    private readonly db: DatabaseService,
    private readonly storage: StorageService,
    private readonly mediaLink: MediaLinkService,
    private readonly posters: FilmPosterService,
  ) {}

  /** Uploads being processed right now. */
  private working = 0;

  /**
   * Processing uploads right now. FilmShapeSweep waits rather than add a
   * third encode. Counted only once files are claimed: both run on the same
   * minute, and `running` is also true while this finds the queue empty, which
   * would have kept the sweep waiting every minute for nothing.
   */
  get busy(): boolean {
    return this.working > 0;
  }

  @Cron(CronExpression.EVERY_MINUTE)
  async processPending(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const claimed = await this.claimBatch();
      this.working = claimed.length;
      await Promise.all(claimed.map((file) => this.processOne(file)));
    } finally {
      this.working = 0;
      this.running = false;
    }
  }

  private claimBatch(): Promise<PendingMedia[]> {
    return this.db.transaction(async (client) => {
      const selected = await client.query<PendingMedia>(
        `select key, content_type, processing_attempts, poster_key
           from user_files
          where processing_status = 'pending'
            and coalesce(next_processing_at, created_at) <= now()
            -- A camera RAW is ThumbnailsService's alone: ffprobe reads a
            -- TIFF-shaped one as its 160 px preview, and a CR3 as a film.
            and (content_type is null or not (lower(content_type) = any($2::text[])))
          order by coalesce(next_processing_at, created_at), created_at
          for update skip locked
          limit $1`,
        [BATCH_SIZE, RAW_CONTENT_TYPES],
      );
      if (selected.rows.length === 0) return [];

      const keys = selected.rows.map((row) => row.key);
      await client.query(
        `update user_files
            set processing_attempts = processing_attempts + 1,
                next_processing_at = now() + ($2 * interval '1 minute')
          where key = any($1::text[])`,
        [keys, CLAIM_LEASE_MINUTES],
      );
      return selected.rows.map((row) => ({
        ...row,
        processing_attempts: row.processing_attempts + 1,
      }));
    });
  }

  private async processOne(file: PendingMedia): Promise<void> {
    const sourceUrl = await this.storage.mediaUrl(file.key, SOURCE_URL_TTL_SECONDS);
    if (!sourceUrl) {
      await this.fail(file, 'Storage is not configured');
      return;
    }

    try {
      const probe = await probeMedia(sourceUrl);
      const video = probe.streams?.find((stream) => stream.codec_type === 'video');
      const audio = probe.streams?.find((stream) => stream.codec_type === 'audio');
      const { width, height } = displayShape(video);
      const rawDuration =
        video?.duration ?? audio?.duration ?? probe.format?.duration ?? '0';
      const durationMs = Math.max(0, Math.round(Number(rawDuration) * 1000)) || null;
      const tags = { ...probe.format?.tags, ...audio?.tags };
      // A film is dated from its container; a sound file's tags hold a year
      // at best, so audio keeps sorting by when it arrived.
      const takenAt = video ? takenAtFromVideoTags(probe.format?.tags) : null;

      let proxyKey: string | null = null;
      /**
       * A photograph is not a film, whatever ffprobe says.
       *
       * A JPEG decodes as one mjpeg frame, and mjpeg's `codec_type` is
       * `video`, so `video` above is truthy for every photograph anyone
       * uploads. A poster grab and the proxy below used to run on one.
       * Seeking a second into a single frame is what produced this, three
       * times per image, before the file was finally marked failed:
       *
       *     Media processing failed for …/avatars/…jpg: Command failed:
       *     ffmpeg -v error -ss 1.00 -i https://…
       *
       * Two independent signals, because either one alone has a gap. The
       * declared type is what the upload meant, but it can be absent or
       * `application/octet-stream`; the codec is what the bytes are, but an
       * unfamiliar one should not be guessed at.
       *
       * Deliberately phrased as "skip stills" rather than "only films". An
       * unrecognised codec then keeps the old behaviour and still gets its
       * proxy. Requiring `video/*` would have been the other way round, and
       * would silently stop proxying every film whose stored content type is
       * something other than what we expect — losing browser playback to fix
       * a wasted encode, which is a bad trade.
       *
       * The probe still runs for photographs, and should: `width_px` and
       * `height_px` come from it, and the grid uses them to reserve the right
       * space before an image loads.
       */
      const isStill =
        (file.content_type ?? '').toLowerCase().startsWith('image/') ||
        STILL_IMAGE_CODECS.has((video?.codec_name ?? '').toLowerCase());
      if (video && !isStill) {
        // Never throws. A film processed again (a re-proxy) keeps the poster
        // it has: the key is the same, and its bytes would change.
        if (!file.poster_key) {
          await this.posters.attach(file.key, sourceUrl, durationMs, video.color_transfer ?? null);
        }
        proxyKey = await this.createProxy(file.key, sourceUrl, width, height);
      }

      await this.db.query(
        // No poster_key: attach recorded it already, and a poster must
        // survive this file being processed again, as migration 065 does to
        // re-proxy films.
        //
        // shape_checked_at: measured by this code, so FilmShapeSweep, which
        // re-measures what the old probe got wrong, has nothing to do here.
        `update user_files
            set proxy_key = $2,
                width_px = $3,
                height_px = $4,
                duration_ms = $5,
                media_title = $6,
                media_artist = $7,
                taken_at = coalesce($8::timestamp, taken_at),
                processing_status = 'ready',
                next_processing_at = null,
                processed_at = now(),
                shape_checked_at = now()
          where key = $1`,
        [
          file.key,
          proxyKey,
          width ?? null,
          height ?? null,
          durationMs,
          cleanTag(tags.title),
          cleanTag(tags.artist),
          takenAt,
        ],
      );
    } catch (error) {
      await this.fail(
        file,
        error instanceof Error ? error.message : String(error),
      );
    }
  }

  /**
   * A web-playable copy of a film, on the media volume.
   *
   * The original is whatever came off the camera: frequently HEVC, 10-bit or
   * ProRes, none of which a browser decodes, and frequently at a bitrate
   * chosen for an edit suite rather than for a phone on mobile data. This is
   * the copy a player actually gets.
   *
   * **Never throws**, on the same reasoning as `ThumbnailsService.generate`:
   * the metadata is already computed by the time this runs, and losing it to
   * a failed encode would cost the gallery the film's length and shape as
   * well as its playback. A null proxy means the player falls back to the
   * original, which is exactly what shipped before this existed.
   *
   * The consequence is that a failure is not retried by the queue — the job
   * still completes. `proxy_key is null` is the backfill predicate, and the
   * `update` at the end of migration 060 is the tool.
   *
   * Public for FilmShapeSweep, which re-encodes a proxy the old probe made
   * the wrong shape.
   */
  async createProxy(
    key: string,
    sourceUrl: string,
    width: number | undefined,
    height: number | undefined,
  ): Promise<string | null> {
    // Said out loud, because the silence was the whole problem. A deployment
    // without a media host marked every film `ready` with no proxy and no
    // line anywhere — not a failure, so never retried, and indistinguishable
    // afterwards from a film that simply had not been uploaded yet. Searching
    // the logs for why playback fell back to the original found nothing at
    // all, which is worse than finding bad news.
    if (!this.mediaLink.isConfigured) {
      this.logger.warn(
        `No proxy for ${key}: media host is not configured — playback will fall back to the original`,
      );
      return null;
    }
    if (!width || !height) {
      this.logger.warn(`No proxy for ${key}: ffprobe reported no dimensions`);
      return null;
    }

    const proxyKey = proxyKeyFor(key);
    let staged: string | undefined;

    try {
      staged = await this.mediaLink.stagePathFor(proxyKey);
      await run(
        'ffmpeg',
        [
          '-v', 'error',
          ...remoteInputArgs(sourceUrl),
          '-i', sourceUrl,
          '-vf', PROXY_FILTER,
          '-c:v', 'libx264',
          '-preset', 'veryfast',
          // CRF with a ceiling: quality-targeted for the quiet parts, capped
          // so a confetti shot cannot spike past what a 4G connection holds.
          '-crf', '23',
          '-maxrate', '2500k',
          '-bufsize', '5000k',
          '-profile:v', 'main',
          // 8-bit 4:2:0. Camera exports are often 10-bit or 4:2:2, which is
          // most of why "this video cannot play in this browser" exists.
          '-pix_fmt', 'yuv420p',
          '-c:a', 'aac', '-b:a', '128k', '-ac', '2',
          // The moov atom at the front. Without it a player has to fetch the
          // end of the file before it can start, which over a long link is
          // the difference between playing and appearing to hang.
          '-movflags', '+faststart',
          '-f', 'mp4',
          '-y', staged,
        ],
        { timeout: PROXY_TIMEOUT_MS, maxBuffer: 2 * 1024 * 1024 },
      );
      // Rename into place only once ffmpeg has exited cleanly: nginx serves
      // this directory live, and a half-written mp4 looks like a corrupt one.
      await this.mediaLink.publish(proxyKey);
      return proxyKey;
    } catch (error) {
      if (staged) await rm(staged, { force: true }).catch(() => undefined);
      this.logger.warn(
        `Proxy failed for ${key}: ${error instanceof Error ? error.message : String(error)}`,
      );
      return null;
    }
  }

  private async fail(file: PendingMedia, detail: string): Promise<void> {
    const exhausted = file.processing_attempts >= MAX_ATTEMPTS;
    const delayMinutes = Math.min(60, 5 * 2 ** (file.processing_attempts - 1));
    await this.db.query(
      `update user_files
          set processing_status = $2,
              next_processing_at = case when $2 = 'pending'
                then now() + ($3 * interval '1 minute') else null end,
              processed_at = case when $2 = 'failed' then now() else processed_at end
        where key = $1`,
      [file.key, exhausted ? 'failed' : 'pending', delayMinutes],
    );
    this.logger.warn(
      `Media processing ${exhausted ? 'failed' : 'will retry'} for ${file.key}: ${detail.slice(0, 240)}`,
    );
  }
}

function cleanTag(value: string | undefined): string | null {
  if (!value) return null;
  const cleaned = value.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 255);
  return cleaned || null;
}
