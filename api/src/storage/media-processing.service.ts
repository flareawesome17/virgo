import { execFile } from 'node:child_process';
import { rm } from 'node:fs/promises';
import { promisify } from 'node:util';
import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { takenAtFromVideoTags } from './capture-time';
import { FilmPosterService } from './film-poster.service';
import { scaleLongEdge } from './frame-scale';
import { MediaLinkService, proxyKeyFor } from './media-link.service';
import { remoteInputArgs } from './remote-input';
import { StorageService } from './storage.service';
import { ThumbnailsService } from './thumbnails.service';
import { claimNextUploadSql, HAND_BACK_SQL } from './upload-queue-sql';

const run = promisify(execFile);

/** Tries in a file's first quarter of an hour, while its owner may be watching. */
const MAX_ATTEMPTS = 3;

/**
 * Hours before each later try of a film or sound file that used up the first
 * three.
 *
 * Those three are over in about twenty minutes, which is no help when what
 * failed was the line to B2: a burst of uploads from the server's own network
 * can hold it up for longer than that. Four films uploaded on 2026-10-19 were
 * marked failed that way, and all four read back perfectly afterwards.
 */
const LATER_RETRY_HOURS = [1, 6, 24];

/** Every try a film gets. Past this it stays `failed`, and is left alone. */
export const MAX_TOTAL_ATTEMPTS = MAX_ATTEMPTS + LATER_RETRY_HOURS.length;

/**
 * Minutes until the next try after `attempts` have failed, and the status the
 * file waits in. A null delay means this worker is done with it.
 */
export function afterFailure(
  attempts: number,
  contentType: string | null,
): {
  status: 'pending' | 'failed';
  delayMinutes: number | null;
} {
  if (attempts < MAX_ATTEMPTS) {
    return { status: 'pending', delayMinutes: 5 * 2 ** Math.max(0, attempts - 1) };
  }
  // Only what CLAIM_FAILED_SQL takes. A photograph's later tries are
  // PreviewRetryService's, on its own schedule, which a time here would delay.
  const later = /^(video|audio)\//.test(contentType ?? '');
  const hours = later ? LATER_RETRY_HOURS[attempts - MAX_ATTEMPTS] : undefined;
  return { status: 'failed', delayMinutes: hours === undefined ? null : hours * 60 };
}

/**
 * How long a claim is held before another tick may take it.
 *
 * Widened from 15 when this worker stopped only probing and started
 * transcoding: the lease has to outlast the slowest job it can pick up, or a
 * second tick claims a film that is still encoding and both write the same
 * output. It must stay comfortably above PROXY_TIMEOUT_MS.
 */
const CLAIM_LEASE_MINUTES = 60;

/**
 * Files processed at once. Two, not four.
 *
 * Four was sized for pulling a poster frame, which is one seek and one
 * decode. A proxy encode is minutes of saturated CPU, and four at once on a
 * box also running Postgres, the API and two Next servers starves all of
 * them. Throughput here is worth less than the API staying responsive —
 * nothing is waiting on a film that has already finished uploading.
 *
 * Measured on production (6 cores): one 4K HEVC film uses 4.4 of them and
 * 880 MB, and B2 delivers about 21 Mbit/s. Two already fill the machine, so a
 * third would only make all three slower. Two is for the machine, not for each
 * process: a media worker takes one, because there are two workers.
 */
export const FILM_SLOTS = 2;

/** See HAND_BACK_SQL. ffmpeg outlives this process by as long as its container. */
const HAND_BACK_SECONDS = 60;

/**
 * Presigned source URLs have to outlive the whole job, not just the probe.
 * ffmpeg reads the original over HTTP for the length of the encode, and a URL
 * that expires mid-transcode fails at whatever percentage it had reached.
 */
const SOURCE_URL_TTL_SECONDS = 60 * 60;

/**
 * Ceiling on one proxy encode. Must stay well under CLAIM_LEASE_MINUTES.
 *
 * Twice what a long film needs with the machine to itself: a media worker
 * gives way to the API and Postgres for CPU, so the same film can take
 * longer on a busy day.
 */
const PROXY_TIMEOUT_MS = 40 * 60_000;

/**
 * Tries before a film goes without a playback copy because its encode was
 * killed, by the timeout or for the memory it took. That says the machine was
 * busy, not that the film cannot be encoded, so it gets a second one. No
 * more: until then the film shows as "Preparing".
 */
const KILLED_ENCODE_TRIES = 2;

/** An encode that was stopped from outside rather than failing by itself. */
class EncodeKilledError extends Error {}

const wasKilled = (error: unknown): boolean => {
  const { killed, signal } = (error ?? {}) as { killed?: boolean; signal?: string | null };
  return killed === true || Boolean(signal);
};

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

const CLAIMED_COLUMNS = 'f.key, f.content_type, f.processing_attempts, f.poster_key';

/**
 * The next film or sound file that is due, leased. $1 = lease minutes.
 *
 * Every photograph is ThumbnailQueueService's. This queue used to take them
 * too, probed them with ffprobe and marked them `ready`: one whose thumbnail
 * had been lost with a restarted API was then done for good without one, and
 * a camera RAW was read as its 160 px preview, or as a film.
 */
export const CLAIM_PENDING_SQL = claimNextUploadSql(
  "(content_type is null or lower(content_type) not like 'image/%')",
  CLAIMED_COLUMNS,
);

/**
 * The most recently failed film or sound file that is due again, leased.
 *
 * It stays `failed` while it is tried, so nothing on screen goes back to
 * "Preparing" for a file that may well fail again. Photographs are
 * PreviewRetryService's. A row from before later tries existed has no
 * `next_processing_at`; its first wait is counted from when it failed.
 *
 * $1 = lease minutes, $2 = MAX_TOTAL_ATTEMPTS, $3 = first wait in hours.
 */
export const CLAIM_FAILED_SQL = `update user_files f
    set processing_attempts = f.processing_attempts + 1,
        next_processing_at = now() + ($1 * interval '1 minute')
  where f.key = (
          select key
            from user_files
           where processing_status = 'failed'
             and (content_type like 'video/%' or content_type like 'audio/%')
             and processing_attempts < $2
             and coalesce(
                   next_processing_at,
                   coalesce(processed_at, created_at) + ($3 * interval '1 hour')
                 ) <= now()
           order by processed_at desc nulls last, key
           for update skip locked
           limit 1
        )
  returning ${CLAIMED_COLUMNS}`;

/**
 * Durable, restart-safe metadata extraction for video and audio uploads, and
 * a film's playback copy.
 *
 * Each film is given its poster frame here too (FilmPosterService.attach),
 * before the proxy encode, so the album shows the frame while the playback
 * copy is still being made.
 */
@Injectable()
export class MediaProcessingService implements OnModuleDestroy {
  private readonly logger = new Logger(MediaProcessingService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly storage: StorageService,
    private readonly mediaLink: MediaLinkService,
    private readonly posters: FilmPosterService,
    private readonly thumbs: ThumbnailsService,
  ) {}

  /** Slots looking for a file or working on one. */
  private open = 0;

  /** Uploads being processed right now, by key, and films being tried again. */
  private readonly inHand = new Set<string>();
  private stopping = false;

  /** A failed file is being claimed or tried again. One at a time. */
  private retrying = false;

  /**
   * Processing uploads right now. FilmShapeSweep waits rather than add a
   * third encode. Counted only once a file is claimed: both run on the same
   * minute, and a slot is also open while it finds the queue empty, which
   * would have kept the sweep waiting every minute for nothing.
   */
  get busy(): boolean {
    return this.inHand.size > 0;
  }

  /**
   * Opens whichever slots are free. Each keeps taking the next file until
   * nothing is due, so a short clip's slot does not wait for a long film in
   * the other one, as it did when files were taken two at a time.
   *
   * `mine` is asked before each file: an API that was standing in for the
   * media workers stops taking films when they are back.
   */
  async processPending(slots = FILM_SLOTS, mine: () => boolean = () => true): Promise<void> {
    const running: Promise<void>[] = [];
    while (this.open < slots) {
      this.open += 1;
      running.push(this.runSlot(mine));
    }
    await Promise.all(running);
  }

  /** Never throws: what stops one slot must not take the other with it. */
  private async runSlot(mine: () => boolean): Promise<void> {
    const more = () => !this.stopping && mine();
    try {
      while (more() && ((await this.processNext()) || (await this.retryNext())));
    } catch (error) {
      // The database, most likely. A claimed file comes round again when its
      // lease runs out, and the slot opens again next minute.
      this.logger.warn(
        `Media queue stopped: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      this.open -= 1;
    }
  }

  private async processNext(): Promise<boolean> {
    const file = await this.db.queryOne<PendingMedia>(CLAIM_PENDING_SQL, [CLAIM_LEASE_MINUTES]);
    if (!file) return false;
    await this.work(file);
    return true;
  }

  /**
   * One failed film again, when nothing else wants the machine or the line:
   * no other file in a slot, and no upload being read back for its
   * thumbnail. A burst is when it would fail again.
   */
  private async retryNext(): Promise<boolean> {
    if (this.retrying || this.busy || this.thumbs.busy) return false;
    this.retrying = true;
    try {
      const file = await this.db.queryOne<PendingMedia>(CLAIM_FAILED_SQL, [
        CLAIM_LEASE_MINUTES,
        MAX_TOTAL_ATTEMPTS,
        LATER_RETRY_HOURS[0],
      ]);
      if (!file) return false;
      this.logger.log(`Trying ${file.key} again (try ${file.processing_attempts})`);
      await this.work(file);
      return true;
    } finally {
      this.retrying = false;
    }
  }

  private async work(file: PendingMedia): Promise<void> {
    this.inHand.add(file.key);
    try {
      await this.processOne(file);
    } finally {
      this.inHand.delete(file.key);
    }
  }

  /**
   * Films cut off by a restart start again a minute later rather than when
   * their lease runs out. One that was being tried again keeps its own wait.
   */
  async onModuleDestroy(): Promise<void> {
    this.stopping = true;
    if (this.inHand.size === 0) return;
    await this.db
      .query(HAND_BACK_SQL, [[...this.inHand], HAND_BACK_SECONDS])
      .catch(() => undefined);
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
        try {
          proxyKey = await this.createProxy(file.key, sourceUrl, width, height);
        } catch (error) {
          if (file.processing_attempts < KILLED_ENCODE_TRIES) throw error;
        }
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
   * Null when the film cannot be encoded, on the same reasoning as
   * `ThumbnailsService.generate`: the metadata is already computed by the
   * time this runs, and losing it to a failed encode would cost the gallery
   * the film's length and shape as well as its playback. A null proxy means
   * the player falls back to the original, which is exactly what shipped
   * before this existed.
   *
   * The consequence is that such a failure is not retried by the queue — the
   * job still completes. `proxy_key is null` is the backfill predicate, and
   * the `update` at the end of migration 060 is the tool.
   *
   * Throws EncodeKilledError, and nothing else, when the encode was killed:
   * the same film may well finish the next time.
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
      if (wasKilled(error)) throw new EncodeKilledError('The playback copy took too long or too much memory');
      return null;
    }
  }

  private async fail(file: PendingMedia, detail: string): Promise<void> {
    const { status, delayMinutes } = afterFailure(file.processing_attempts, file.content_type);
    await this.db.query(
      `update user_files
          set processing_status = $2,
              next_processing_at = now() + ($3::int * interval '1 minute'),
              processed_at = case when $2 = 'failed' then now() else processed_at end
        where key = $1`,
      [file.key, status, delayMinutes],
    );
    const next = delayMinutes === null ? 'given up' : `next try in ${delayMinutes} min`;
    this.logger.warn(
      `Media processing failed for ${file.key} (try ${file.processing_attempts}, ${next}): ${detail.slice(0, 240)}`,
    );
  }
}

function cleanTag(value: string | undefined): string | null {
  if (!value) return null;
  const cleaned = value.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 255);
  return cleaned || null;
}
