import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { MAX_PREVIEW_ATTEMPTS } from './preview-retry.service';
import { isStorageUnreachable } from './storage-outage';
import { ThumbnailsService } from './thumbnails.service';
import { claimNextUploadSql, HAND_BACK_SQL } from './upload-queue-sql';

/** Longer than the slowest photograph: a HEIC's conversion and its previews. */
const CLAIM_LEASE_MINUTES = 15;

/** Nobody's request waits on this decode, so it is given the retry's time. */
const STILL_DECODE_TIMEOUT_MS = 60_000;

/** After storage could not be reached: the photo's wait, and this process's. */
const UNREACHABLE_RETRY_SECONDS = 60;
const UNREACHABLE_PAUSE_MS = 15_000;

/** See HAND_BACK_SQL. Longer than a container is given to stop (20 s). */
const HAND_BACK_SECONDS = 25;

const PHOTOS = "content_type like 'image/%'";

/** The next photograph waiting for its previews, leased. $1 = lease minutes. */
export const CLAIM_PHOTO_SQL = claimNextUploadSql(
  `${PHOTOS} and processing_attempts < ${MAX_PREVIEW_ATTEMPTS}`,
  'f.key, f.content_type, f.size_bytes',
);

/**
 * Photographs that used up their tries without one of them finishing: what
 * took the process down each time is most likely the photograph. Left
 * `failed`, as any other that was given up on.
 */
export const GIVE_UP_SQL = `update user_files
    set processing_status = 'failed', next_processing_at = null, processed_at = now()
  where processing_status = 'pending'
    and ${PHOTOS}
    and processing_attempts >= ${MAX_PREVIEW_ATTEMPTS}
    and coalesce(next_processing_at, created_at) <= now()
  returning key`;

/** Puts back one storage could not be reached for, its try not counted. */
export const WAIT_FOR_STORAGE_SQL = `update user_files
    set processing_status = 'pending',
        processing_attempts = greatest(processing_attempts - 1, 0),
        next_processing_at = now() + ($2 * interval '1 second')
  where key = $1 and processing_status in ('pending', 'failed')`;

/**
 * Asks again for a photograph whose previews are missing. Matches nothing for
 * one already waiting, being made or done, so a confirm sent twice costs one
 * lookup. One that was given up on gets a single try more.
 */
export const ASK_SQL = `update user_files
    set processing_status = 'pending',
        processing_attempts = least(processing_attempts, ${MAX_PREVIEW_ATTEMPTS - 1}),
        next_processing_at = now()
  where key = $1
    and ${PHOTOS}
    and (processing_status = 'failed'
         or (processing_status = 'ready' and thumb_key is null))`;

interface WaitingPhoto {
  key: string;
  content_type: string;
  size_bytes: string | number;
}

/**
 * The queue of uploaded photographs waiting for their thumbnail, display
 * copies and preview.
 *
 * Recording an upload puts it here: its row is `pending` and due at once.
 * Whichever process is making previews (MediaDutyService) takes it within
 * about a second. Before this, the process that answered the confirm made
 * them itself, holding the list in memory: a restart lost it, and one process
 * could be the only one that ever helped.
 */
@Injectable()
export class ThumbnailQueueService implements OnModuleDestroy {
  private readonly logger = new Logger(ThumbnailQueueService.name);
  private readonly inHand = new Set<string>();
  private looking = false;
  private stopping = false;
  private pausedUntil = 0;

  constructor(
    private readonly db: DatabaseService,
    private readonly thumbs: ThumbnailsService,
  ) {}

  /** Photographs being worked on in this process. */
  get working(): number {
    return this.inHand.size;
  }

  /**
   * Takes photographs until none is due or `slots` are in hand, and returns
   * without waiting for them. Called every second; one look at a time, so an
   * idle second costs one query however many slots there are.
   */
  tick(slots: number, mine: () => boolean = () => true): void {
    if (this.stopping || this.looking || !mine()) return;
    if (this.inHand.size >= slots || Date.now() < this.pausedUntil) return;
    void this.takeOne(slots, mine);
  }

  private async takeOne(slots: number, mine: () => boolean): Promise<void> {
    this.looking = true;
    let photo: WaitingPhoto | null = null;
    try {
      photo = await this.db.queryOne<WaitingPhoto>(CLAIM_PHOTO_SQL, [CLAIM_LEASE_MINUTES]);
      if (photo) this.inHand.add(photo.key);
    } catch (error) {
      // The database, most likely. The next second asks again.
      this.logger.warn(`Could not take the next photo: ${messageOf(error)}`);
    } finally {
      this.looking = false;
    }
    if (!photo) return;
    this.tick(slots, mine);
    try {
      await this.make(photo);
    } catch (error) {
      // Its lease runs out by itself, so the photograph comes round again.
      this.logger.warn(`Could not finish ${photo.key}: ${messageOf(error)}`);
    } finally {
      this.inHand.delete(photo.key);
    }
    this.tick(slots, mine);
  }

  private async make(photo: WaitingPhoto): Promise<void> {
    let unreachable = false;
    // Never throws, and leaves the row `ready` or `failed`.
    await this.thumbs.generateOnce(photo.key, photo.content_type, Number(photo.size_bytes), {
      stillDecodeTimeoutMs: STILL_DECODE_TIMEOUT_MS,
      onError: (error) => {
        unreachable = isStorageUnreachable(error);
      },
    });
    if (!unreachable) return;
    // Not the photograph's fault, and the next one would only find the same.
    this.pausedUntil = Date.now() + UNREACHABLE_PAUSE_MS;
    await this.db.query(WAIT_FOR_STORAGE_SQL, [photo.key, UNREACHABLE_RETRY_SECONDS]);
  }

  /** Stops trying photographs that never finish. Once a minute is plenty. */
  async giveUp(): Promise<void> {
    const rows = await this.db.query<{ key: string }>(GIVE_UP_SQL);
    for (const { key } of rows) {
      this.logger.warn(`Previews given up for ${key}: no try of it ever finished`);
    }
  }

  /**
   * After a confirm: makes sure a photograph without previews is waiting for
   * them. Never awaited and never throws, because the upload has succeeded
   * either way.
   */
  ask(key: string): void {
    this.db.query(ASK_SQL, [key]).catch((error: unknown) => {
      this.logger.error(`Could not ask for the previews of ${key}: ${messageOf(error)}`);
    });
  }

  async onModuleDestroy(): Promise<void> {
    this.stopping = true;
    if (this.inHand.size === 0) return;
    await this.db
      .query(HAND_BACK_SQL, [[...this.inHand], HAND_BACK_SECONDS])
      .catch((error: unknown) => {
        this.logger.warn(`Could not hand back photos: ${messageOf(error)}`);
      });
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
