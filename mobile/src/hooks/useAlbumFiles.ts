import { useEffect, useMemo, useState } from 'react';
import { useInfiniteQuery, useQueryClient, type InfiniteData, type QueryClient } from '@tanstack/react-query';
import {
  storageApi,
  type FileOrder,
  type StoredFile,
  type StoredFilesPage,
  type StoredMediaKind,
} from '@/src/api';
import { useKeptAlbum } from '@/src/lib/photo-edit/offline/kept-albums';

/**
 * What a gallery can ask the server to narrow to.
 *
 * Every one of these is applied in SQL. The album screens used to load the
 * whole mixed album and split it by kind in the browser, so the Films tab of a
 * three-thousand-photo wedding showed nothing until enough pages of
 * photographs had been fetched to happen across a film.
 */
export interface AlbumFilesFilter {
  kind?: StoredMediaKind;
  /** By capture time. Newest first when omitted. */
  order?: FileOrder;
  /** A section id, or 'none' for files in no section. */
  section?: string;
  /** Only what the client picked. */
  picked?: boolean;
}

/**
 * Starts with `['storage', 'files', albumId]` so a change to an album can be
 * invalidated by that prefix without knowing which filters are on screen.
 */
export const albumFilesQueryKey = (albumId?: string, filter: AlbumFilesFilter = {}) =>
  [
    'storage',
    'files',
    albumId ?? 'all',
    filter.kind ?? 'all',
    filter.order ?? 'newest',
    filter.section ?? 'all',
    filter.picked ? 'picked' : 'any',
  ] as const;

export type MediaKind = 'image' | 'video' | 'audio' | 'other';

export function kindOf(contentType: string | null): MediaKind {
  if (!contentType) return 'other';
  if (contentType.startsWith('image/')) return 'image';
  if (contentType.startsWith('video/')) return 'video';
  if (contentType.startsWith('audio/')) return 'audio';
  return 'other';
}

/**
 * Media actually stored for an album.
 *
 * Album screens used to render generated placeholder arrays — `picsum` photos
 * and invented filenames — so a brand-new album looked full. This returns only
 * what is really in the bucket, which means an empty album now renders empty.
 */
/** Display name for a stored object, derived from its key. */
export function fileNameFromKey(key: string): string {
  return key.split('/').pop() ?? key;
}

/** `Aug 1, 2026` */
export function fileDate(createdAt: string): string {
  return new Date(createdAt).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

/** How often an album with files still processing asks again. */
const PROCESSING_POLL_MS = 5_000;
/** How recent a pending file has to be for that. */
const PROCESSING_WATCH_MS = 15 * 60_000;

/** Files per page, as asked of the API (see the note at the request). */
const PAGE_LIMIT = 500;

type FilesData = InfiniteData<StoredFilesPage, string | undefined>;

/**
 * Lists being asked about right now, by query key. The grid and the viewer
 * over it read the same list, and each would otherwise ask the same question
 * at the same moment.
 */
const polling = new Set<string>();

/** Still being processed, and new enough to be worth asking about. */
function waiting(file: StoredFile, since: number): boolean {
  return file.processingStatus === 'pending' && Date.parse(file.createdAt) > since;
}

/**
 * The loaded pages with each still-processing file replaced by its fresh copy
 * from `fresh`, once it has changed. Every other file, and every page with
 * nothing replaced, stays the same object, so a grid of memoised tiles redraws
 * only the tiles whose thumbnail has just arrived.
 */
function withFresh(data: FilesData, fresh: ReadonlyMap<string, StoredFile>): FilesData {
  let changed = false;
  const pages = data.pages.map((page) => {
    let pageChanged = false;
    const files = page.data.map((file) => {
      if (file.processingStatus !== 'pending') return file;
      const next = fresh.get(file.key);
      if (!next || next.processingStatus === 'pending') return file;
      pageChanged = true;
      return next;
    });
    if (!pageChanged) return page;
    changed = true;
    return { ...page, data: files };
  });
  return changed ? { ...data, pages } : data;
}

/**
 * Takes files out of every list of an album that is loaded, at once, and
 * returns how to put them back. For a delete that should not wait on the
 * server to leave the screen: the photo stayed until it answered, and could be
 * deleted a second time meanwhile.
 */
export function dropAlbumFiles(
  queryClient: QueryClient,
  albumId: string,
  keys: ReadonlySet<string>,
): () => void {
  const prefix = ['storage', 'files', albumId];
  const before = queryClient.getQueriesData<FilesData>({ queryKey: prefix });
  queryClient.setQueriesData<FilesData>({ queryKey: prefix }, (data) =>
    data?.pages
      ? { ...data, pages: data.pages.map((page) => ({ ...page, data: page.data.filter((file) => !keys.has(file.key)) })) }
      : data,
  );
  return () => before.forEach(([key, data]) => queryClient.setQueryData(key, data));
}

export function useAlbumFiles(
  albumId: string | undefined,
  options: AlbumFilesFilter & { enabled?: boolean } = {},
) {
  const { enabled, ...filter } = options;
  const query = useInfiniteQuery({
    queryKey: albumFilesQueryKey(albumId, filter),
    queryFn: ({ pageParam }) =>
      storageApi.listFiles({
        albumId,
        kind: filter.kind,
        order: filter.order,
        section: filter.section,
        picked: filter.picked,
        cursor: pageParam,
        // New APIs clamp this to 100. Legacy APIs honour 500 and return one
        // unpaged array, which lets the compatibility normalizer classify the
        // complete legacy album rather than only its first mixed-media slice.
        limit: PAGE_LIMIT,
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: (enabled ?? true) && !!albumId,
  });

  /*
   * Asked again while something is still being processed. A new upload sat
   * behind its spinner until the screen was refreshed by hand: nothing told
   * the album that the thumbnail had been made. Only for files from the last
   * quarter hour, so one that is stuck does not poll for ever.
   *
   * Only the pages that hold such a file are asked for again, and only those
   * files are swapped in (Round 5, board 305). It was the query's own
   * refetchInterval, which reloads every page loaded so far: twenty requests
   * every five seconds in a long album, and every tile redrawn each time.
   * The API has no lookup by key, so a page is the smallest thing to ask for.
   */
  const queryClient = useQueryClient();
  const queryKey = albumFilesQueryKey(albumId, filter);
  const keyText = JSON.stringify(queryKey);
  const [pollRound, setPollRound] = useState(0);
  useEffect(() => {
    const data = query.data as FilesData | undefined;
    if (!data || !albumId || enabled === false) return undefined;
    const since = Date.now() - PROCESSING_WATCH_MS;
    const pagesToAsk = data.pages.flatMap((page, index) =>
      page.data.some((file) => waiting(file, since)) ? [index] : [],
    );
    if (pagesToAsk.length === 0) return undefined;
    let stopped = false;
    const timer = setTimeout(async () => {
      if (polling.has(keyText)) {
        setPollRound((n) => n + 1);
        return;
      }
      polling.add(keyText);
      const fresh = new Map<string, StoredFile>();
      try {
        for (const index of pagesToAsk) {
          try {
            const page = await storageApi.listFiles({
              albumId,
              kind: filter.kind,
              order: filter.order,
              section: filter.section,
              picked: filter.picked,
              cursor: data.pageParams[index],
              limit: PAGE_LIMIT,
            });
            for (const file of page.data) fresh.set(file.key, file);
          } catch {
            // Asked again next round.
          }
          if (stopped) return;
        }
      } finally {
        polling.delete(keyText);
      }
      if (stopped) return;
      queryClient.setQueryData<FilesData>(queryKey, (current) => (current ? withFresh(current, fresh) : current));
      // The next round, whether or not anything changed this time.
      setPollRound((n) => n + 1);
    }, PROCESSING_POLL_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
    // keyText stands for the filter and album; query.data for what is loaded.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query.data, keyText, enabled, pollRound]);

  // The same arrays until the data changes. They were rebuilt on every
  // render, so everything a screen derived from them (the grid's sections, the
  // pager's pages) was new every render as well, and an album of hundreds of
  // files redrew every row for a menu opening or one tile being ticked.
  // An album kept for offline editing still lists its photos with no
  // connection, from what the phone kept (phone editor round 2, board 220).
  const kept = useKeptAlbum(albumId);
  const offlineFiles = useMemo(() => {
    if (query.data || !(query.isError || query.isPaused) || !kept || filter.section || filter.picked) return null;
    // Only photos are kept, so its films and recordings did not load. An
    // empty list said that the album has none.
    if (filter.kind && filter.kind !== 'image') return null;
    return filter.order === 'oldest' ? [...kept.album.files].reverse() : kept.album.files;
  }, [query.data, query.isError, query.isPaused, kept, filter.section, filter.picked, filter.kind, filter.order]);

  const lists = useMemo(() => {
    const files: StoredFile[] = offlineFiles ?? query.data?.pages.flatMap((page) => page.data) ?? [];
    return {
      files,
      images: files.filter((f) => kindOf(f.contentType) === 'image'),
      videos: files.filter((f) => kindOf(f.contentType) === 'video'),
      audio: files.filter((f) => kindOf(f.contentType) === 'audio'),
    };
  }, [query.data, offlineFiles]);
  const first = query.data?.pages[0];

  return {
    ...query,
    /** Failed *or* paused — an offline device never reaches `isError`. */
    loadFailed: (query.isError || query.isPaused) && !offlineFiles,
    ...lists,
    total: first?.total ?? offlineFiles?.length ?? 0,
    counts: first?.counts ?? { image: offlineFiles?.length ?? 0, video: 0, audio: 0, other: 0 },
  };
}
