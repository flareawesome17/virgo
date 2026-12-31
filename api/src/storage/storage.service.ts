import { randomBytes, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import type { Readable } from 'node:stream';
import { NodeHttpHandler } from '@smithy/node-http-handler';
import { closeWhenIdle } from './idle-read';
import { StorageAgent } from './storage-agent';
import { isStorageUnreachable } from './storage-outage';
import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CopyObjectCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  ListPartsCommand,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { MediaLinkService } from './media-link.service';
import {
  classifyUploadMatches,
  normaliseEtag,
  sourceModifiedAt,
  type UploadMatch,
} from './upload-dedup';
import { sendContentMd5OnBulkDelete } from './bulk-delete-md5';
import { WorkspaceActivityService } from '../workspaces/workspace-activity.service';
import { contentDisposition, safeFileStem, uniqueNames } from './download-names';
import {
  accessAllows,
  QuotaService,
  type FileOrder,
  type MediaAccess,
  type ResolvedAccess,
  type StoredMediaKind,
} from '../quota/quota.service';
import {
  ALLOWED_CONTENT_TYPES,
  COVER_CONTENT_TYPES,
  DISPLAY_URL_TTL_SECONDS,
  DOWNLOAD_URL_TTL_SECONDS,
  EXTENSION_BY_CONTENT_TYPE,
  HANDOFF_URL_TTL_SECONDS,
  IMMUTABLE_CACHE_CONTROL,
  MAX_AVATAR_BYTES,
  MAX_COVER_BYTES,
  MAX_UPLOAD_BYTES,
  MULTIPART_MAX_BYTES,
  MULTIPART_MAX_PARTS,
  MULTIPART_MAX_PART_BYTES,
  TOO_LARGE_MESSAGE,
  maxUploadBytesFor,
  maxUploadBytesForKey,
  multipartPartBytes,
  MULTIPART_MIN_BYTES,
  PROFILE_PHOTO_CONTENT_TYPES,
  signingWindowFor,
  StorageConfig,
  UPLOAD_URL_TTL_SECONDS,
  type UploadScope,
} from './storage.config';

/** Long enough to click the link, short enough to be useless if it leaks. */
const ZIP_TICKET_TTL_SECONDS = 10 * 60;

/*
 * Upload reservations (migration 124). How long a signed upload is held
 * against the storage it will be billed to, and how long an unconfirmed one is
 * kept before the sweep deletes it.
 *
 * A single PUT counts for its URL's lifetime and a little more: by then it has
 * been confirmed or abandoned, and a retry asks for a new URL, which counts on
 * its own. A multipart upload counts while its parts keep being signed.
 *
 * Deletion waits far longer than counting. A phone can finish a PUT, be killed
 * before it confirms, and confirm on its next launch; a week covers that.
 * Profile photos go to the public bucket, are confirmed straight away, and are
 * readable by anybody with the URL, so an unconfirmed one does not get a week.
 */
const RESERVE_SINGLE_COUNTS_SECONDS = UPLOAD_URL_TTL_SECONDS + 15 * 60;
const RESERVE_MULTIPART_SECONDS = 48 * 60 * 60;

/**
 * Headers a presigned PUT signs besides the host. Without content-type in the
 * signature the bucket stored whatever type the uploader sent, so a ticket
 * for image/jpeg could put text/html on the CDN under our domain. Every
 * client sends the ticket's requiredHeaders as they are, so it matches.
 */
const SIGNED_PUT_HEADERS = new Set(['content-type']);

/**
 * What `url` is for someone who may view an album but not download from it:
 * the widest copy made for viewing, else the web copy of a film, and the
 * file itself only when nothing else exists (an audio file, a photo small
 * enough to need no copy, a film still encoding, a deployment with no media
 * host). Handing view-only members the original put the full-resolution file
 * one right-click away, which is the thing 'view' is meant to withhold.
 */
export function viewingCopy(
  original: string | null,
  displaySources: readonly { width: number; url: string }[],
  proxyUrl: string | null,
): string | null {
  const widest = displaySources[displaySources.length - 1];
  return widest?.url ?? proxyUrl ?? original;
}
const UNCONFIRMED_KEEP_SECONDS = 7 * 24 * 60 * 60;
const UNCONFIRMED_PUBLIC_KEEP_SECONDS = 2 * 60 * 60;
/**
 * The most files one zip may hold. A ticket's keys are one row's array, read
 * back whole when the zip starts; ten thousand is a large wedding twice over.
 */
const ZIP_TICKET_MAX_FILES = 10_000;

export interface UploadTicket {
  key: string;
  uploadUrl: string;
  publicUrl: string | null;
  /** The client MUST send exactly these headers or the signature will not match. */
  requiredHeaders: Record<string, string>;
  expiresAt: string;
}

export interface MultipartStart {
  key: string;
  uploadId: string;
  /** Every part is this many bytes except the last. */
  partSize: number;
  partCount: number;
}

export interface PartTicket {
  uploadUrl: string;
  /** The client MUST send exactly these headers or the signature will not match. */
  requiredHeaders: Record<string, string>;
  expiresAt: string;
}

/** One file of a handoff request (docs/BACKGROUND_UPLOADS.md). */
export interface HandoffFile {
  contentType: string;
  contentLength: number;
  originalName?: string;
  lastModified?: number;
}

/**
 * Everything needed to send one file with no further call to the API: a
 * single PUT, or every part of a multipart upload, each URL good for a day.
 */
export interface HandoffTicket {
  key: string;
  contentType: string;
  size: number;
  expiresAt: string;
  single?: { uploadUrl: string; requiredHeaders: Record<string, string> };
  multipart?: {
    uploadId: string;
    partSize: number;
    partCount: number;
    parts: { partNumber: number; uploadUrl: string; requiredHeaders: Record<string, string> }[];
  };
}

/** Where a handed-over file has got to, as far as B2 can tell. */
export type HandoffState =
  | { state: 'filed'; size: number; contentType?: string }
  | { state: 'waiting' }
  | { state: 'gone' };

// Lives beside the zip streamer, which needs it and must not import this file
// back; re-exported so it resolves where it always has.
export { contentDisposition } from './download-names';

/**
 * Backblaze B2 via its S3-compatible API.
 *
 * Uploads use presigned URLs: the client PUTs directly to B2 and file bytes
 * never transit this server. Proxying them instead would put every photo and
 * video through the API's memory and bandwidth, which is the fastest way to
 * make a media app fall over.
 */
/**
 * How many single deletes are in flight at once when DeleteObjects cannot be
 * used. A pool rather than rounds: in rounds of eight, each round waited on
 * its slowest request, and one slow handshake held up seven finished ones.
 */
const SINGLE_DELETE_CONCURRENCY = 16;

/**
 * Files per step of a selection's delete. Each step's files are forgotten as
 * soon as their objects are gone, so a long delete that outlives the app's
 * wait has still removed what it got through, rather than nothing until the
 * very end.
 */
const DELETE_CHUNK_FILES = 100;

/**
 * Keys the server mints for itself, outside any user's prefix. A chat photo's
 * small copy sits beside it with `-t` on the end (ChatFilesService).
 */
const SERVER_KEY = /^(support|receipts|chat)\/\d{4}\/\d{2}\/[0-9a-f-]{36}(-t)?\.[a-z0-9]{2,5}$/;

/**
 * How long an open read may go without a byte moving before it is closed.
 *
 * Long enough for somebody who pauses a download in their browser and comes
 * back to it; a download cut later than that resumes by Range.
 */
const DOWNLOAD_IDLE_MS = 5 * 60_000;

/** The same for work in the background, which reads as fast as it is sent to. */
const BACKGROUND_IDLE_MS = 60_000;

/**
 * How long storage may take to start answering a read, tries and all.
 *
 * The main client's own limits do not add up to one: its request timeout only
 * writes to the log, so a read storage accepted and never answered waited for
 * good, with its connection.
 */
const OPEN_TIMEOUT_MS = 90_000;

/** How often to log that connections to storage are slow to open. */
const SLOW_REPORT_MS = 10 * 60_000;

/** Times a film is sent before its upload is failed; see putDerivedFile. */
const FILE_UPLOAD_TRIES = 3;

/** How an object is read; see readStreamWithSize. */
export interface ReadOptions {
  /** Somebody is waiting for it: use the connections kept for downloads. */
  forDownload?: boolean;
  /** Stops the read, whether or not storage has answered yet. */
  signal?: AbortSignal;
}

@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name);
  private readonly client: S3Client | null;
  /**
   * Used only for the HEAD that confirms an upload. On its own small pool of
   * connections it never queues behind a burst of full-size reads (the
   * thumbnail work), which starved confirms into "Could not reach storage"
   * on large batches.
   */
  private readonly metaClient: S3Client | null;
  /**
   * Reads somebody is waiting for in front of a screen: client-link downloads
   * and zips.
   *
   * On connections of their own, so that nothing done in the background can
   * use them up. They shared the main client's fifty, and when those ran out
   * the thumbnails and the downloads went down together.
   *
   * It gives up sooner, too. The main client waits a minute and more for a
   * connection, which is right for work nobody is watching; a phone drops a
   * download it has heard nothing of for 45 seconds and asks again. Two tries
   * of twenty seconds answer inside that, one way or the other.
   */
  private readonly downloadClient: S3Client | null;
  /** Slow connections since that was last logged; see noteSlowConnection. */
  private slowConnections = 0;
  private slowReportedAt = 0;

  constructor(
    private readonly config: StorageConfig,
    private readonly quota: QuotaService,
    private readonly mediaLink: MediaLinkService,
    private readonly feed: WorkspaceActivityService,
  ) {
    const onSlow = () => this.noteSlowConnection();
    this.client = config.isConfigured
      ? new S3Client({
          endpoint: config.endpoint,
          region: config.region,
          credentials: {
            accessKeyId: config.keyId,
            secretAccessKey: config.applicationKey,
          },
          forcePathStyle: config.forcePathStyle,
          /**
           * The SDK's defaults assume a fast, close network. On a home
           * connection behind Docker's NAT the TLS handshake to B2 measures
           * 8+ seconds, which blew the default connection timeout and
           * surfaced to users as "Could not reach storage" on a file that had
           * in fact uploaded perfectly.
           *
           * A NodeHttpHandler instance rather than the plain-object form: the
           * object form was silently ignored here, leaving the ~1s default in
           * place.
           *
           * These calls carry metadata only — a HEAD or a DELETE, never the
           * bytes, which go straight from the device to the bucket — so
           * waiting longer costs nothing but a slower failure in the
           * genuinely-broken case. The keep-alive agent means the expensive
           * handshake is paid once rather than per request.
           *
           * Some connections never open at all, and waiting does not help
           * those: StorageAgent opens another beside one that is slow.
           */
          requestHandler: new NodeHttpHandler({
            connectionTimeout: 20_000,
            requestTimeout: 30_000,
            httpsAgent: new StorageAgent({ keepAlive: true, maxSockets: 50, onSlow }),
          }),
          // Three attempts with the SDK's own backoff, so one slow handshake
          // does not fail a confirm that would have worked on a retry.
          maxAttempts: 3,
        })
      : null;
    this.metaClient = config.isConfigured
      ? new S3Client({
          endpoint: config.endpoint,
          region: config.region,
          credentials: {
            accessKeyId: config.keyId,
            secretAccessKey: config.applicationKey,
          },
          forcePathStyle: config.forcePathStyle,
          requestHandler: new NodeHttpHandler({
            connectionTimeout: 20_000,
            requestTimeout: 30_000,
            httpsAgent: new StorageAgent({ keepAlive: true, maxSockets: 12, onSlow }),
          }),
          maxAttempts: 4,
        })
      : null;
    this.downloadClient = config.isConfigured
      ? new S3Client({
          endpoint: config.endpoint,
          region: config.region,
          credentials: {
            accessKeyId: config.keyId,
            secretAccessKey: config.applicationKey,
          },
          forcePathStyle: config.forcePathStyle,
          requestHandler: new NodeHttpHandler({
            connectionTimeout: 10_000,
            requestTimeout: 20_000,
            // Without this the handler only logs that the time is up, and
            // goes on waiting for an answer that may never come.
            throwOnRequestTimeout: true,
            httpsAgent: new StorageAgent({ keepAlive: true, maxSockets: 64, onSlow }),
          }),
          maxAttempts: 2,
        })
      : null;
    if (this.client) sendContentMd5OnBulkDelete(this.client);
  }

  /**
   * Set once DeleteObjects has been refused as a request, so later deletes
   * go straight to deleting one object at a time. Per process: a deploy that
   * fixes the store, or a new store, gets asked again.
   */
  private bulkDeleteRefused = false;

  /**
   * Deletes objects, and returns the keys confirmed gone. Never throws.
   *
   * DeleteObjects first: a thousand at a time, one request per bucket, sent
   * with the Content-MD5 B2 wants (see bulk-delete-md5). Whatever it did not
   * confirm gone, because the request was refused or the key came back in its
   * Errors, is tried again on its own with DeleteObject, which carries no
   * checksum — the path every delete took while B2 refused the SDK's own
   * checksum, and still the one taken if a store refuses DeleteObjects.
   *
   * Logs counts and codes, never keys: a log line naming a client's files
   * outlives the files.
   */
  private async deleteFromBuckets(
    keys: readonly string[],
    context: string,
  ): Promise<Set<string>> {
    const client = this.requireClient();
    const gone = new Set<string>();
    const retry: string[] = [];
    const describe = (err: unknown) => {
      const e = err as { name?: string; Code?: string; message?: string; $metadata?: { httpStatusCode?: number } };
      return `${e.$metadata?.httpStatusCode ?? '?'} ${e.Code ?? e.name ?? 'Error'}: ${String(e.message ?? err).slice(0, 160)}`;
    };

    for (let i = 0; i < keys.length; i += 1000) {
      const batch = keys.slice(i, i + 1000);
      if (this.bulkDeleteRefused) {
        retry.push(...batch);
        continue;
      }
      const byBucket = new Map<string, string[]>();
      for (const key of batch) {
        const bucket = this.config.bucketForKey(key);
        byBucket.set(bucket, [...(byBucket.get(bucket) ?? []), key]);
      }
      await Promise.all(
        [...byBucket].map(async ([Bucket, list]) => {
          try {
            const result = await client.send(
              new DeleteObjectsCommand({
                Bucket,
                Delete: { Objects: list.map((Key) => ({ Key })), Quiet: false },
              }),
            );
            for (const item of result.Deleted ?? []) if (item.Key) gone.add(item.Key);
            const errors = result.Errors ?? [];
            if (errors.length > 0) {
              this.logger.warn(
                `${context}: ${errors.length} object(s) refused by DeleteObjects (${errors[0].Code ?? 'unknown'}); trying them one at a time`,
              );
            }
            for (const key of list) if (!gone.has(key)) retry.push(key);
          } catch (err) {
            // Refused as a request, rather than lost on the way: it will be
            // refused the same way next time.
            const status = (err as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
            if (status === 400 || status === 501) this.bulkDeleteRefused = true;
            this.logger.warn(`${context}: DeleteObjects failed (${describe(err)}); deleting one at a time`);
            retry.push(...list);
          }
        }),
      );
    }

    // A pool of a few: hundreds at once would trip the store's rate limits.
    let next = 0;
    let failed = 0;
    let reason = '';
    const worker = async () => {
      while (next < retry.length) {
        const Key = retry[next];
        next += 1;
        try {
          await client.send(new DeleteObjectCommand({ Bucket: this.config.bucketForKey(Key), Key }));
          gone.add(Key);
        } catch (err) {
          failed += 1;
          reason ||= describe(err);
        }
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(SINGLE_DELETE_CONCURRENCY, retry.length) }, worker),
    );
    if (failed > 0) this.logger.warn(`${context}: ${failed} object(s) could not be deleted (${reason})`);
    return gone;
  }

  /**
   * Says that connections to storage are slow to open, once every ten minutes
   * at most. Each costs a second or two now rather than failing something, so
   * this line is the only sign of a bad connection to the internet.
   */
  private noteSlowConnection(): void {
    this.slowConnections += 1;
    if (Date.now() - this.slowReportedAt < SLOW_REPORT_MS) return;
    this.logger.warn(
      `${this.slowConnections} new connection(s) to storage were slow to open or never did; opened others beside them`,
    );
    this.slowConnections = 0;
    this.slowReportedAt = Date.now();
  }

  private requireClient(): S3Client {
    if (!this.client) {
      throw new ServiceUnavailableException('Storage is not configured');
    }
    return this.client;
  }

  /**
   * Every object lives under `users/<userId>/`. The prefix is the ownership
   * boundary — it is what makes assertOwned meaningful, and it is why keys are
   * generated here rather than accepted from the client. A client-supplied key
   * would let anyone write to `users/<someone-else>/avatars/...` and overwrite
   * another user's files.
   */
  private buildKey(
    userId: string,
    scope: UploadScope,
    contentType: string,
  ): string {
    const now = new Date();
    const year = now.getUTCFullYear();
    const month = String(now.getUTCMonth() + 1).padStart(2, '0');
    const ext = EXTENSION_BY_CONTENT_TYPE[contentType] ?? 'bin';
    return `users/${userId}/${scope}/${year}/${month}/${randomUUID()}.${ext}`;
  }

  /**
   * Rejects a key that is malformed before it is used for anything.
   *
   * Traversal and absolute forms are refused first, so `users/<me>/../<them>/x.jpg`
   * cannot slip past a prefix comparison further down.
   */
  private assertSafeKey(key: string): void {
    if (!this.isSafeKey(key)) {
      throw new BadRequestException('Invalid object key');
    }
  }

  /** `assertSafeKey` as a test, for a caller that skips a bad key rather than failing. */
  private isSafeKey(key: string): boolean {
    return (
      !!key &&
      !key.includes('..') &&
      !key.startsWith('/') &&
      !key.includes('//') &&
      !key.includes('\\')
    );
  }

  /**
   * Rejects any key that is not inside the caller's own prefix.
   *
   * Still the right check for keys the caller minted themselves — confirming
   * and filing their own uploads. Not for rows merely billed to them: a
   * collaborator's upload into their album is billed to the owner but keeps
   * the collaborator's prefix. Anything reachable through a *shared* album
   * must use `assertCanAccess` instead, because there the prefix answers the
   * wrong question: it says who uploaded the object, not who is allowed to
   * read it.
   */
  private assertOwned(userId: string, key: string): void {
    this.assertSafeKey(key);
    if (!key.startsWith(`users/${userId}/`)) {
      throw new ForbiddenException('You do not have access to that object');
    }
  }

  /**
   * Rejects a caller who lacks at least `required` access to an object.
   *
   * The owner always passes. Everyone else needs a grant on the album the file
   * sits in, from an invitation they accepted, at or above the level asked
   * for — so a client given `view` can browse a gallery and still not pull the
   * originals down.
   */
  private async assertCanAccess(
    userId: string,
    key: string,
    required: MediaAccess,
  ): Promise<void> {
    this.assertSafeKey(key);
    const access = await this.quota.accessForKey(userId, key);
    if (!accessAllows(access, required)) {
      throw new ForbiddenException('You do not have access to that object');
    }
  }

  /**
   * Everything that has to be true before a client is handed any signed URL:
   * a type we accept, a size within `maxBytes`, the profile-photo limits, access
   * to the album and room in whoever it will be billed to.
   *
   * Shared by the single PUT and the multipart start, so a file cannot be
   * refused one way and let through the other.
   */
  private async authoriseUpload(
    userId: string,
    input: {
      contentType: string;
      scope: UploadScope;
      contentLength: number;
      albumId?: string;
    },
    maxBytes: number,
  ): Promise<string> {
    if (
      !(ALLOWED_CONTENT_TYPES as readonly string[]).includes(input.contentType)
    ) {
      throw new BadRequestException(
        `Unsupported content type: ${input.contentType}`,
      );
    }

    if (input.contentLength <= 0 || input.contentLength > maxBytes) {
      // A file over a type's own ceiling is told the ceilings in gigabytes;
      // a single PUT over its 500 MB is a client that should have gone in
      // parts, and keeps the plain bound.
      throw new BadRequestException(
        input.contentLength > 0 && maxBytes >= MULTIPART_MAX_BYTES
          ? TOO_LARGE_MESSAGE
          : `File size must be between 1 byte and ${maxBytes} bytes`,
      );
    }

    // A profile photo is re-encoded in place on confirm, and one that cannot
    // be is deleted and refused there. Saying no here instead spares the
    // person the upload, and keeps anything sharp would refuse — a film, a
    // PDF, a file too big to decode — out of the public bucket altogether.
    if (input.scope === 'covers') {
      if (!(COVER_CONTENT_TYPES as readonly string[]).includes(input.contentType)) {
        throw new BadRequestException('A cover has to be a JPEG, PNG, WebP or AVIF photo.');
      }
      if (input.contentLength > MAX_COVER_BYTES) {
        throw new BadRequestException('That photo is too large for a cover. Choose one under 15 MB.');
      }
      // Before signing, not at PATCH /me/profile/cover: without a CDN there is
      // no URL a cover could be stored as, and finding that out after the
      // bytes are up leaves a public object nothing can ever point at.
      if (!this.config.cdnBaseUrl) {
        throw new ServiceUnavailableException('Covers are not available right now.');
      }
    }
    if (input.scope === 'avatars') {
      if (!(PROFILE_PHOTO_CONTENT_TYPES as readonly string[]).includes(input.contentType)) {
        throw new BadRequestException('A profile photo has to be an image file.');
      }
      if (input.contentLength > MAX_AVATAR_BYTES) {
        throw new BadRequestException(
          'That photo is too large for a profile photo. Choose one under 40 MB.',
        );
      }
    }

    // A profile photo is the caller's own, billed to the caller, whatever
    // album the client happened to name. confirm files it under no album for
    // the same reason (StorageController.confirm).
    const albumId =
      input.scope === 'avatars' || input.scope === 'covers' ? undefined : input.albumId;

    // Last chance to refuse: once the client holds a signed URL the server is
    // out of the loop. The size is pinned into the signature below, so it
    // cannot be understated here and exceeded at upload time.
    //
    // Against whoever the file will be billed to. Into someone else's album
    // that is the album's owner (see `statObject`), so their storage is the
    // one that has to have room — and not being allowed to add to the album
    // at all is worth saying now rather than after the bytes have gone up.
    if (albumId) {
      const access = await this.quota.accessForAlbum(userId, albumId);
      if (!accessAllows(access, 'upload')) {
        throw new ForbiddenException('You cannot add media to that album');
      }
      const billedTo =
        access === 'owner' ? userId : ((await this.quota.albumOwner(albumId)) ?? userId);
      await this.quota.assertCanStore(
        billedTo,
        input.contentLength,
        billedTo === userId ? 'yours' : 'album-owner',
      );
      return billedTo;
    }
    await this.quota.assertCanStore(userId, input.contentLength);
    return userId;
  }

  async createUploadUrl(
    userId: string,
    input: {
      contentType: string;
      scope: UploadScope;
      contentLength: number;
      /** The album it is for, whose owner's storage it will count toward. */
      albumId?: string;
    },
  ): Promise<UploadTicket> {
    const client = this.requireClient();
    const billedTo = await this.authoriseUpload(userId, input, MAX_UPLOAD_BYTES);

    const key = this.buildKey(userId, input.scope, input.contentType);
    const isPublic = input.scope === 'avatars' || input.scope === 'covers';
    await this.quota.reserveUpload({
      key,
      billedTo,
      uploaderId: userId,
      sizeBytes: input.contentLength,
      countsForSeconds: RESERVE_SINGLE_COUNTS_SECONDS,
      expiresInSeconds: isPublic ? UNCONFIRMED_PUBLIC_KEEP_SECONDS : UNCONFIRMED_KEEP_SECONDS,
    });

    // The type is signed (SIGNED_PUT_HEADERS), so the bucket refuses a PUT
    // that says anything else: an account can't upload "a photo" as
    // text/html and serve it from our CDN. The size is checked after the
    // fact, in statObject, against the reservation.
    const command = new PutObjectCommand({
      Bucket: this.config.bucketForScope(input.scope),
      Key: key,
      ContentType: input.contentType,
      ContentLength: input.contentLength,
    });

    const uploadUrl = await getSignedUrl(client, command, {
      expiresIn: UPLOAD_URL_TTL_SECONDS,
      signableHeaders: SIGNED_PUT_HEADERS,
    });

    return {
      key,
      uploadUrl,
      // Deliberately the durable CDN form, not a signed one. Callers *store*
      // this — `avatarUrl` is written straight from it — and a signed URL put
      // in a database is a URL that stops working in an hour. Album media does
      // not use this field; it is re-read from the file list, which signs.
      publicUrl: this.config.publicUrl(key),
      requiredHeaders: {
        'Content-Type': input.contentType,
        'Content-Length': String(input.contentLength),
      },
      expiresAt: new Date(
        Date.now() + UPLOAD_URL_TTL_SECONDS * 1000,
      ).toISOString(),
    };
  }

  /**
   * Begins a multipart upload (docs/LARGE_UPLOADS.md).
   *
   * The same refusals as a single PUT, applied to the whole file before a part
   * is signed, but against the multipart ceiling. The client then asks for one
   * URL per part, so no transfer has to fit in a single presigned window and
   * a failed part is retried on its own.
   */
  async startMultipart(
    userId: string,
    input: {
      contentType: string;
      scope: UploadScope;
      contentLength: number;
      albumId?: string;
    },
  ): Promise<MultipartStart> {
    const client = this.requireClient();

    // Profile photos are re-encoded in place on confirm and are held to a few
    // megabytes; there is nothing to gain from sending one in parts.
    if (input.scope === 'avatars' || input.scope === 'covers') {
      throw new BadRequestException('A profile photo is not sent in parts.');
    }
    const billedTo = await this.authoriseUpload(
      userId,
      input,
      maxUploadBytesFor(input.contentType),
    );

    const partSize = multipartPartBytes(input.contentLength);
    const partCount = Math.ceil(input.contentLength / partSize);
    if (partCount > MULTIPART_MAX_PARTS) {
      throw new BadRequestException(TOO_LARGE_MESSAGE);
    }

    const key = this.buildKey(userId, input.scope, input.contentType);
    let uploadId: string | undefined;
    try {
      const created = await client.send(
        new CreateMultipartUploadCommand({
          Bucket: this.config.bucketForScope(input.scope),
          Key: key,
          ContentType: input.contentType,
        }),
      );
      uploadId = created.UploadId;
    } catch (err) {
      this.logger.error(`CreateMultipartUpload failed for ${key}: ${String(err)}`);
    }
    if (!uploadId) {
      throw new ServiceUnavailableException('Could not reach storage');
    }

    await this.quota.reserveUpload({
      key,
      billedTo,
      uploaderId: userId,
      sizeBytes: input.contentLength,
      uploadId,
      partCount,
      countsForSeconds: RESERVE_MULTIPART_SECONDS,
      expiresInSeconds: Math.max(RESERVE_MULTIPART_SECONDS, UNCONFIRMED_KEEP_SECONDS),
    });

    return { key, uploadId, partSize, partCount };
  }

  /**
   * A presigned URL for one part, minted when that part is about to be sent.
   *
   * The part's length is signed, so a part cannot be larger than the client
   * said, and a part can never be more than the part size its upload was
   * started with (`multipartPartBytes` of the declared length).
   */
  async createPartUrl(
    userId: string,
    input: { key: string; uploadId: string; partNumber: number; contentLength: number },
  ): Promise<PartTicket> {
    const client = this.requireClient();
    this.assertOwned(userId, input.key);

    if (
      !Number.isInteger(input.partNumber) ||
      input.partNumber < 1 ||
      input.partNumber > MULTIPART_MAX_PARTS
    ) {
      throw new BadRequestException('Invalid part number');
    }
    if (
      !Number.isInteger(input.contentLength) ||
      input.contentLength < 1 ||
      input.contentLength > MULTIPART_MAX_PART_BYTES
    ) {
      throw new BadRequestException('Invalid part size');
    }

    // Held to what the upload was started as. Before this, one upload declared
    // at a single byte could be sent ten thousand parts, about 160 GB, none of
    // it counted. An upload with no reservation began before they existed.
    const started = await this.quota.renewMultipartReservation(
      userId,
      input.key,
      RESERVE_MULTIPART_SECONDS,
    );
    if (started) {
      if (started.uploadId && started.uploadId !== input.uploadId) {
        throw new BadRequestException('Invalid upload');
      }
      if (started.partCount && input.partNumber > started.partCount) {
        throw new BadRequestException('Invalid part number');
      }
      if (started.sizeBytes && input.contentLength > multipartPartBytes(started.sizeBytes)) {
        throw new BadRequestException('Invalid part size');
      }
    }

    const uploadUrl = await getSignedUrl(
      client,
      new UploadPartCommand({
        Bucket: this.config.bucketForKey(input.key),
        Key: input.key,
        UploadId: input.uploadId,
        PartNumber: input.partNumber,
        ContentLength: input.contentLength,
      }),
      { expiresIn: UPLOAD_URL_TTL_SECONDS },
    );

    return {
      uploadUrl,
      requiredHeaders: { 'Content-Length': String(input.contentLength) },
      expiresAt: new Date(Date.now() + UPLOAD_URL_TTL_SECONDS * 1000).toISOString(),
    };
  }

  /**
   * Assembles the parts into the object, then checks what was actually stored.
   *
   * The size declared at the start is not pinned anywhere B2 can see, so a
   * client could say 1 MB and send 10 GB. The real size is read back here and
   * held to the same ceiling and the same quota; an object that fails either
   * is deleted rather than left behind, unbilled.
   *
   * Does not record the file: the client calls `confirm` next, exactly as
   * after a single PUT, which does the quota row, the feed and the thumbnail.
   */
  async completeMultipart(
    userId: string,
    input: {
      key: string;
      uploadId: string;
      parts: { partNumber: number; etag: string }[];
      albumId?: string;
    },
  ): Promise<{ key: string; size: number }> {
    const client = this.requireClient();
    this.assertOwned(userId, input.key);

    const parts = [...input.parts].sort((a, b) => a.partNumber - b.partNumber);
    const consecutive = parts.every((p, i) => p.partNumber === i + 1);
    if (parts.length === 0 || parts.length > MULTIPART_MAX_PARTS || !consecutive) {
      throw new BadRequestException('The parts are incomplete');
    }

    const bucket = this.config.bucketForKey(input.key);
    try {
      await client.send(
        new CompleteMultipartUploadCommand({
          Bucket: bucket,
          Key: input.key,
          UploadId: input.uploadId,
          MultipartUpload: {
            Parts: parts.map((p) => ({ PartNumber: p.partNumber, ETag: p.etag })),
          },
        }),
      );
    } catch (err) {
      const status = httpStatusOf(err);
      const refused = status !== undefined && status >= 400 && status < 500;
      // Asked twice, because the answer to the first was lost on its way or
      // whoever was giving it stopped: the parts are gone and the file is
      // there. A key is used for one upload only, so it is this one.
      const landed = refused
        ? await this.headUpload(userId, input.key).catch(() => null)
        : null;
      if (!landed) {
        this.logger.error(`CompleteMultipartUpload failed for ${input.key}: ${String(err)}`);
        if (refused) {
          throw new BadRequestException('The upload could not be assembled. Please try again.');
        }
        throw new ServiceUnavailableException('Could not reach storage');
      }
      // Counted already, so not held to the storage once more on top of itself.
      if (await this.quota.isRecorded(input.key)) return { key: input.key, size: landed.size };
    }

    let size: number;
    try {
      const head = await client.send(
        new HeadObjectCommand({ Bucket: bucket, Key: input.key }),
      );
      size = head.ContentLength ?? 0;
    } catch (err) {
      this.logger.error(`HEAD failed after multipart for ${input.key}: ${String(err)}`);
      throw new ServiceUnavailableException('Could not reach storage');
    }

    await this.holdAssembled(userId, input.key, size, input.albumId);
    return { key: input.key, size };
  }

  /**
   * Holds an assembled upload to the ceiling and the storage it is billed to,
   * by its real size, and deletes it when it fails either.
   *
   * The size declared at the start is pinned nowhere B2 can see, so this is
   * the only real check on a file sent in parts: after `completeMultipart`,
   * and after the background-upload job assembles one (finishHandoff).
   */
  private async holdAssembled(
    userId: string,
    key: string,
    size: number,
    albumId?: string,
  ): Promise<void> {
    try {
      if (size > maxUploadBytesForKey(key)) {
        throw new BadRequestException(TOO_LARGE_MESSAGE);
      }
      let billedTo = userId;
      if (albumId) {
        const access = await this.quota.accessForAlbum(userId, albumId);
        if (!accessAllows(access, 'upload')) {
          throw new ForbiddenException('You cannot add media to that album');
        }
        if (access !== 'owner') {
          billedTo = (await this.quota.albumOwner(albumId)) ?? userId;
        }
      }
      await this.quota.assertCanStore(
        billedTo,
        size,
        billedTo === userId ? 'yours' : 'album-owner',
        // Its reservation is this same file, now checked by its real size.
        key,
      );
    } catch (err) {
      // Through deleteFromBuckets, so a store that refuses DeleteObjects
      // still has the object removed one at a time. It never throws.
      const gone = await this.deleteFromBuckets([key], 'completeMultipart refusal');
      if (!gone.has(key)) {
        this.logger.error('Could not remove a refused multipart upload');
      }
      throw err;
    }
  }

  /**
   * The storage check for a single-PUT upload at confirm, against the account
   * statObject is about to bill. A refused file is deleted, as holdAssembled
   * deletes a refused multipart one: kept, it would be bytes in the bucket
   * that no account counts.
   */
  private async holdConfirmed(
    userId: string,
    billedTo: string,
    key: string,
    size: number,
  ): Promise<void> {
    try {
      await this.quota.assertCanStore(
        billedTo,
        size,
        billedTo === userId ? 'yours' : 'album-owner',
        // Its reservation is this same file, now checked by its real size.
        key,
      );
    } catch (err) {
      const gone = await this.deleteFromBuckets([key], 'confirm refusal');
      if (!gone.has(key)) {
        this.logger.error('Could not remove a refused upload');
      }
      throw err;
    }
  }

  /**
   * Gives up on a multipart upload and releases its parts.
   *
   * B2 bills for the parts of an unfinished upload until something removes
   * them. A upload that is already gone counts as aborted.
   */
  async abortMultipart(
    userId: string,
    input: { key: string; uploadId: string },
  ): Promise<void> {
    const client = this.requireClient();
    this.assertOwned(userId, input.key);
    try {
      await client.send(
        new AbortMultipartUploadCommand({
          Bucket: this.config.bucketForKey(input.key),
          Key: input.key,
          UploadId: input.uploadId,
        }),
      );
    } catch (err) {
      const status = (err as { $metadata?: { httpStatusCode?: number } }).$metadata
        ?.httpStatusCode;
      if (status !== 404) {
        this.logger.error(`AbortMultipartUpload failed for ${input.key}: ${String(err)}`);
        throw new ServiceUnavailableException('Could not reach storage');
      }
    }
    await this.quota.releaseUpload(input.key);
  }

  /**
   * Mints a background-upload batch (docs/BACKGROUND_UPLOADS.md): for each
   * file a key and every URL it needs, each good for a day, so the phone can
   * hand the whole batch to iOS or Android and never call back.
   *
   * Refused as a whole, before anything is signed or started: a type the
   * library does not take, a file over the multipart ceiling, an album the
   * caller may not add to, or a batch that does not fit in the storage it is
   * billed to. The storage check is on the sum: fifty files that each fit can
   * still overflow together, and the phone hands them over together.
   *
   * Records nothing. UploadHandoffService keeps the rows; on a failure part
   * way through, the multipart uploads already opened here are released.
   */
  async createHandoffs(
    userId: string,
    albumId: string,
    files: HandoffFile[],
  ): Promise<HandoffTicket[]> {
    const client = this.requireClient();
    if (files.length === 0) return [];
    for (const file of files) {
      if (!(ALLOWED_CONTENT_TYPES as readonly string[]).includes(file.contentType)) {
        throw new BadRequestException(`Unsupported content type: ${file.contentType}`);
      }
      if (
        !Number.isInteger(file.contentLength) ||
        file.contentLength <= 0 ||
        file.contentLength > maxUploadBytesFor(file.contentType)
      ) {
        throw new BadRequestException(TOO_LARGE_MESSAGE);
      }
    }
    const total = files.reduce((sum, file) => sum + file.contentLength, 0);
    // The album and the batch's bytes, once. Types and sizes were checked file
    // by file above, so the ceiling given is the batch's own size.
    await this.authoriseUpload(
      userId,
      { contentType: files[0].contentType, scope: 'albums', contentLength: total, albumId },
      total,
    );

    const bucket = this.config.bucketForScope('albums');
    const expiresAt = new Date(Date.now() + HANDOFF_URL_TTL_SECONDS * 1000).toISOString();
    const sign = { expiresIn: HANDOFF_URL_TTL_SECONDS };
    // A whole-file PUT carries the type; a part has none to sign.
    const signPut = { ...sign, signableHeaders: SIGNED_PUT_HEADERS };
    const tickets: HandoffTicket[] = [];
    try {
      for (const file of files) {
        const key = this.buildKey(userId, 'albums', file.contentType);
        const base = { key, contentType: file.contentType, size: file.contentLength, expiresAt };
        if (file.contentLength < MULTIPART_MIN_BYTES) {
          const uploadUrl = await getSignedUrl(
            client,
            new PutObjectCommand({
              Bucket: bucket,
              Key: key,
              ContentType: file.contentType,
              ContentLength: file.contentLength,
            }),
            signPut,
          );
          tickets.push({
            ...base,
            single: {
              uploadUrl,
              requiredHeaders: {
                'Content-Type': file.contentType,
                'Content-Length': String(file.contentLength),
              },
            },
          });
          continue;
        }

        let uploadId: string | undefined;
        try {
          const created = await client.send(
            new CreateMultipartUploadCommand({
              Bucket: bucket,
              Key: key,
              ContentType: file.contentType,
            }),
          );
          uploadId = created.UploadId;
        } catch (err) {
          this.logger.error(`CreateMultipartUpload failed for ${key}: ${String(err)}`);
        }
        if (!uploadId) throw new ServiceUnavailableException('Could not reach storage');

        const partSize = multipartPartBytes(file.contentLength);
        const partCount = Math.ceil(file.contentLength / partSize);
        const parts: NonNullable<HandoffTicket['multipart']>['parts'] = [];
        for (let partNumber = 1; partNumber <= partCount; partNumber++) {
          const length = Math.min(
            partSize,
            file.contentLength - (partNumber - 1) * partSize,
          );
          const uploadUrl = await getSignedUrl(
            client,
            new UploadPartCommand({
              Bucket: bucket,
              Key: key,
              UploadId: uploadId,
              PartNumber: partNumber,
              ContentLength: length,
            }),
            sign,
          );
          parts.push({ partNumber, uploadUrl, requiredHeaders: { 'Content-Length': String(length) } });
        }
        tickets.push({
          ...base,
          multipart: { uploadId, partSize, partCount, parts },
        });
      }
    } catch (err) {
      // Nothing of a refused batch is handed over, so nothing of it is kept.
      await Promise.all(
        tickets
          .filter((ticket) => ticket.multipart)
          .map((ticket) =>
            this.discardHandoff({ key: ticket.key, uploadId: ticket.multipart?.uploadId ?? null }),
          ),
      );
      throw err;
    }
    return tickets;
  }

  /**
   * Finishes a handed-over file if it has landed, as the phone's `confirm`
   * would: a single PUT is filed in its album; a file sent in parts is first
   * assembled from B2's own list of its parts, then held to the same checks as
   * `completeMultipart`, then filed.
   *
   * 'waiting' while bytes are still to come; 'gone' once there is nothing left
   * to finish (the parts were released). Throws a 4xx when the file is
   * refused (over the ceiling, out of storage, no longer allowed in the
   * album), and has then already deleted it if it was assembled here.
   *
   * Safe to repeat, and to race with the phone: filing is idempotent on the
   * key, and an upload completed elsewhere is found by its object.
   */
  async finishHandoff(handoff: {
    key: string;
    userId: string;
    albumId: string | null;
    originalName: string | null;
    lastModified: number | null;
    uploadId: string | null;
    partCount: number | null;
  }): Promise<HandoffState> {
    const file = async (): Promise<HandoffState | null> => {
      const stat = await this.statObject(
        handoff.userId,
        handoff.key,
        handoff.albumId ?? undefined,
        handoff.originalName ?? undefined,
        handoff.lastModified ?? undefined,
      );
      return stat.exists
        ? { state: 'filed', size: stat.size, contentType: stat.contentType }
        : null;
    };

    if (!handoff.uploadId) return (await file()) ?? { state: 'waiting' };

    const client = this.requireClient();
    const bucket = this.config.bucketForKey(handoff.key);
    let parts: { PartNumber?: number; ETag?: string }[];
    try {
      parts = await this.listAllParts(client, bucket, handoff.key, handoff.uploadId);
    } catch (err) {
      if (httpStatusOf(err) === 404) {
        // No such upload: completed already, by this job or by a phone that
        // finished it itself, or released. The object says which.
        return (await file()) ?? { state: 'gone' };
      }
      this.logger.error(`ListParts failed for ${handoff.key}: ${String(err)}`);
      throw new ServiceUnavailableException('Could not reach storage');
    }

    const sorted = parts
      .filter((part) => part.PartNumber && part.ETag)
      .sort((a, b) => (a.PartNumber ?? 0) - (b.PartNumber ?? 0));
    const complete =
      handoff.partCount !== null &&
      sorted.length === handoff.partCount &&
      sorted.every((part, at) => part.PartNumber === at + 1);
    if (!complete) return { state: 'waiting' };

    try {
      await client.send(
        new CompleteMultipartUploadCommand({
          Bucket: bucket,
          Key: handoff.key,
          UploadId: handoff.uploadId,
          MultipartUpload: {
            Parts: sorted.map((part) => ({ PartNumber: part.PartNumber, ETag: part.ETag })),
          },
        }),
      );
    } catch (err) {
      const status = httpStatusOf(err);
      if (status === 404) return (await file()) ?? { state: 'gone' };
      this.logger.error(`CompleteMultipartUpload failed for ${handoff.key}: ${String(err)}`);
      if (status && status >= 400 && status < 500) {
        await this.discardHandoff(handoff);
        throw new BadRequestException('The upload could not be assembled.');
      }
      throw new ServiceUnavailableException('Could not reach storage');
    }

    let size: number;
    try {
      const head = await client.send(new HeadObjectCommand({ Bucket: bucket, Key: handoff.key }));
      size = head.ContentLength ?? 0;
    } catch (err) {
      this.logger.error(`HEAD failed after assembling ${handoff.key}: ${String(err)}`);
      throw new ServiceUnavailableException('Could not reach storage');
    }
    await this.holdAssembled(handoff.userId, handoff.key, size, handoff.albumId ?? undefined);
    return (await file()) ?? { state: 'waiting' };
  }

  /**
   * Lets go of a handed-over file that will not be finished: its parts, if it
   * was sent in parts, and its object, if any of it landed. Never throws; what
   * it cannot remove the bucket's lifecycle rule removes later.
   */
  async discardHandoff(handoff: { key: string; uploadId: string | null }): Promise<void> {
    if (handoff.uploadId) {
      try {
        await this.requireClient().send(
          new AbortMultipartUploadCommand({
            Bucket: this.config.bucketForKey(handoff.key),
            Key: handoff.key,
            UploadId: handoff.uploadId,
          }),
        );
      } catch (err) {
        if (httpStatusOf(err) !== 404) {
          this.logger.error(`AbortMultipartUpload failed for ${handoff.key}: ${String(err)}`);
        }
      }
    }
    await this.deleteFromBuckets([handoff.key], 'handoff discarded');
  }

  /** Every part B2 holds for an upload, across pages. */
  private async listAllParts(
    client: S3Client,
    bucket: string,
    key: string,
    uploadId: string,
  ): Promise<{ PartNumber?: number; ETag?: string }[]> {
    const parts: { PartNumber?: number; ETag?: string }[] = [];
    let marker: string | undefined;
    for (;;) {
      const page = await client.send(
        new ListPartsCommand({
          Bucket: bucket,
          Key: key,
          UploadId: uploadId,
          PartNumberMarker: marker,
        }),
      );
      parts.push(...(page.Parts ?? []));
      if (!page.IsTruncated || !page.NextPartNumberMarker) return parts;
      marker = String(page.NextPartNumberMarker);
    }
  }

  /**
   * Refuses any key outside the prefixes the server mints for itself.
   *
   * The three methods below skip the `users/<id>/` ownership check, because
   * what they handle belongs to no one's library: support attachments and
   * receipts, whose owners are rows in `support_attachments` and
   * `money_receipts`. Holding them to their own prefixes is what stops them
   * being a way round that check.
   */
  private assertServerKey(key: string): void {
    this.assertSafeKey(key);
    if (!SERVER_KEY.test(key)) {
      throw new BadRequestException('Invalid object key');
    }
  }

  /**
   * A presigned PUT for a key the server minted — see assertServerKey.
   *
   * Type and size are signed in, as for every upload, so the bytes that
   * arrive are the ones declared. Nothing is recorded against storage: the
   * caller keeps its own row.
   */
  async signServerUpload(
    key: string,
    contentType: string,
    contentLength: number,
  ): Promise<Omit<UploadTicket, 'key' | 'publicUrl'>> {
    const client = this.requireClient();
    this.assertServerKey(key);
    const uploadUrl = await getSignedUrl(
      client,
      new PutObjectCommand({
        Bucket: this.config.bucketForKey(key),
        Key: key,
        ContentType: contentType,
        ContentLength: contentLength,
      }),
      { expiresIn: UPLOAD_URL_TTL_SECONDS, signableHeaders: SIGNED_PUT_HEADERS },
    );
    return {
      uploadUrl,
      requiredHeaders: {
        'Content-Type': contentType,
        'Content-Length': String(contentLength),
      },
      expiresAt: new Date(Date.now() + UPLOAD_URL_TTL_SECONDS * 1000).toISOString(),
    };
  }

  /** What landed under a server-minted key; null when nothing did. */
  async headServerObject(
    key: string,
  ): Promise<{ size: number; contentType?: string } | null> {
    const client = this.requireClient();
    this.assertServerKey(key);
    try {
      const head = await client.send(
        new HeadObjectCommand({ Bucket: this.config.bucketForKey(key), Key: key }),
      );
      return { size: head.ContentLength ?? 0, contentType: head.ContentType };
    } catch (err) {
      const status = (err as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
      if (status === 404) return null;
      this.logger.error(`HEAD failed for a server object: ${String(err)}`);
      throw new ServiceUnavailableException('Could not reach storage');
    }
  }

  /**
   * Copies a server-minted object to another server-minted key, inside the
   * store: nothing passes through this server. A forwarded chat photo is the
   * forwarder's own copy, so the sender unsending theirs takes nothing from
   * the chat it was forwarded to.
   */
  async copyServerObject(fromKey: string, toKey: string): Promise<void> {
    const client = this.requireClient();
    this.assertServerKey(fromKey);
    this.assertServerKey(toKey);
    await client.send(
      new CopyObjectCommand({
        Bucket: this.config.bucketForKey(toKey),
        Key: toKey,
        CopySource: `${this.config.bucketForKey(fromKey)}/${encodeURIComponent(fromKey)}`,
      }),
    );
  }

  /**
   * Copies an object the server made to another key, which may be in the
   * other bucket: a showcase's copies moving between the public bucket and
   * the private one (ShowcaseMediaService.move).
   *
   * Inside the store first. Should the store refuse a copy across buckets,
   * the bytes come through this server instead — slower, but the move still
   * happens, and a post that left the public bucket really leaves it.
   */
  async copyObject(fromKey: string, toKey: string): Promise<void> {
    const client = this.requireClient();
    this.assertSafeKey(fromKey);
    this.assertSafeKey(toKey);
    try {
      await client.send(
        new CopyObjectCommand({
          Bucket: this.config.bucketForKey(toKey),
          Key: toKey,
          CopySource: `${this.config.bucketForKey(fromKey)}/${encodeURIComponent(fromKey)}`,
        }),
      );
      return;
    } catch (err) {
      if (this.config.bucketForKey(fromKey) === this.config.bucketForKey(toKey)) throw err;
      this.logger.warn(`Copy across buckets refused, streaming instead: ${String(err).slice(0, 160)}`);
    }
    const source = await client.send(
      new GetObjectCommand({ Bucket: this.config.bucketForKey(fromKey), Key: fromKey }),
    );
    const body = source.Body as Readable;
    try {
      await client.send(
        new PutObjectCommand({
          Bucket: this.config.bucketForKey(toKey),
          Key: toKey,
          Body: body,
          ContentLength: source.ContentLength,
          ContentType: source.ContentType,
          CacheControl: IMMUTABLE_CACHE_CONTROL,
        }),
      );
    } finally {
      // Read to its end when the write went through; left part way, holding
      // its connection, when it did not.
      body.destroy();
    }
  }

  /**
   * Files a copy of a server-minted object into an album, as if the caller
   * had uploaded it there: the same refusals as an upload ticket (they may
   * add to the album, and whoever it is billed to has room), then the same
   * record as a confirm. The copy is made inside the store, so "Add to album"
   * on a chat photo costs the phone nothing on a weak signal.
   *
   * Recorded like a confirm, so it waits for its previews like one.
   */
  async importToAlbum(
    userId: string,
    input: {
      fromKey: string;
      albumId: string;
      contentType: string;
      sizeBytes: number;
      name: string;
    },
  ): Promise<{ key: string; size: number; contentType?: string }> {
    const client = this.requireClient();
    this.assertServerKey(input.fromKey);
    await this.authoriseUpload(
      userId,
      {
        contentType: input.contentType,
        scope: 'albums',
        contentLength: input.sizeBytes,
        albumId: input.albumId,
      },
      MAX_UPLOAD_BYTES,
    );
    const key = this.buildKey(userId, 'albums', input.contentType);
    await client.send(
      new CopyObjectCommand({
        Bucket: this.config.bucketForKey(key),
        Key: key,
        CopySource: `${this.config.bucketForKey(input.fromKey)}/${encodeURIComponent(input.fromKey)}`,
      }),
    );
    const stat = await this.statObject(userId, key, input.albumId, input.name);
    return { key, size: stat.size, contentType: stat.contentType };
  }

  /** Deletes server-minted objects; the keys confirmed gone come back. */
  async deleteServerObjects(keys: readonly string[], context: string): Promise<Set<string>> {
    for (const key of keys) this.assertServerKey(key);
    if (keys.length === 0) return new Set();
    return this.deleteFromBuckets(keys, context);
  }

  /** Whether objects can be signed at all here. */
  get configured(): boolean {
    return this.client !== null;
  }

  /**
   * A URL that renders this object, for a bucket that is not world-readable.
   *
   * Every media URL the API hands out goes through here. The bucket used to be
   * public behind a CDN, which meant the URL *was* the permission: anyone who
   * came by a link — a forwarded client gallery, a cached page, a log — could
   * fetch the original indefinitely, and none of the access levels enforced on
   * the API applied to it.
   *
   * **The signature is pinned to a window rather than to `now`.** Presigning
   * afresh on every render would return a different URL each time, so nothing
   * would ever be served from cache and a gallery of a few hundred photographs
   * would re-download in full on each visit. Rounding the signing time down to
   * a window makes the URL byte-identical for every request inside it, which
   * is what lets a browser reuse the image it already has. The cost is that
   * real validity is somewhere between `ttl - window` and `ttl`.
   */
  async mediaUrl(
    key: string | null | undefined,
    ttlSeconds: number = DOWNLOAD_URL_TTL_SECONDS,
    /**
     * Filename to save as, which also turns the response into a download.
     *
     * This is the only way to make a share-page download actually save. The
     * HTML `download` attribute is ignored for cross-origin URLs, and media
     * is served from B2, so `<a download>` on a signed URL just opens the
     * photo in a tab and leaves the client to long-press it. Signing
     * `response-content-disposition` moves the decision to the response
     * itself, and costs no bytes through this server.
     *
     * Note it changes the URL, so a download link and a display link for the
     * same object are different strings and cache separately. That is why it
     * is opt-in rather than always on.
     */
    downloadAs?: string,
    /**
     * How many times the file was saved over in the editor (migration 134).
     * Each one moves the signing time back a second, so the link changes
     * with the bytes and nothing shows the old picture from its cache.
     */
    revision = 0,
  ): Promise<string | null> {
    if (!key || !this.client) return null;

    // The public bucket needs no signature, and a plain CDN address caches
    // for good where a signed one changes every six hours.
    if (!downloadAs && this.config.isPublicKey(key)) {
      const url = this.config.publicUrl(key);
      if (url) return url;
    }

    // Pinned to a window sized for this URL's lifetime: five minutes for a
    // one-hour download, six hours for a display link. See signingWindowFor.
    const windowMs = signingWindowFor(ttlSeconds) * 1000;
    const signingDate = new Date(Math.floor(Date.now() / windowMs) * windowMs - (revision % 3600) * 1000);

    return getSignedUrl(
      this.client,
      new GetObjectCommand({
        Bucket: this.config.bucketForKey(key),
        Key: key,
        ...(downloadAs
          ? { ResponseContentDisposition: contentDisposition(downloadAs) }
          : {}),
      }),
      { expiresIn: ttlSeconds, signingDate },
    );
  }

  /**
   * The object's bytes, for the server to read.
   *
   * Deliberately takes no userId: the only caller is the share-link zip, where
   * the token has already been resolved to this album's files. Adding a user
   * check here would mean inventing a user for an anonymous client.
   */
  async readStream(key: string, from = 0, options: ReadOptions = {}): Promise<Readable> {
    return (await this.readStreamWithSize(key, from, options)).stream;
  }

  /**
   * As `readStream`, plus how many bytes the stream will deliver when storage
   * reports it. `from` skips that many bytes, so a zip whose read of an
   * object broke part way can carry on from there.
   *
   * The stream holds a connection to storage until it is read to its end or
   * destroyed, and there are only so many. Whoever asks for one must do one or
   * the other; see closeWhenIdle for what happens to one that is forgotten.
   */
  async readStreamWithSize(
    key: string,
    from = 0,
    { forDownload = false, signal }: ReadOptions = {},
  ): Promise<{ stream: Readable; size?: number }> {
    const main = this.requireClient();
    const client = forDownload ? (this.downloadClient ?? main) : main;
    this.assertSafeKey(key);
    // Only until storage answers: the body that follows has closeWhenIdle.
    const opening = new AbortController();
    const slow = setTimeout(() => opening.abort(), OPEN_TIMEOUT_MS);
    const res = await client
      .send(
        new GetObjectCommand({
          Bucket: this.config.bucketForKey(key),
          Key: key,
          ...(from > 0 ? { Range: `bytes=${from}-` } : {}),
        }),
        { abortSignal: signal ? AbortSignal.any([signal, opening.signal]) : opening.signal },
      )
      .finally(() => clearTimeout(slow));
    const stream = res.Body as Readable;
    // A connection cut while the stream waits for its reader is not an error
    // nobody heard, which would end the process: the reader finds the stream
    // broken when it gets there.
    stream.on('error', () => undefined);
    const idleMs = forDownload ? DOWNLOAD_IDLE_MS : BACKGROUND_IDLE_MS;
    closeWhenIdle(stream, idleMs, () =>
      this.logger.warn(`Closed a read of ${key}: nothing moved on it for ${idleMs / 1000} seconds`),
    );
    return { stream, size: res.ContentLength };
  }

  /**
   * The first `bytes` of an object, for reading its header without the rest.
   *
   * A ranged GET, so an original too large to decode still gives up its EXIF
   * for the cost of a quarter of a megabyte rather than all of it.
   */
  async readHead(key: string, bytes: number): Promise<Buffer> {
    const client = this.requireClient();
    this.assertSafeKey(key);
    const res = await client.send(
      new GetObjectCommand({
        Bucket: this.config.bucketForKey(key),
        Key: key,
        Range: `bytes=0-${Math.max(0, bytes - 1)}`,
      }),
    );
    const chunks: Buffer[] = [];
    for await (const chunk of res.Body as Readable) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string));
    }
    return Buffer.concat(chunks);
  }

  /**
   * Writes a derived object — a thumbnail, or a normalised avatar or cover.
   *
   * Goes to the same bucket as its source so it inherits the same lifecycle:
   * deleting an album's media by prefix takes the thumbnails with it, rather
   * than orphaning them somewhere the retention sweep never looks.
   */
  async putDerived(
    key: string,
    body: Buffer,
    contentType: string,
  ): Promise<void> {
    const client = this.requireClient();
    this.assertSafeKey(key);
    await client.send(
      new PutObjectCommand({
        Bucket: this.config.bucketForKey(key),
        Key: key,
        Body: body,
        ContentType: contentType,
        // Thumbnails, posters and normalised avatars. Without this B2 sends
        // no caching instruction at all, and every client falls back to its
        // own guess — which for React Native's Image and most browsers was
        // to fetch the picture again next time.
        CacheControl: IMMUTABLE_CACHE_CONTROL,
      }),
    );
  }

  /**
   * Writes new bytes over a stored original, under the same key: a HEIC
   * replaced by its JPEG (src/storage/heic/).
   *
   * Refuses when the object is no longer the one the caller read — another
   * size than `expectedSize` — since what is about to be written was made
   * from those bytes. Returns the version it replaced, when the bucket keeps
   * versions (B2 does), so that it can be deleted later rather than kept and
   * billed for ever, and the new object's ETag for the row.
   */
  async replaceOriginal(
    key: string,
    body: Buffer,
    contentType: string,
    expectedSize: number,
  ): Promise<{ previousVersionId: string | null; etag: string | null }> {
    const client = this.requireClient();
    this.assertSafeKey(key);
    const Bucket = this.config.bucketForKey(key);
    const head = await client.send(new HeadObjectCommand({ Bucket, Key: key }));
    if ((head.ContentLength ?? -1) !== expectedSize) {
      throw new Error(
        `the stored file is ${head.ContentLength ?? 'of no'} bytes, not the ${expectedSize} that were converted`,
      );
    }
    const put = await client.send(
      new PutObjectCommand({ Bucket, Key: key, Body: body, ContentType: contentType }),
    );
    return { previousVersionId: head.VersionId ?? null, etag: normaliseEtag(put.ETag) };
  }

  /**
   * Makes an older version of an object the current one again, by copying it
   * over itself: for a swap whose row could not be updated, so the bytes go
   * back to what the row describes.
   */
  async restoreVersion(key: string, versionId: string): Promise<void> {
    const client = this.requireClient();
    this.assertSafeKey(key);
    const Bucket = this.config.bucketForKey(key);
    await client.send(
      new CopyObjectCommand({
        Bucket,
        Key: key,
        CopySource: `${Bucket}/${encodeURIComponent(key)}?versionId=${encodeURIComponent(versionId)}`,
      }),
    );
  }

  /**
   * An upload the caller minted and has not confirmed, as the bucket holds
   * it: for a step that does something other than file it as a new photo
   * (saving over an album photo, photo-replace.service.ts). Refused outside
   * the caller's own prefix, as a confirm is; null when nothing is there.
   */
  async headUpload(
    userId: string,
    key: string,
  ): Promise<{ size: number; contentType: string | null; versionId: string | null } | null> {
    const client = this.requireClient();
    this.assertOwned(userId, key);
    try {
      const head = await client.send(
        new HeadObjectCommand({ Bucket: this.config.bucketForKey(key), Key: key }),
      );
      return {
        size: head.ContentLength ?? 0,
        contentType: head.ContentType ?? null,
        versionId: head.VersionId ?? null,
      };
    } catch (err) {
      if (httpStatusOf(err) === 404) return null;
      throw err;
    }
  }

  /**
   * Deletes one stored version of an object for good: the HEIC a JPEG
   * replaced, once its week is up. A version already gone counts as deleted.
   */
  async deleteVersion(key: string, versionId: string): Promise<boolean> {
    const client = this.requireClient();
    this.assertSafeKey(key);
    try {
      await client.send(
        new DeleteObjectCommand({
          Bucket: this.config.bucketForKey(key),
          Key: key,
          VersionId: versionId,
        }),
      );
      return true;
    } catch (err) {
      if (httpStatusOf(err) === 404) return true;
      throw err;
    }
  }

  /**
   * putDerived for something too big to hold in memory: a film, streamed from
   * the file ffmpeg wrote. The length is sent up front, which a stream body
   * needs for the upload to be signed at all.
   *
   * Sent again from its start when storage could not be reached, or was lost
   * part way. The SDK does not do that for a stream, which it cannot read
   * twice, and without it one lost connection threw away the whole encode.
   */
  async putDerivedFile(key: string, file: string, contentType: string): Promise<void> {
    const client = this.requireClient();
    this.assertSafeKey(key);
    const { size } = await stat(file);
    for (let tries = 1; ; tries++) {
      const body = createReadStream(file);
      const upload = new AbortController();
      try {
        await client.send(
          new PutObjectCommand({
            Bucket: this.config.bucketForKey(key),
            Key: key,
            Body: body,
            ContentLength: size,
            ContentType: contentType,
            CacheControl: IMMUTABLE_CACHE_CONTROL,
          }),
          { abortSignal: upload.signal },
        );
        return;
      } catch (err) {
        // Storage can answer "no" before it has read the film, and the rest
        // of it would then hold the connection with nobody to read it.
        upload.abort();
        if (tries === FILE_UPLOAD_TRIES || !isStorageUnreachable(err)) throw err;
        this.logger.warn(`Sending ${key} again: ${String(err).slice(0, 160)}`);
      } finally {
        body.destroy();
      }
    }
  }

  /**
   * Deletes server-made objects by key, and returns the keys confirmed gone.
   * Never throws: for tidying up after something that has already happened.
   */
  async deleteKeys(keys: readonly string[], context: string): Promise<Set<string>> {
    const safe = keys.filter((key) => this.isSafeKey(key));
    if (safe.length === 0 || !this.client) return new Set();
    return this.deleteFromBuckets(safe, context);
  }

  /**
   * The permanent address of a public-bucket object, or null when no CDN is
   * configured to serve one.
   */
  publicUrl(key: string | null | undefined): string | null {
    return key ? this.config.publicUrl(key) : null;
  }

  /**
   * Deletes every object under a prefix, in the bucket that prefix lives in.
   *
   * For server-made objects with no user_files row to find them by — a
   * showcase's web copies. Returns how many went and how many did not.
   */
  async deletePrefix(prefix: string): Promise<{ deleted: number; failed: number }> {
    const client = this.requireClient();
    this.assertSafeKey(prefix);
    if (!prefix.endsWith('/')) throw new BadRequestException('Invalid prefix');
    const Bucket = this.config.bucketForKey(prefix);
    const keys: string[] = [];
    let token: string | undefined;
    do {
      const page = await client.send(
        new ListObjectsV2Command({ Bucket, Prefix: prefix, ContinuationToken: token }),
      );
      for (const item of page.Contents ?? []) if (item.Key) keys.push(item.Key);
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
    if (keys.length === 0) return { deleted: 0, failed: 0 };
    const gone = await this.deleteFromBuckets(keys, 'deletePrefix');
    return { deleted: gone.size, failed: keys.length - gone.size };
  }

  /** The object key a stored public URL points at, or null if it is not ours. */
  keyFromPublicUrl(url: string | null | undefined): string | null {
    return this.config.keyFromPublicUrl(url);
  }

  /**
   * The object this user's profile cover is, or null when there is none.
   *
   * Worked back from `users.cover_url`, the whole CDN URL setCover stored, in
   * the same way the cover code does it (ProfilesService.discardCover).
   */
  async coverKeyOf(userId: string): Promise<string | null> {
    return this.ownCoverKey(userId, await this.quota.coverUrl(userId));
  }

  /**
   * The key behind a stored cover URL, when it is one of this user's covers.
   *
   * Nothing outside their own covers prefix is: setCover only ever stores a
   * key it minted there, so anything else is a URL from another host or from
   * before that rule, and is never theirs to delete.
   */
  private ownCoverKey(userId: string, url: string | null): string | null {
    const key = this.config.keyFromPublicUrl(url);
    return key && this.isSafeKey(key) && key.startsWith(`users/${userId}/covers/`)
      ? key
      : null;
  }

  /**
   * Whether the buckets are actually reachable right now.
   *
   * ListObjectsV2 with MaxKeys:1, not HeadBucket. HeadBucket is refused to a
   * bucket-restricted application key even when every object operation on that
   * bucket works, so it reported the storage as broken while uploads were
   * running perfectly — the probe has to be an operation the real credentials
   * are actually granted.
   */
  async healthCheck(): Promise<{ ok: boolean; detail: string }> {
    if (!this.client) return { ok: false, detail: 'not configured' };
    const started = Date.now();
    try {
      for (const bucket of this.config.buckets()) {
        await this.client.send(
          new ListObjectsV2Command({ Bucket: bucket, MaxKeys: 1 }),
        );
      }
      return { ok: true, detail: `reachable in ${Date.now() - started}ms` };
    } catch (err) {
      return {
        ok: false,
        detail: err instanceof Error ? err.message.slice(0, 160) : String(err),
      };
    }
  }

  /** Origins media is served from, for a Content-Security-Policy. */
  mediaOrigins(): string[] {
    return this.config.mediaOrigins();
  }

  /** `mediaUrl` for a batch, preserving order. */
  async mediaUrls(
    keys: (string | null | undefined)[],
    ttlSeconds: number = DOWNLOAD_URL_TTL_SECONDS,
    /** Per-key save-as names, positional. Omit for plain display URLs. */
    downloadAs?: (string | undefined)[],
    /** Per-key revisions, positional; see mediaUrl. */
    revisions?: (number | undefined)[],
  ): Promise<(string | null)[]> {
    // Signing is an HMAC, not a network call, so a few hundred at once is
    // cheap — this is concurrency for tidiness, not for throughput.
    return Promise.all(
      keys.map((k, i) => this.mediaUrl(k, ttlSeconds, downloadAs?.[i], revisions?.[i] ?? 0)),
    );
  }

  /** Time-limited read URL, for buckets that are not publicly served. */
  async createDownloadUrl(userId: string, key: string): Promise<string> {
    const client = this.requireClient();
    // 'download' rather than 'view': this hands over the original file, which
    // is exactly the line a client-role collaborator should not cross.
    await this.assertCanAccess(userId, key, 'download');
    // Only for a confirmed file. An object nobody confirmed is counted nowhere
    // and was signed for reading by the prefix alone, which made unconfirmed
    // uploads free, unbilled storage. No app reads one back.
    if (!(await this.quota.isRecorded(key))) {
      throw new NotFoundException('That file is not in your library');
    }

    return getSignedUrl(
      client,
      new GetObjectCommand({ Bucket: this.config.bucketForKey(key), Key: key }),
      { expiresIn: DOWNLOAD_URL_TTL_SECONDS },
    );
  }

  async deleteObject(userId: string, key: string): Promise<void> {
    this.requireClient();
    // Destroying someone else's media is the highest bar there is.
    await this.assertCanAccess(userId, key, 'manage');

    const targets = await this.quota.objectAndDerivedKeys([key]);
    const deleted = await this.deleteFromBuckets(
      targets.length > 0 ? targets : [key],
      'delete',
    );
    if (!deleted.has(key)) {
      throw new ServiceUnavailableException('Could not delete media');
    }
    // Free the space against the quota. Done after the delete succeeds so a
    // failed delete does not silently hand back allowance.
    await this.quota.forgetFile(userId, key);
    await this.quota.releaseUpload(key);
    // Renditions are not bucket objects, so the sweep above does not reach
    // them. Last, and never fatal: a rendition left behind is wasted disk on
    // one machine, and failing someone's delete over it would be a much worse
    // trade than leaving it for the sweep.
    await this.mediaLink.removeFor([key]);
  }

  /**
   * Deletes a selection in one request.
   *
   * Authorised exactly as a single delete is — 'manage' on each file's album,
   * or the row being the caller's own — and all-or-nothing on that check: a
   * selection holding one file the caller may not delete is refused whole
   * rather than half done. Past the check it is best effort per object, and
   * only what the bucket confirms gone is forgotten, so a partial failure
   * leaves the rest counted rather than handing back allowance for files that
   * still exist.
   *
   * Never by key prefix: a collaborator's upload into your album carries
   * THEIR prefix, so an owner culling their own album would be refused on the
   * second shooter's frames. The retention sweep comes through here for the
   * same reason, acting as each album's owner.
   */
  async deleteMany(
    userId: string,
    keys: readonly string[],
  ): Promise<{ deleted: number; failed: number }> {
    if (keys.length === 0) return { deleted: 0, failed: 0 };
    this.requireClient();
    for (const key of keys) this.assertSafeKey(key);

    const rows = await this.quota.fileOwnership(keys);
    const albumAccess = new Map<string, ResolvedAccess>();
    for (const row of rows) {
      if (row.user_id === userId) continue;
      if (!row.album_id) {
        throw new ForbiddenException('You cannot delete some of these files');
      }
      if (!albumAccess.has(row.album_id)) {
        albumAccess.set(row.album_id, await this.quota.accessForAlbum(userId, row.album_id));
      }
      if (!accessAllows(albumAccess.get(row.album_id) ?? null, 'manage')) {
        throw new ForbiddenException('You cannot delete some of these files');
      }
    }

    const known = rows.map((row) => row.key);
    let deletedCount = 0;
    for (let i = 0; i < known.length; i += DELETE_CHUNK_FILES) {
      const chunk = known.slice(i, i + DELETE_CHUNK_FILES);
      deletedCount += await this.deleteFiles(chunk, `deleteMany for ${userId}`);
    }
    return { deleted: deletedCount, failed: keys.length - deletedCount };
  }

  /**
   * Deletes every file in these albums for good, as emptying Recently deleted
   * does (WorkspaceTrashService), and says how many went and how many the
   * bucket held on to.
   *
   * No access check: nobody is asking but the sweep, 30 days after the owner
   * did. Only what the bucket confirms gone is forgotten, as in deleteMany,
   * so a file it held on to keeps its row and its album, for the next run.
   * Paged by key rather than by offset, since every page deletes the rows
   * the next one would have counted past.
   */
  async purgeAlbumFiles(albumIds: readonly string[]): Promise<{ deleted: number; failed: number }> {
    if (albumIds.length === 0 || !this.client) return { deleted: 0, failed: 0 };
    let deleted = 0;
    let failed = 0;
    let after = '';
    for (;;) {
      const chunk = await this.quota.albumFileKeys(albumIds, after, DELETE_CHUNK_FILES);
      if (chunk.length === 0) break;
      after = chunk[chunk.length - 1];
      const went = await this.deleteFiles(chunk, `purge of ${albumIds.length} album(s)`);
      deleted += went;
      failed += chunk.length - went;
    }
    if (failed > 0) {
      this.logger.warn(`purge: the bucket held on to ${failed} file(s); they wait for the next run`);
    }
    return { deleted, failed };
  }

  /**
   * One chunk of a delete whose access was settled already: the originals
   * and what is stored beside them, then the rows of what went, then their
   * renditions. Returns how many originals went.
   */
  private async deleteFiles(chunk: readonly string[], context: string): Promise<number> {
    const targets = await this.quota.objectAndDerivedKeys(chunk);
    const gone = await this.deleteFromBuckets(targets, context);

    const deleted = chunk.filter((key) => gone.has(key));
    await this.quota.forgetKeys(deleted);
    // Renditions are not bucket objects; see deleteObject. Only for what
    // went: a file still in the bucket keeps its display copies.
    await this.mediaLink.removeFor(deleted);
    return deleted.length;
  }

  /**
   * A short-lived ticket for downloading a selection as one zip.
   *
   * The app authenticates with a bearer header that a browser does not send
   * on a navigation, and a navigation is the only way to put a multi-gigabyte
   * zip in the browser's download manager instead of in JavaScript memory. So
   * the ticket is asked for over the authenticated channel and carried by the
   * navigation. See migration 065.
   */
  async issueZipTicket(
    userId: string,
    albumId: string,
    keys: readonly string[],
  ): Promise<{ path: string; expiresAt: Date; files: number }> {
    const access = await this.quota.accessForAlbum(userId, albumId);
    // 'download', the same line a single original is held to.
    if (!accessAllows(access, 'download')) {
      throw new ForbiddenException('You cannot download from this album');
    }
    const files = await this.quota.albumFilesByKey(albumId, keys);
    if (files.length === 0) throw new BadRequestException('Nothing to download');

    const token = randomBytes(24).toString('base64url');
    const expiresAt = await this.quota.createZipTicket({
      token,
      userId,
      albumId,
      keys: files.map((file) => file.key),
      ttlSeconds: ZIP_TICKET_TTL_SECONDS,
    });
    return { path: `/storage/zip/${token}`, expiresAt, files: files.length };
  }

  /**
   * More of a selection, onto a ticket already issued to this account.
   *
   * Only the account the ticket was issued to may add to it, only files in
   * its album count, and only while the account may still download there.
   * Refused alike for a ticket that is someone else's or has expired, so a
   * guessed token learns nothing.
   */
  async extendZipTicket(
    userId: string,
    token: string,
    keys: readonly string[],
  ): Promise<{ files: number }> {
    const ticket = await this.quota.zipTicket(token);
    if (!ticket || ticket.user_id !== userId) {
      throw new NotFoundException('This download has expired');
    }
    const access = await this.quota.accessForAlbum(userId, ticket.album_id);
    if (!accessAllows(access, 'download')) {
      throw new ForbiddenException('You cannot download from this album');
    }
    const found = await this.quota.albumFilesByKey(ticket.album_id, keys);
    const total = await this.quota.addZipTicketKeys(
      token,
      [...new Set(found.map((file) => file.key))],
      ZIP_TICKET_MAX_FILES,
    );
    if (total === null) {
      throw new BadRequestException(
        `A download can hold up to ${ZIP_TICKET_MAX_FILES} files. Choose fewer and try again.`,
      );
    }
    return { files: total };
  }

  /**
   * What a ticket downloads, re-authorised at the moment it is used.
   *
   * Access is checked again rather than trusted from issue time: ten minutes
   * is long enough for a collaborator to be removed, and a ticket must not
   * outlive the permission it was issued on.
   */
  async redeemZipTicket(
    token: string,
  ): Promise<{ userId: string; zipName: string; files: { key: string; name: string }[] }> {
    const ticket = await this.quota.zipTicket(token);
    if (!ticket) throw new NotFoundException('This download has expired');
    const access = await this.quota.accessForAlbum(ticket.user_id, ticket.album_id);
    if (!accessAllows(access, 'download')) {
      throw new NotFoundException('This download has expired');
    }
    const rows = await this.quota.albumFilesByKey(ticket.album_id, ticket.keys);
    const names = uniqueNames(rows.map((row) => storedDisplayName(row.original_name, row.key)));
    const count = `${rows.length} file${rows.length === 1 ? '' : 's'}`;
    return {
      userId: ticket.user_id,
      zipName: `${safeFileStem(ticket.album_name)} - ${count}.zip`,
      files: rows.map((row, i) => ({ key: row.key, name: names[i] })),
    };
  }

  /**
   * Deletes every object this user has stored, across all albums.
   *
   * "Stored" as the quota counts it: every file billed to this user, which
   * includes what collaborators uploaded into their albums. Those keep the
   * collaborator's key prefix, so here the rows are the authority and the
   * prefix is deliberately not checked — see `assertOwned`.
   *
   * Irreversible, and deliberately not exposed as a DELETE on a collection
   * route — it is a named action so it cannot be reached by accident.
   *
   * Objects are deleted in batches with DeleteObjects (1000 keys per call is
   * the S3 API maximum). Only keys the bucket confirms deleted are forgotten,
   * so a partial failure leaves the rest still counted against the quota
   * rather than silently handing back allowance for objects that still exist.
   *
   * The profile cover goes too, found by the URL the profile holds rather
   * than by a row. The two can part: an API image from before covers sends a
   * cover's delete to the private bucket, where it reports success, and the
   * row is forgotten while the public object stays. Nothing but
   * `users.cover_url` still names that object, and account deletion is about
   * to remove the column. The profile stops pointing at the cover once its
   * object is gone, and only then. Account deletion comes through here too,
   * and a cover the bucket refused is a failure there like any other object.
   */
  async wipeAll(
    userId: string,
  ): Promise<{ deleted: number; failed: number; freedBytes: number }> {
    this.requireClient();

    const files = await this.quota.allFiles(userId);
    const coverUrl = await this.quota.coverUrl(userId);
    const coverKey = this.ownCoverKey(userId, coverUrl);
    if (files.length === 0 && !coverKey) {
      // A URL that names none of their covers names nothing a wipe could
      // delete, and the profile does not keep it either.
      if (coverUrl) await this.quota.forgetCover(userId, coverUrl);
      return { deleted: 0, failed: 0, freedBytes: 0 };
    }

    const before = await this.quota.storageUsed(userId);
    // For the renditions at the end. Asked now so that if it fails, it fails
    // before anything has been deleted.
    const keepTree = await this.quota.hasUploadsBilledToOthers(userId);

    // No prefix check. Every key came from a row billed to this user, and a
    // collaborator's upload into their album is one of those rows while
    // carrying the collaborator's prefix. The prefix check that used to run
    // here refused it — and it ran between batches, outside the error
    // handling, so it threw after earlier batches were already gone from the
    // bucket and before a single row had been forgotten.
    //
    // Malformed keys are still refused, as defence in depth, but counted and
    // skipped rather than thrown: one bad row must not end the wipe halfway.
    const objects = [
      ...new Set(
        [...files.flatMap((file) => [file.key, file.thumb_key, file.poster_key]), coverKey]
          .filter((key): key is string => !!key),
      ),
    ];
    const keys = objects.filter((key) => this.isSafeKey(key));
    let failed = objects.length - keys.length;
    if (failed > 0) {
      this.logger.warn(`wipeAll: skipped ${failed} malformed key(s) for ${userId}`);
    }
    // Split by bucket inside: avatars and covers live in the public one and
    // everything else in the private one. Never throws, so one bad batch does
    // not strand the rest of the user's storage.
    const gone = await this.deleteFromBuckets(keys, `wipeAll for ${userId}`);
    const deletedKeys = keys.filter((key) => gone.has(key));
    failed += keys.length - deletedKeys.length;

    await this.quota.forgetFiles(userId, deletedKeys);
    const after = await this.quota.storageUsed(userId);

    // Off the profile once the bucket confirms the object gone. One it refused
    // stays named, and the next wipe tries it again.
    if (coverUrl && (!coverKey || deletedKeys.includes(coverKey))) {
      await this.quota.forgetCover(userId, coverUrl);
    }

    // Renditions are not bucket objects, so nothing above touched them. Each
    // sits beside its original, under the prefix of whoever UPLOADED it, and
    // that is not always this user — in either direction. Every original the
    // wipe covered loses its renditions, not only those the bucket confirmed
    // gone, which is what taking the tree has always meant. The cover is one
    // of those originals whether or not a row still tracks it.
    const originals = [
      ...new Set(
        [...files.map((file) => file.key), coverKey]
          .filter((key): key is string => !!key && this.isSafeKey(key)),
      ),
    ];
    if (keepTree) {
      // Some of this user's own uploads went into somebody else's album. They
      // are billed to that album's owner, so they outlive this wipe, and their
      // renditions share this user's tree: removing the tree would break
      // playback in an album this user does not own. File by file instead.
      await this.mediaLink.removeFor(originals);
    } else {
      // Nothing under this user's prefix outlives the wipe, so take the
      // rendition subtree rather than deriving names per key: one call instead
      // of several thousand, and it also collects renditions whose row was
      // never written. It cannot reach a collaborator's upload into this
      // user's albums, whose renditions sit under the collaborator's prefix.
      await this.mediaLink.removeTree(`users/${userId}`);
      await this.mediaLink.removeFor(
        originals.filter((key) => !key.startsWith(`users/${userId}/`)),
      );
    }

    return { deleted: deletedKeys.length, failed, freedBytes: before - after };
  }

  /** Points already-stored objects at one of the caller's albums. */
  async attachToAlbum(
    userId: string,
    keys: string[],
    albumId: string,
  ): Promise<{ attached: number }> {
    for (const key of keys) this.assertOwned(userId, key);
    const attached = await this.quota.attachToAlbum(userId, keys, albumId);
    return { attached };
  }

  /** Storage split by album and by media type. */
  breakdown(userId: string) {
    return this.quota.breakdown(userId);
  }

  /** Files not yet filed into an album. */
  async listUnassigned(userId: string, limit?: number) {
    const rows = await this.quota.listUnassigned(userId, limit);
    const urls = await this.mediaUrls(rows.map((r) => r.key));
    return rows.map((row, i) => ({
      key: row.key,
      sizeBytes: Number(row.size_bytes),
      contentType: row.content_type,
      albumId: row.album_id,
      createdAt: row.created_at,
      url: urls[i],
    }));
  }

  /**
   * Confirms an upload actually landed, and returns its real size.
   *
   * Worth calling before writing a cover_url into the database: a presigned URL
   * only proves the client *could* upload, not that it did. Otherwise a failed
   * or abandoned upload leaves a row pointing at a 404.
   */
  /**
   * Objects this user has stored, optionally scoped to one album, each with a
   * URL the app can render.
   */
  async listFiles(
    userId: string,
    filter: {
      albumId?: string;
      limit?: number;
      cursor?: string;
      kind?: StoredMediaKind;
      order?: FileOrder;
      section?: string;
      picked?: boolean;
    } = {},
  ) {
    // `QuotaService.listFiles` returns an album's contents without checking
    // who is asking, because within an album the uploader is not the question.
    // That makes this the place the question has to be asked — album ids are
    // guessable, so an unauthorised caller must be stopped here or not at all.
    let access: Awaited<ReturnType<QuotaService['accessForAlbum']>> = 'owner';
    if (filter.albumId) {
      access = await this.quota.accessForAlbum(userId, filter.albumId);
      if (!accessAllows(access, 'view')) {
        throw new ForbiddenException('You do not have access to that album');
      }
    }

    const page = await this.quota.listFiles(userId, filter);
    const mayDownload = accessAllows(access, 'download');
    const mayManage = accessAllows(access, 'manage');
    const names = page.rows.map((row) => storedDisplayName(row.original_name, row.key));
    // What is shown gets display-length links, which hold one URL for six
    // hours so the browser and the phone can keep the picture; the download
    // link keeps its one hour, since that is the one that hands over the file.
    const revisions = page.rows.map((row) => row.revision ?? 0);
    const [urls, thumbnailUrls, posterUrls, downloadUrls] = await Promise.all([
      this.mediaUrls(page.rows.map((row) => row.key), DISPLAY_URL_TTL_SECONDS, undefined, revisions),
      this.mediaUrls(page.rows.map((row) => row.thumb_key), DISPLAY_URL_TTL_SECONDS, undefined, revisions),
      this.mediaUrls(page.rows.map((row) => row.poster_key), DISPLAY_URL_TTL_SECONDS),
      mayDownload
        ? this.mediaUrls(
            page.rows.map((row) => row.key),
            DOWNLOAD_URL_TTL_SECONDS,
            names,
            revisions,
          )
        : Promise.resolve(page.rows.map(() => null)),
    ]);
    const displaySources = page.rows.map((row) =>
      this.mediaLink.displaySources(row.key, row.display_widths, undefined, row.revision ?? 0),
    );
    const proxyUrls = page.rows.map((row) => this.mediaLink.url(row.proxy_key));
    return {
      data: page.rows.map((row, i) => ({
        key: row.key,
        sizeBytes: Number(row.size_bytes),
        contentType: row.content_type,
        albumId: row.album_id,
        createdAt: row.created_at,
        // The camera's wall clock with no zone, or null when unknown. Group
        // by its date as written; fall back to `createdAt` in local time.
        takenAt: row.taken_at,
        sectionId: row.section_id,
        picked: row.picked,
        originalName: names[i],
        url: mayDownload ? urls[i] : viewingCopy(urls[i], displaySources[i], proxyUrls[i]),
        thumbnailUrl: thumbnailUrls[i],
        posterUrl: posterUrls[i],
        // The web-playable copy on the media host, or null when there is not
        // one yet — a film still encoding, an audio file, or a deployment
        // with no media host configured. Players treat null as "use `url`",
        // which is what they did before this existed.
        proxyUrl: proxyUrls[i],
        // Intermediate copies for viewing, narrowest first. Empty for videos,
        // for images small enough not to need one, and for a deployment with
        // no media host — in every case the client falls back to `url`.
        displaySources: displaySources[i],
        // The adaptive ladder, built when the album was shared. Null until
        // then — and for a film too small to be worth rungs — so players fall
        // through to `proxyUrl` and then to `url`.
        hlsUrl: this.mediaLink.hlsUrl(row.hls_prefix),
        // Inline, so the grid paints before it fetches anything.
        blurDataUrl: row.blur_data_url,
        downloadUrl: downloadUrls[i],
        width: row.width_px,
        height: row.height_px,
        durationMs: row.duration_ms ? Number(row.duration_ms) : null,
        mediaTitle: row.media_title,
        mediaArtist: row.media_artist,
        processingStatus: row.processing_status,
        capabilities: {
          download: mayDownload,
          delete: mayManage,
          manage: mayManage,
        },
      })),
      total: page.total,
      nextCursor: page.nextCursor,
      counts: page.counts,
    };
  }

  /**
   * Which of a batch about to be uploaded the album already holds
   * (upload-dedup.ts). One query for the batch, however large.
   *
   * Asked of the album, so it needs what uploading into it needs: 'upload'
   * access. Album ids are guessable, and without the check this would tell a
   * stranger what an album holds, file name by file name.
   */
  async checkUploads(
    userId: string,
    albumId: string,
    files: readonly { name: string; size: number; lastModified?: number }[],
  ): Promise<{ matches: UploadMatch[] }> {
    const access = await this.quota.accessForAlbum(userId, albumId);
    if (!accessAllows(access, 'upload')) {
      throw new ForbiddenException('You cannot add media to that album');
    }

    // Compared as confirm stored them, or a name with a stray space or a
    // folder in it would never match its own earlier upload.
    const wanted = files
      .map((file, index) => ({ index, name: cleanOriginalName(file.name), size: file.size }))
      .filter((file): file is { index: number; name: string; size: number } => !!file.name);
    if (wanted.length === 0) return { matches: [] };

    const rows = await this.quota.findUploadMatches(albumId, wanted);
    return {
      matches: classifyUploadMatches(
        files.map((file) => ({ lastModified: sourceModifiedAt(file.lastModified)?.getTime() ?? null })),
        rows.map((row) => ({
          index: Number(row.idx),
          sourceModifiedMs: row.source_modified_ms === null ? null : Number(row.source_modified_ms),
        })),
      ),
    };
  }

  async statObject(
    userId: string,
    key: string,
    albumId?: string,
    originalName?: string,
    /** The file's modified time as the device reported it, epoch ms. */
    lastModified?: number,
  ): Promise<{ exists: boolean; size: number; contentType?: string }> {
    this.requireClient();
    const client = this.metaClient ?? this.requireClient();
    // The key was minted for this caller, so the prefix is the right check for
    // the object itself. Whether they may put it in `albumId` is a separate
    // question, answered next.
    this.assertOwned(userId, key);

    // Filing an upload into somebody else's album needs 'upload' on it, and
    // the resulting row belongs to that album's owner — otherwise the
    // collaborator pays for storage in a library they do not control, and the
    // owner cannot see what landed in their own album.
    let attributeTo = userId;
    if (albumId) {
      const access = await this.quota.accessForAlbum(userId, albumId);
      if (!accessAllows(access, 'upload')) {
        throw new ForbiddenException('You cannot add media to that album');
      }
      if (access !== 'owner') {
        attributeTo = (await this.quota.albumOwner(albumId)) ?? userId;
      }
    }

    try {
      const head = await client.send(
        new HeadObjectCommand({ Bucket: this.config.bucketForKey(key), Key: key }),
      );
      const size = head.ContentLength ?? 0;

      // Held to the storage it is billed to, by its real size. The ticket was
      // checked against whoever the album it named belonged to, but a confirm
      // can name another album, or none, and then the bill lands on someone
      // nobody checked. Not for a file already counted: confirming twice is
      // not a second file.
      if (!(await this.quota.isRecorded(key))) {
        await this.holdConfirmed(userId, attributeTo, key, size);
      }

      // Record against the storage quota using the size B2 actually reports,
      // not a number the client supplied. Idempotent on the key.
      const arrived = await this.quota.recordFile(attributeTo, {
        key,
        sizeBytes: size,
        contentType: head.ContentType,
        scope: key.split('/')[2],
        albumId,
        originalName: cleanOriginalName(originalName),
        // What a later re-upload of this file is recognised by. The ETag
        // comes with the HEAD already made, so it costs nothing.
        etag: normaliseEtag(head.ETag),
        sourceModifiedAt: sourceModifiedAt(lastModified),
      });

      // Into the workspace's feed as the person who uploaded it, whoever it
      // is billed to. Once per file: a second confirmation is not a second
      // upload.
      if (albumId && arrived) {
        await this.feed.recordInAlbum(albumId, userId, 'upload');
      }
      // Counted by its row now. Never fatal: a reservation left behind stops
      // counting on its own, and the sweep keeps an object that has a row.
      await this.quota.releaseUpload(key).catch((err: unknown) => {
        this.logger.warn(`Could not release the reservation for ${key}: ${String(err)}`);
      });

      return { exists: true, size, contentType: head.ContentType };
    } catch (err) {
      // A refusal of ours, not storage failing.
      if (err instanceof HttpException) throw err;
      const status = (err as { $metadata?: { httpStatusCode?: number } })
        .$metadata?.httpStatusCode;
      if (status === 404) return { exists: false, size: 0 };
      this.logger.error(`HEAD failed for ${key}: ${String(err)}`);
      throw new ServiceUnavailableException('Could not reach storage');
    }
  }
}

/** The HTTP status of a failed S3 call, when it got as far as one. */
function httpStatusOf(err: unknown): number | undefined {
  return (err as { $metadata?: { httpStatusCode?: number } } | null)?.$metadata?.httpStatusCode;
}

function storedDisplayName(originalName: string | null, key: string): string {
  return cleanOriginalName(originalName) ?? key.split('/').pop() ?? key;
}

function cleanOriginalName(value: string | null | undefined): string | null {
  if (!value) return null;
  const leaf = value.split(/[\\/]/).pop() ?? value;
  const cleaned = leaf
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 255);
  return cleaned || null;
}
