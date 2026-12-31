import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import * as MediaLibrary from 'expo-media-library';
import * as FileSystem from 'expo-file-system/legacy';
import { File } from 'expo-file-system';
import { ImageManipulator, SaveFormat, type ImageRef } from 'expo-image-manipulator';
import type { StoredFile } from '@/src/api';
import { heicDetailsAsJpeg } from '../heic-exif';

/**
 * The phone's own photos, for the Photo editor tab (boards 221–226): read
 * straight from Photos, with no importing and no uploading.
 *
 * The editor works on StoredFile, so a phone photo is handed to it as one
 * whose key is `phone:<asset id>`: offline/editor-source reads its copy from
 * here, and the editor keeps its edit in phone-marks rather than in Virgo.
 */

const PREFIX = 'phone:';
const EDIT_EDGE = 2048;
const PAGE = 200;

export const phoneKey = (assetId: string) => `${PREFIX}${assetId}`;
export const isPhoneKey = (key: string) => key.startsWith(PREFIX);
export const assetIdOf = (key: string) => key.slice(PREFIX.length);

function release(ref: ImageRef | null): void {
  try {
    ref?.release();
  } catch {
    // Already released.
  }
}

const TYPES: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', heic: 'image/heic', heif: 'image/heif', webp: 'image/webp', dng: 'image/x-adobe-dng' };

export function contentTypeOf(filename: string): string {
  return TYPES[filename.split('.').pop()?.toLowerCase() ?? ''] ?? 'image/jpeg';
}

/** A phone photo as the editor takes it. Its addresses point at Photos, not Virgo. */
export function phoneFile(asset: MediaLibrary.Asset): StoredFile {
  const edge = Math.max(asset.width, asset.height);
  return {
    key: phoneKey(asset.id),
    sizeBytes: 0,
    contentType: contentTypeOf(asset.filename),
    albumId: null,
    createdAt: new Date(asset.creationTime || Date.now()).toISOString(),
    url: asset.uri,
    thumbnailUrl: asset.uri,
    posterUrl: null,
    proxyUrl: null,
    displaySources: [{ width: Math.min(edge, EDIT_EDGE), url: asset.uri }],
    hlsUrl: null,
    blurDataUrl: null,
    downloadUrl: asset.uri,
    originalName: asset.filename,
    width: asset.width,
    height: asset.height,
    durationMs: null,
    mediaTitle: null,
    mediaArtist: null,
    processingStatus: 'not_required',
    takenAt: asset.creationTime ? new Date(asset.creationTime).toISOString() : null,
    sectionId: null,
    picked: false,
    capabilities: { download: true, delete: false, manage: true },
  } as StoredFile;
}

/** The photo's own file on the phone, fetched from iCloud first when it lives there. */
export async function localUriOf(assetId: string): Promise<string> {
  const info = await MediaLibrary.getAssetInfoAsync(assetId, { shouldDownloadFromNetwork: true });
  const uri = info.localUri ?? info.uri;
  if (!uri) throw new Error('This photo isn’t on the phone, and couldn’t be fetched.');
  return uri;
}

/** Whether the photo itself is in iCloud, with only a small copy on the phone. */
export async function inCloud(assetId: string): Promise<boolean> {
  if (Platform.OS !== 'ios') return false;
  try {
    // Only told when it isn't being fetched as well.
    const info = await MediaLibrary.getAssetInfoAsync(assetId, { shouldDownloadFromNetwork: false });
    return info.isNetworkAsset === true;
  } catch {
    return false;
  }
}

async function readJpeg(ref: ImageRef, compress: number): Promise<{ bytes: Uint8Array; width: number; height: number }> {
  const saved = await ref.saveAsync({ format: SaveFormat.JPEG, compress });
  try {
    return { bytes: await new File(saved.uri).bytes(), width: saved.width, height: saved.height };
  } finally {
    await FileSystem.deleteAsync(saved.uri, { idempotent: true }).catch(() => {});
  }
}

/**
 * The photo as an upright JPEG: its long edge at most `edge` (null for full
 * size). Rendering applies the orientation tag and reads HEIC.
 */
export async function phoneJpeg(assetId: string, edge: number | null, compress = 0.92): Promise<{ bytes: Uint8Array; width: number; height: number }> {
  const uri = await localUriOf(assetId);
  let upright: ImageRef | null = null;
  let bounded: ImageRef | null = null;
  try {
    upright = await ImageManipulator.manipulate(uri).renderAsync();
    let ref = upright;
    if (edge && Math.max(upright.width, upright.height) > edge) {
      bounded = await ImageManipulator.manipulate(upright)
        .resize(upright.width >= upright.height ? { width: edge } : { height: edge })
        .renderAsync();
      ref = bounded;
    }
    return await readJpeg(ref, compress);
  } finally {
    release(bounded);
    release(upright);
  }
}

/** The editing copy: 2048 px, like an album photo's display copy. */
export async function phoneCopy(assetId: string): Promise<Uint8Array> {
  return (await phoneJpeg(assetId, EDIT_EDGE)).bytes;
}

/**
 * The original file's bytes, for its camera details, as a JPEG: a JPEG as it
 * is, and a HEIC's details wrapped as one (heic-exif.ts, board 317).
 */
export async function phoneOriginalBytes(assetId: string): Promise<Uint8Array | null> {
  const uri = await localUriOf(assetId);
  const path = uri.split('?')[0];
  const jpeg = /\.jpe?g$/i.test(path);
  if (!jpeg && !/\.hei[cf]$/i.test(path)) return null;
  try {
    const bytes = await new File(uri).bytes();
    return jpeg ? bytes : heicDetailsAsJpeg(bytes);
  } catch {
    return null;
  }
}

/** The original's size in bytes, for an upload. */
export async function phoneFileSize(uri: string): Promise<number> {
  const info = await FileSystem.getInfoAsync(uri);
  return info.exists ? (info.size ?? 0) : 0;
}

export type PhoneSource =
  | { kind: 'all' }
  | { kind: 'edited' }
  | { kind: 'album'; id: string; title: string }
  | { kind: 'kept'; albumId: string; title: string }
  // From the computer (board 222): the list of shoots, and one shoot.
  | { kind: 'computer' }
  | { kind: 'shoot'; shareId: string; title: string };

/**
 * The phone's photos, newest first, a page at a time. Read again whenever
 * the source changes or `reload` is called (back from the editor, say).
 *
 * Turning `enabled` off (the tab losing focus) keeps what was read. Coming
 * back to the same source only adds photos taken in the meantime at the top:
 * the grid was emptied and read from the start every time, so leaving the
 * tab for a moment threw away the place reached deep in the camera roll.
 */
export function usePhonePhotos(source: PhoneSource, enabled: boolean) {
  const [assets, setAssets] = useState<MediaLibrary.Asset[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const cursor = useRef<{ after?: string; more: boolean }>({ more: true });
  const run = useRef(0);
  /** Which source the assets on hand are from: 'all', an album id, or none. */
  const readFrom = useRef<string | null>(null);
  const assetsRef = useRef(assets);
  assetsRef.current = assets;
  const album = source.kind === 'album' ? source.id : undefined;
  const reads = enabled && (source.kind === 'all' || source.kind === 'album');

  const page = useCallback(
    async (fresh: boolean) => {
      if (!reads) return;
      if (!fresh && (!cursor.current.more || loading)) return;
      const id = fresh ? ++run.current : run.current;
      setLoading(true);
      setFailed(false);
      try {
        const result = await MediaLibrary.getAssetsAsync({
          first: PAGE,
          after: fresh ? undefined : cursor.current.after,
          album,
          mediaType: MediaLibrary.MediaType.photo,
          sortBy: [[MediaLibrary.SortBy.creationTime, false]],
        });
        if (id !== run.current) return;
        cursor.current = { after: result.endCursor, more: result.hasNextPage };
        setTotal(result.totalCount);
        setAssets((now) => (fresh ? result.assets : [...now, ...result.assets]));
      } catch {
        if (id === run.current) setFailed(true);
      } finally {
        if (id === run.current) setLoading(false);
      }
    },
    [reads, album, loading],
  );

  /** Back on the same source: new photos go on top, the rest stay where they are. */
  const addNewest = useCallback(async () => {
    const id = run.current;
    try {
      const result = await MediaLibrary.getAssetsAsync({
        first: PAGE,
        album,
        mediaType: MediaLibrary.MediaType.photo,
        sortBy: [[MediaLibrary.SortBy.creationTime, false]],
      });
      if (id !== run.current) return;
      setTotal(result.totalCount);
      const known = new Set(assetsRef.current.map((asset) => asset.id));
      const added = result.assets.filter((asset) => !known.has(asset.id));
      if (added.length === 0) return;
      if (added.length === result.assets.length) {
        // More new photos than a page: there would be a gap. Start over.
        cursor.current = { after: result.endCursor, more: result.hasNextPage };
        setAssets(result.assets);
        return;
      }
      setAssets((now) => [...added, ...now]);
    } catch {
      // What is on screen stays; pulling down reads it all again.
    }
  }, [album]);

  useEffect(() => {
    if (!reads) return;
    const from = album ?? 'all';
    if (readFrom.current === from && assetsRef.current.length > 0) {
      void addNewest();
      return;
    }
    readFrom.current = from;
    cursor.current = { more: true };
    setAssets([]);
    void page(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reads, album]);

  return { assets, total, loading, failed, more: cursor.current.more, loadMore: () => void page(false), reload: () => void page(true) };
}

export interface PhoneAlbum {
  id: string;
  title: string;
  count: number;
}

/** The phone's own albums worth offering: Favourites first, then the fullest. */
export function usePhoneAlbums(enabled: boolean): PhoneAlbum[] {
  const [albums, setAlbums] = useState<PhoneAlbum[]>([]);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    MediaLibrary.getAlbumsAsync({ includeSmartAlbums: Platform.OS === 'ios' })
      .then((all) => {
        if (!live) return;
        const listed = all
          .filter((album) => album.assetCount > 0 && !/^(recents|all photos|recently (added|deleted)|hidden|videos|bursts|screen recordings)$/i.test(album.title))
          .map((album) => ({ id: album.id, title: /^favou?rites$/i.test(album.title) ? 'Favourites' : album.title, count: album.assetCount }));
        const favourites = listed.filter((album) => album.title === 'Favourites');
        const rest = listed.filter((album) => album.title !== 'Favourites').sort((a, b) => b.count - a.count).slice(0, 8);
        setAlbums([...favourites, ...rest]);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [enabled]);
  return albums;
}

/** The photos edited here, newest edit first: read one by one, since they may be far back in Photos. */
export function useEditedPhonePhotos(ids: readonly string[], enabled: boolean): MediaLibrary.Asset[] {
  const [assets, setAssets] = useState<MediaLibrary.Asset[]>([]);
  const wanted = ids.join(',');
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    void Promise.all(ids.map((id) => MediaLibrary.getAssetInfoAsync(id).catch(() => null))).then((found) => {
      if (live) setAssets(found.filter((asset): asset is MediaLibrary.AssetInfo => !!asset));
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted, enabled]);
  return assets;
}
