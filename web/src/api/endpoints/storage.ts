import { api } from '../client';
import { RAW_TYPES, isRawType, rawTypeForName } from '@/lib/photo-edit/raw';
import { API_BASE_URL } from '../config';
import { withConfirmRetry, withUploadRetry } from '../confirm-retry';
import { ApiError } from '../errors';
import { type MultipartDeps, UploadCancelled, uploadInParts } from '../multipart-upload';
import { refusesField, UPLOAD_CHECK_TIMEOUT_MS, type UploadCheckFile } from '../upload-dedup';

/** How long a confirm may take; see storageApi.confirm. */
const CONFIRM_TIMEOUT_MS = 120_000;

/**
 * Whether the API takes a file's modified time on confirm. Assumed until it
 * says otherwise, as useChat does for `clientId`: an API from before the
 * field refuses any confirm carrying it.
 */
let serverTakesLastModified = true;

/**
 * How long a delete may take to answer. Deleting goes object by object on the
 * server when the store refuses bulk deletes, and the default wait gave up
 * while the server was still working, so the files stayed on screen behind a
 * "timed out". Under the 100 s Cloudflare allows a request.
 */
const DELETE_TIMEOUT_MS = 90_000;

/**
 * Where an upload goes. 'avatars' and 'covers' land in the public bucket and
 * are re-encoded on confirm. Only the phone uploads a cover — it crops it to
 * shape first — so 'covers' is here for parity with the mobile client.
 */
export type UploadScope = 'albums' | 'avatars' | 'covers' | 'workspaces' | 'misc' | 'shoots';

export interface UploadTicket {
  key: string;
  uploadUrl: string;
  publicUrl: string | null;
  requiredHeaders: Record<string, string>;
  expiresAt: string;
}

export interface StoredFile {
  key: string;
  sizeBytes: number;
  contentType: string | null;
  albumId: string | null;
  createdAt: string;
  /** CDN URL, or null when the bucket is private. */
  url: string | null;
  thumbnailUrl: string | null;
  posterUrl: string | null;
  /**
   * A web-playable H.264 copy on the media host, or null when there is none.
   *
   * Prefer it over `url` for playback. The original may be HEVC, 10-bit or
   * ProRes — none of which a browser decodes — and is served from a bucket
   * on the other side of the Pacific. Null means no proxy yet, so fall back
   * to `url`, which is what every player did before this field existed.
   */
  proxyUrl: string | null;
  /**
   * Intermediate copies of a photograph for viewing, narrowest first.
   *
   * Use these for anything larger than a grid tile. `url` is the original —
   * a 6 MB camera JPEG, or a 40 MB TIFF, fetched from a bucket on the other
   * side of the Pacific. Empty means there are none, so fall back to `url`.
   */
  displaySources: { width: number; url: string }[];
  /**
   * An HLS master playlist, or null when there is no ladder.
   *
   * Prefer it over `proxyUrl` for film: it adapts to the connection instead
   * of committing to one bitrate. Built when an album is shared, so null is
   * the normal state for unshared work — fall through to `proxyUrl`, then
   * `url`.
   *
   * Safari and iOS play it natively. Everywhere else needs hls.js.
   */
  hlsUrl: string | null;
  /**
   * A ~300 byte inline preview, safe to paint immediately.
   *
   * Arrives in the listing rather than being fetched, so a grid can render
   * every tile before requesting a single thumbnail. Null means there is
   * none — show the flat box, which is what shipped before this existed.
   */
  blurDataUrl: string | null;
  downloadUrl: string | null;
  originalName: string;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  mediaTitle: string | null;
  mediaArtist: string | null;
  processingStatus: 'pending' | 'ready' | 'failed' | 'not_required';
  /**
   * When it was taken, as the camera's wall clock — `2026-03-14T16:42:05`,
   * no zone. Group by its date exactly as written; do not parse it into a
   * Date and back, which moves late-night frames to the next day for anyone
   * outside the zone it was shot in. Null means unknown: use `createdAt`.
   */
  takenAt: string | null;
  /** The album section it is filed under, or null for unsorted. */
  sectionId: string | null;
  /** The client picked it from the delivery link. */
  picked: boolean;
  capabilities: { download: boolean; delete: boolean; manage: boolean };
}

/** Which end of an album a listing starts from, by capture time. */
export type FileOrder = 'newest' | 'oldest';

export type StoredMediaKind = 'image' | 'video' | 'audio' | 'other';

export interface StoredFilesPage {
  data: StoredFile[];
  total: number;
  nextCursor: string | null;
  counts: Record<StoredMediaKind, number>;
}

function mediaKind(contentType: string | null): StoredMediaKind {
  if (contentType?.startsWith('image/')) return 'image';
  if (contentType?.startsWith('video/')) return 'video';
  if (contentType?.startsWith('audio/')) return 'audio';
  return 'other';
}

/**
 * Narrows the display-copy list, dropping anything malformed.
 *
 * An older API returns nothing here and a newer one could add a field, so
 * this validates every entry rather than trusting the shape — a bad `width`
 * would otherwise reach `srcset` and take the whole attribute down with it,
 * costing the viewer the photograph rather than one size of it.
 */
function displaySourcesFromUnknown(value: unknown): StoredFile['displaySources'] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((entry): entry is { width: number; url: string } =>
      !!entry &&
      typeof entry === 'object' &&
      typeof (entry as { url?: unknown }).url === 'string' &&
      typeof (entry as { width?: unknown }).width === 'number' &&
      Number.isFinite((entry as { width: number }).width) &&
      (entry as { width: number }).width > 0)
    .map((entry) => ({ width: entry.width, url: entry.url }))
    .sort((a, b) => a.width - b.width);
}

/**
 * Narrows the inline preview, refusing anything that is not an image.
 *
 * This string goes straight into an `src` or a CSS `url()`, so the media type
 * is the whole security question — `data:text/html` in an `src` is a script
 * execution. The API only ever produces `image/webp`, and this is the check
 * that keeps that true at the boundary rather than by assumption.
 */
function blurDataUrlFromUnknown(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  if (!/^data:image\/(webp|png|jpeg|avif);base64,[A-Za-z0-9+/=]+$/.test(value)) return null;
  // A preview that costs more than the thumbnail it stands in for has stopped
  // being an optimisation, and this one rides in a listing of hundreds.
  return value.length <= 4000 ? value : null;
}

/** The widest copy, or null when there are none. */
export function largestDisplaySource(file: StoredFile): string | null {
  return file.displaySources.at(-1)?.url ?? null;
}

/**
 * The long edge the API makes thumbnails at, in pixels. THUMB_EDGE in
 * api/src/storage/thumbnails.service.ts.
 */
export const THUMBNAIL_EDGE = 640;

/**
 * How long a picture's long edge must be, in pixels, to fill a box of that
 * many pixels cropped the way `cover` crops.
 *
 * Display copies are named by their long edge, and a cropped box is filled by
 * the short one: a square tile 600 px across needs a 4:3 copy whose short
 * edge is 600, which is a long edge of 800. A picture of unknown shape is
 * taken to be square. That only happens without copies to choose from — the
 * API records a photograph's size in the statement that records its copies.
 */
export function longEdgeToCover(
  size: { width?: number | null; height?: number | null },
  boxWidth: number,
  boxHeight: number,
): number {
  const { width, height } = size;
  if (!width || !height) return Math.max(boxWidth, boxHeight);
  return Math.max(width, height) * Math.max(boxWidth / width, boxHeight / height);
}

/**
 * The smallest display copy whose long edge is at least `longEdge` pixels, the
 * widest when none is that long, or null when there are none.
 */
export function displaySourceAtLeast(
  file: Pick<StoredFile, 'displaySources'>,
  longEdge: number,
): string | null {
  const sources = file.displaySources;
  return (sources.find((source) => source.width >= longEdge) ?? sources.at(-1))?.url ?? null;
}

/**
 * A display copy's width in pixels.
 *
 * Copies are named by their long edge, which on a portrait photograph is its
 * height. A `srcset` descriptor is a width, and handing the browser the long
 * edge there made it think every portrait copy a third wider than it is — so
 * it settled for one a size too small.
 */
function displayWidthOf(file: Pick<StoredFile, 'width' | 'height'>, longEdge: number): number {
  if (!file.width || !file.height || file.width >= file.height) return longEdge;
  return Math.round((longEdge * file.width) / file.height);
}

/** A `srcset` value, or null when there is nothing to build one from. */
export function displaySrcSet(file: StoredFile): string | null {
  if (!file.displaySources.length) return null;
  return file.displaySources
    .map((source) => `${source.url} ${displayWidthOf(file, source.width)}w`)
    .join(', ');
}

/**
 * The file itself when a browser can draw it, else the next best picture.
 * A camera RAW never can: without display copies its thumbnail (made from
 * the JPEG inside it) is what there is to show.
 */
export function drawableUrl(file: Pick<StoredFile, 'url' | 'thumbnailUrl' | 'contentType'>): string | null {
  return isRawType(file.contentType) ? file.thumbnailUrl : file.url;
}

/**
 * Types every client draws straight from the file, whatever the platform.
 * HEIC is not one — only Apple's decoders read it — and a TIFF is not drawn
 * by a browser at all.
 */
const DRAWABLE_ORIGINALS = ['image/jpeg', 'image/png', 'image/webp'];

/**
 * The original, when magnifying a photograph would show more of it than its
 * widest display copy can — or null when it would not.
 *
 * Only for a type the client can draw (`alsoDraws` adds any this platform
 * reads beyond the common ones), and only when the original is meaningfully
 * larger than that copy: the copies go up to 3072 px, and to a photograph's
 * own size below that, so for most photographs the copy already is all of it.
 */
export function originalForDetail(
  file: StoredFile,
  { alsoDraws = [] }: { alsoDraws?: readonly string[] } = {},
): string | null {
  if (!file.url || !file.contentType) return null;
  if (!DRAWABLE_ORIGINALS.includes(file.contentType) && !alsoDraws.includes(file.contentType)) {
    return null;
  }
  const widest = file.displaySources.at(-1)?.width ?? 0;
  const longest = Math.max(file.width ?? 0, file.height ?? 0);
  // A tenth larger at least, so a copy a few pixels short of its original
  // does not cost a camera file for a difference nobody could see.
  return longest > widest * 1.1 ? file.url : null;
}

function storedFileFromUnknown(value: unknown): StoredFile | null {
  if (!value || typeof value !== 'object') return null;
  const file = value as Partial<StoredFile> & Record<string, unknown>;
  if (typeof file.key !== 'string') return null;
  const contentType = typeof file.contentType === 'string' ? file.contentType : null;
  const capabilities = file.capabilities && typeof file.capabilities === 'object'
    ? file.capabilities as Partial<StoredFile['capabilities']>
    : {};

  return {
    key: file.key,
    sizeBytes: typeof file.sizeBytes === 'number' ? file.sizeBytes : 0,
    contentType,
    albumId: typeof file.albumId === 'string' ? file.albumId : null,
    createdAt: typeof file.createdAt === 'string' ? file.createdAt : new Date(0).toISOString(),
    url: typeof file.url === 'string' ? file.url : null,
    thumbnailUrl: typeof file.thumbnailUrl === 'string'
      ? file.thumbnailUrl
      : typeof file.thumbUrl === 'string' ? file.thumbUrl : null,
    posterUrl: typeof file.posterUrl === 'string' ? file.posterUrl : null,
    proxyUrl: typeof file.proxyUrl === 'string' ? file.proxyUrl : null,
    displaySources: displaySourcesFromUnknown(file.displaySources),
    hlsUrl: typeof file.hlsUrl === 'string' ? file.hlsUrl : null,
    blurDataUrl: blurDataUrlFromUnknown(file.blurDataUrl),
    downloadUrl: typeof file.downloadUrl === 'string' ? file.downloadUrl : null,
    originalName: typeof file.originalName === 'string' && file.originalName.trim()
      ? file.originalName
      : file.key.split('/').pop() ?? file.key,
    width: typeof file.width === 'number' ? file.width : null,
    height: typeof file.height === 'number' ? file.height : null,
    durationMs: typeof file.durationMs === 'number' ? file.durationMs : null,
    mediaTitle: typeof file.mediaTitle === 'string' ? file.mediaTitle : null,
    mediaArtist: typeof file.mediaArtist === 'string' ? file.mediaArtist : null,
    takenAt: typeof file.takenAt === 'string'
      && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(file.takenAt)
      ? file.takenAt
      : null,
    sectionId: typeof file.sectionId === 'string' ? file.sectionId : null,
    picked: file.picked === true,
    processingStatus: ['pending', 'ready', 'failed', 'not_required'].includes(String(file.processingStatus))
      ? file.processingStatus as StoredFile['processingStatus']
      : contentType && mediaKind(contentType) !== 'other' ? 'ready' : 'not_required',
    capabilities: {
      download: capabilities.download === true,
      delete: capabilities.delete === true,
      manage: capabilities.manage === true,
    },
  };
}

/** Accepts both the legacy raw array and the paginated gallery response. */
export function normalizeStoredFilesResponse(
  response: unknown,
  requestedKind?: StoredMediaKind,
): StoredFilesPage {
  const envelope = !Array.isArray(response) && response && typeof response === 'object'
    ? response as Partial<StoredFilesPage>
    : null;
  const source = Array.isArray(response)
    ? response
    : Array.isArray(envelope?.data) ? envelope.data : [];
  const allFiles = source.map(storedFileFromUnknown).filter((file): file is StoredFile => !!file);
  const data = requestedKind
    ? allFiles.filter((file) => mediaKind(file.contentType) === requestedKind)
    : allFiles;
  const derivedCounts = allFiles.reduce<Record<StoredMediaKind, number>>(
    (counts, file) => ({ ...counts, [mediaKind(file.contentType)]: counts[mediaKind(file.contentType)] + 1 }),
    { image: 0, video: 0, audio: 0, other: 0 },
  );
  const hasServerCounts = !!envelope?.counts
    && ['image', 'video', 'audio', 'other'].every((kind) => typeof envelope.counts?.[kind as StoredMediaKind] === 'number');
  const counts = hasServerCounts ? envelope!.counts! : derivedCounts;

  return {
    data,
    total: hasServerCounts && typeof envelope?.total === 'number'
      ? envelope.total
      : requestedKind ? counts[requestedKind] : data.length,
    nextCursor: typeof envelope?.nextCursor === 'string' ? envelope.nextCursor : null,
    counts,
  };
}

export interface StorageBreakdown {
  byAlbum: {
    albumId: string | null;
    /** null for files not filed into an album. */
    name: string | null;
    bytes: number;
    files: number;
  }[];
  byType: { kind: string; bytes: number; files: number }[];
}

export interface WipeResult {
  deleted: number;
  /** Objects the bucket refused to delete; their quota is still counted. */
  failed: number;
  freedBytes: number;
}

export interface UploadResult {
  key: string;
  /** CDN URL, when the bucket is publicly served. Store this on the row. */
  publicUrl: string | null;
  size: number;
}

/**
 * Object storage (Backblaze B2), via presigned URLs.
 *
 * The file goes from the device straight to B2 — it never passes through the
 * API server. The server only issues and validates the signature.
 */
/**
 * The largest file the API signs a single PUT for. Mirrors MAX_UPLOAD_BYTES in
 * api/src/storage/storage.config.ts.
 *
 * Not a file size limit: from MULTIPART_MIN_BYTES a file goes up in parts, to
 * 50 GB for a film and 10 GB for anything else (the API's MAX_VIDEO_BYTES and
 * MULTIPART_MAX_BYTES).
 */
export const MAX_UPLOAD_BYTES = 500 * 1024 * 1024;

/**
 * From this size a file goes up in parts. Mirrors MULTIPART_MIN_BYTES in
 * api/src/storage/storage.config.ts.
 */
export const MULTIPART_MIN_BYTES = 100 * 1024 * 1024;

/** The API's cap on keys in one request (ObjectKeysDto). */
const ZIP_KEYS_PER_REQUEST = 500;

export const storageApi = {
  /** Step 1: ask the server for a signed PUT URL. Keys are server-generated. */
  createUploadUrl(input: {
    contentType: string;
    scope: UploadScope;
    contentLength: number;
    /**
     * The album it is for. Into someone else's album the file counts toward
     * their storage, so that is the storage the ticket is checked against.
     */
    albumId?: string;
  }): Promise<UploadTicket> {
    return api.post<UploadTicket>('/storage/upload-url', { body: input });
  },

  /**
   * Which of these files the album already holds (upload-dedup.ts). At most
   * 500 at a time; `planUploads` splits a larger drop.
   */
  checkUploads(albumId: string, files: UploadCheckFile[]): Promise<unknown> {
    return api.post('/storage/uploads/check', {
      body: { albumId, files },
      timeoutMs: UPLOAD_CHECK_TIMEOUT_MS,
    });
  },

  /**
   * Step 3: confirm the object actually landed before saving its URL.
   *
   * `lastModified` is the file's own modified time. Stored so a later
   * re-upload of the same file is recognised (upload-dedup.ts). An API from
   * before that refuses the key with a 400, so the confirm is sent again
   * without it, and without it for the rest of the session — the bytes are
   * already stored, and a confirm must not fail over a hint.
   */
  async confirm(key: string, albumId?: string, originalName?: string, lastModified?: number): Promise<{
    exists: boolean;
    size: number;
    contentType?: string;
  }> {
    // Two minutes, not the usual twenty seconds. The server now answers once
    // the object is verified and makes an album thumbnail afterwards, but a
    // profile photo or cover is still re-encoded before it answers, and an
    // older API made every thumbnail first — a large photograph or a film's
    // poster took longer than twenty seconds, so an upload that had worked was
    // marked failed, and its retry sent every byte again.
    const send = (withTime: boolean) =>
      api.post<{ exists: boolean; size: number; contentType?: string }>('/storage/confirm', {
        body: { key, albumId, originalName, ...(withTime ? { lastModified } : {}) },
        timeoutMs: CONFIRM_TIMEOUT_MS,
      });
    if (lastModified === undefined || !serverTakesLastModified) return send(false);
    try {
      return await send(true);
    } catch (error) {
      if (!refusesField(error, 'lastModified')) throw error;
      serverTakesLastModified = false;
      return send(false);
    }
  },

  /**
   * Step 3 for an edited photo saved over its original: `upload` (sent as
   * any upload is, not confirmed) takes the place of the album photo `key`.
   * The key stays, with its comments, picks and links; the original's bytes
   * are deleted. Only someone who may delete the photo may replace it.
   */
  replace(key: string, upload: string): Promise<{ exists: boolean; size: number; contentType?: string }> {
    return api.post<{ exists: boolean; size: number; contentType?: string }>('/storage/replace', {
      body: { key, upload },
      timeoutMs: CONFIRM_TIMEOUT_MS,
    });
  },

  /** Objects the user has stored, optionally narrowed to one album. */
  async listFiles(
    params: {
      albumId?: string;
      limit?: number;
      cursor?: string;
      kind?: StoredMediaKind;
      /** By capture time. Newest first when omitted. */
      order?: FileOrder;
      /** A section id, or 'none' for unsorted. Needs `albumId`. */
      section?: string;
      /** Only what the client picked. Needs `albumId`. */
      picked?: boolean;
    } = {},
  ): Promise<StoredFilesPage> {
    const response = await api.get<unknown>('/storage/files', {
      query: { ...params, picked: params.picked ? 'true' : undefined },
    });
    return normalizeStoredFilesResponse(response, params.kind);
  },

  /** Objects uploaded before an album was chosen. */
  listUnassigned(limit = 200): Promise<{ data: StoredFile[]; total: number }> {
    return api.get('/storage/files/unassigned', { query: { limit } });
  },

  /** Files already-stored objects into one of the caller's albums. */
  attachToAlbum(keys: string[], albumId: string): Promise<{ attached: number }> {
    return api.post('/storage/attach', { body: { keys, albumId } });
  },

  /** Storage split by album and by media type. */
  breakdown(): Promise<StorageBreakdown> {
    return api.get('/storage/breakdown');
  },

  /**
   * Deletes every stored object for this account. Irreversible.
   *
   * The literal 'DELETE' is required by the server, so this cannot be
   * triggered by an empty or accidental request body.
   */
  wipeAll(): Promise<WipeResult> {
    return api.post('/storage/wipe', {
      body: { confirm: 'DELETE' },
      timeoutMs: DELETE_TIMEOUT_MS,
    });
  },

  /** Time-limited read URL, for buckets that are not publicly served. */
  async downloadUrl(key: string): Promise<string> {
    const { url } = await api.post<{ url: string }>('/storage/download-url', {
      body: { key },
    });
    return url;
  },

  remove(key: string): Promise<void> {
    return api.post<void>('/storage/delete', { body: { key }, timeoutMs: DELETE_TIMEOUT_MS });
  },

  /**
   * Deletes a selection in one request. All-or-nothing on permission: if any
   * file may not be deleted by this account, nothing is.
   */
  removeMany(keys: string[]): Promise<{ deleted: number; failed: number }> {
    return api.post('/storage/delete-many', { body: { keys }, timeoutMs: DELETE_TIMEOUT_MS });
  },

  /**
   * A short-lived URL that downloads the selection as one zip.
   *
   * Open it by navigation, not fetch: the point is that the browser's own
   * download manager takes the stream, however large, instead of memory.
   */
  async zipUrl(albumId: string, keys: string[]): Promise<string> {
    // 500 keys a request, as every list of keys is capped. A larger selection
    // was refused whole; the rest now go onto the same ticket in turn.
    const { path } = await api.post<{ path: string }>('/storage/zip', {
      body: { albumId, keys: keys.slice(0, ZIP_KEYS_PER_REQUEST) },
    });
    for (let at = ZIP_KEYS_PER_REQUEST; at < keys.length; at += ZIP_KEYS_PER_REQUEST) {
      await api.post(`${path}/keys`, {
        body: { keys: keys.slice(at, at + ZIP_KEYS_PER_REQUEST) },
      });
    }
    return `${API_BASE_URL}${path}`;
  },

  /**
   * Full upload flow: ticket -> PUT -> confirm.
   *
   * XMLHttpRequest rather than fetch: fetch still cannot report upload
   * progress in any browser, and a photographer pushing a 2 GB video needs to
   * see that something is happening. The browser streams the File from disk,
   * so it is not read into memory first.
   */
  async uploadFile(
    file: File,
    options: {
      contentType?: string;
      scope: UploadScope;
      /** Links the upload to an album so album routes can list it. */
      albumId?: string;
      /** Called with 0-1 as bytes reach B2. Real progress, not simulated. */
      onProgress?: (fraction: number) => void;
      /**
       * The album photo this upload replaces (Save in the editor): it is
       * swapped in under that key instead of being added as a new photo.
       */
      replacing?: string;
      /** Lets the caller cancel an upload in flight. */
      signal?: AbortSignal;
    },
  ): Promise<UploadResult> {
    const contentLength = file.size;
    if (contentLength <= 0) {
      throw new ApiError(0, 'That file appears to be empty.');
    }

    // A camera RAW goes by its name: browsers call the same file
    // image/x-canon-cr3, application/octet-stream or nothing at all.
    const contentType =
      options.contentType || rawTypeForName(file.name) || file.type || contentTypeForName(file.name);
    // What a re-upload of this file is matched by. A browser has it on every
    // File; one that reports nothing sensible sends nothing.
    const lastModified =
      Number.isInteger(file.lastModified) && file.lastModified > 0 ? file.lastModified : undefined;

    // A big file goes up as independent parts instead of one PUT: no part has
    // to finish inside a single presigned window, and a dropped connection
    // costs one 16 MB part rather than the whole film. Small files keep the
    // single PUT, where multipart's three extra round trips would only slow
    // them down. See docs/LARGE_UPLOADS.md.
    if (file.size >= MULTIPART_MIN_BYTES && options.scope !== 'avatars' && options.scope !== 'covers') {
      let done: { key: string; size: number };
      try {
        done = await uploadInParts(
          file,
          {
            contentType,
            scope: options.scope,
            albumId: options.albumId,
            onProgress: options.onProgress,
            signal: options.signal,
            // A 429 or a 5xx on start, a part URL or complete is waited out
            // and asked again, with every other upload held back while it is.
            retry: (call, signal) => withUploadRetry(call, { signal }),
          },
          multipartDeps,
        );
      } catch (error) {
        // Callers recognise a cancelled upload by ApiError status 0.
        if (error instanceof UploadCancelled) throw new ApiError(0, 'Upload was cancelled.');
        throw error;
      }
      const stat = await withConfirmRetry(
        () =>
          options.replacing
            ? this.replace(options.replacing, done.key)
            : this.confirm(done.key, options.albumId, file.name, lastModified),
        { signal: options.signal },
      );
      if (!stat.exists) {
        throw new ApiError(0, 'Upload could not be verified. Please try again.');
      }
      return { key: options.replacing ?? done.key, publicUrl: null, size: stat.size };
    }

    /**
     * One ticket and one attempt at sending it.
     *
     * Separated so it can be run twice. A presigned URL is good for fifteen
     * minutes (UPLOAD_URL_TTL_SECONDS on the API), and a queue of large videos
     * on a slow connection takes longer than that — so the ticket for the last
     * file in a batch can expire while the first is still uploading. B2
     * answers an expired signature with 403, which surfaced as "Upload failed.
     * Please try again" on a file that had done nothing wrong and would fail
     * the same way however many times it was retried, because the dead ticket
     * was minted once and kept.
     */
    const attempt = async () => {
      // A rate limit here is pace, not a verdict on the file: six uploads at
      // once can outrun the account's ticket allowance on a fast line. Waited
      // out and asked again, honouring Retry-After, with the other uploads
      // held back too (confirm-retry.ts) — it used to fail the file outright.
      const ticket = await withUploadRetry<UploadTicket>(
        () =>
          this.createUploadUrl({
            contentType,
            scope: options.scope,
            contentLength,
            albumId: options.albumId,
          }),
        { signal: options.signal },
      );

      await putToBucket(file, ticket, options.onProgress, options.signal);
      return ticket;
    };

    let ticket: UploadTicket;
    try {
      ticket = await attempt();
    } catch (error) {
      // 403 and nothing else, once. An expired signature and one that never
      // matched are indistinguishable from here, so a genuine rejection fails
      // on the second attempt rather than looping. A cancelled upload rejects
      // with status 0 and so is rethrown untouched — retrying something the
      // user stopped would be worse than the bug.
      if (!(error instanceof ApiError) || error.status !== 403) throw error;

      // The bar jumps back to zero here, which is honest: the bytes from the
      // first attempt were refused and are being sent again.
      options.onProgress?.(0);
      ticket = await attempt();
    }

    // A 2xx from B2 is good evidence, but confirming via the API is what
    // guarantees a row never ends up pointing at a missing object. The bytes
    // are already stored, so a 5xx or a dropped connection here is asked
    // again rather than failing a file that arrived (confirm-retry.ts).
    const ticketKey = ticket.key;
    const stat = await withConfirmRetry(
      () =>
        options.replacing
          ? this.replace(options.replacing, ticketKey)
          : this.confirm(ticketKey, options.albumId, file.name, lastModified),
      { signal: options.signal },
    );
    if (!stat.exists) {
      throw new ApiError(0, 'Upload could not be verified. Please try again.');
    }

    return {
      // A replacement lives on under the photo it replaced.
      key: options.replacing ?? ticket.key,
      publicUrl: ticket.publicUrl,
      size: stat.size,
    };
  },
};

/**
 * Sends the bytes to B2 and resolves once the bucket has them.
 *
 * The signed headers must go out exactly as issued: B2 signs Content-Type and
 * Content-Length, and rejects the PUT if either differs.
 *
 * Exported for support attachments, whose tickets come from their own route
 * but go to the bucket the same way.
 */
export function putToBucket(
  file: File,
  ticket: Pick<UploadTicket, 'uploadUrl' | 'requiredHeaders'>,
  onProgress?: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', ticket.uploadUrl, true);

    for (const [header, value] of Object.entries(ticket.requiredHeaders)) {
      // Content-Length is set by the browser from the body and cannot be
      // assigned; assigning it throws in some browsers and is ignored in others.
      if (header.toLowerCase() === 'content-length') continue;
      xhr.setRequestHeader(header, value);
    }

    if (onProgress) {
      xhr.upload.onprogress = (event) => {
        const total = event.lengthComputable ? event.total : file.size;
        if (total > 0) onProgress(Math.min(event.loaded / total, 1));
      };
    }

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress?.(1);
        resolve();
        return;
      }
      reject(new ApiError(xhr.status, 'Upload failed. Please try again.'));
    };
    xhr.onerror = () =>
      reject(new ApiError(0, 'Could not reach storage. Check your connection.'));
    xhr.onabort = () => reject(new ApiError(0, 'Upload was cancelled.'));

    signal?.addEventListener('abort', () => xhr.abort());
    if (signal?.aborted) {
      xhr.abort();
      return;
    }

    xhr.send(file);
  });
}

/**
 * Sends one part of a multipart upload and resolves with its ETag, which the
 * server needs to assemble the parts.
 *
 * Reading the ETag needs `etag` in the bucket's CORS `exposeHeaders`, which the
 * browser-upload rule already has. If a browser still hides it the part
 * cannot be assembled, and the upload says so rather than completing wrongly.
 */
function putPartToBucket(
  part: Blob,
  ticket: { uploadUrl: string; requiredHeaders: Record<string, string> },
  onLoaded: (loaded: number) => void,
  signal?: AbortSignal,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', ticket.uploadUrl, true);

    for (const [header, value] of Object.entries(ticket.requiredHeaders)) {
      if (header.toLowerCase() === 'content-length') continue;
      xhr.setRequestHeader(header, value);
    }

    xhr.upload.onprogress = (event) => onLoaded(event.loaded);

    xhr.onload = () => {
      if (xhr.status < 200 || xhr.status >= 300) {
        reject(new ApiError(xhr.status, 'Upload failed. Please try again.'));
        return;
      }
      const etag = xhr.getResponseHeader('ETag');
      if (!etag) {
        // Not retryable by status 0: asking again returns the same hidden header.
        reject(new ApiError(400, 'Could not read the upload receipt from storage.'));
        return;
      }
      resolve(etag);
    };
    xhr.onerror = () =>
      reject(new ApiError(0, 'Could not reach storage. Check your connection.'));
    xhr.onabort = () => reject(new ApiError(0, 'Upload was cancelled.'));

    signal?.addEventListener('abort', () => xhr.abort());
    if (signal?.aborted) {
      xhr.abort();
      return;
    }

    xhr.send(part);
  });
}

/** The server half of a multipart upload; see api/src/storage/storage.controller.ts. */
const multipartDeps: MultipartDeps = {
  start: (body) => api.post('/storage/multipart/start', { body }),
  partUrl: (body) => api.post('/storage/multipart/part-url', { body }),
  putPart: putPartToBucket,
  complete: (body) => api.post('/storage/multipart/complete', { body }),
  abort: async (body) => {
    await api.post('/storage/multipart/abort', { body });
  },
};

/** Falls back to the extension when a browser reports no type for a file. */
export function contentTypeForName(name: string): string {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  const byExt: Record<string, string> = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
    avif: 'image/avif',
    heic: 'image/heic',
    heif: 'image/heif',
    gif: 'image/gif',
    tif: 'image/tiff',
    tiff: 'image/tiff',
    mp4: 'video/mp4',
    mov: 'video/quicktime',
    webm: 'video/webm',
    mp3: 'audio/mpeg',
    m4a: 'audio/mp4',
    wav: 'audio/wav',
    aac: 'audio/aac',
    flac: 'audio/flac',
    ogg: 'audio/ogg',
    pdf: 'application/pdf',
    ...RAW_TYPES,
  };
  return byExt[ext] ?? 'application/octet-stream';
}

/** The three kinds the app treats as media, from a content type. */
export function kindOf(contentType: string | null): 'image' | 'video' | 'audio' | 'other' {
  if (!contentType) return 'other';
  if (contentType.startsWith('image/')) return 'image';
  if (contentType.startsWith('video/')) return 'video';
  if (contentType.startsWith('audio/')) return 'audio';
  return 'other';
}
