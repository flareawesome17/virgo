import { File } from 'expo-file-system';
import { Skia, type SkImage } from '@shopify/react-native-skia';
import { storageApi, type StoredFile } from '@/src/api';
import { downloadOriginal } from '@/src/lib/download-original';
import { DownloadStopped } from '@/src/lib/download-parts';
import { cameraDetails, withCameraDetails } from '../exif';
import { uprightOriginal } from '../orientation';
import type { PhotoEngine, Size } from '../skia-engine';
import type { Recipe } from '../recipe';

/**
 * Drawing the saved JPEG from the original: what Save does in the editor
 * (board 192), and what a save made offline does once there is a connection
 * (board 219). The engine comes ready, its masks and lens set.
 */

export interface DrawProgress {
  label: string;
  /** 0–1, or null while it can't tell. */
  share: number | null;
}

export function decodePhoto(bytes: Uint8Array): SkImage | null {
  return Skia.Image.MakeImageFromEncoded(Skia.Data.fromBytes(bytes));
}

/** The original's size, upright: the file's own, turned to match the display copy. */
export function uprightSize(file: Pick<StoredFile, 'width' | 'height'>, preview: SkImage): Size {
  const width = file.width ?? preview.width();
  const height = file.height ?? preview.height();
  const previewTall = preview.height() > preview.width();
  return previewTall !== height > width && width !== height ? { width: height, height: width } : { width, height };
}

/**
 * Fetches the original into `folder`, draws the edit on it at full size and
 * returns the JPEG, carrying the camera's details. The original is deleted.
 * Stopped by `signal`, it throws DownloadStopped, while fetching or drawing.
 */
export async function drawSavedJpeg({
  engine,
  source,
  file,
  recipe,
  preview,
  folder,
  onProgress,
  signal,
}: {
  engine: PhotoEngine;
  /** The original's address. */
  source: string;
  file: Pick<StoredFile, 'key' | 'sizeBytes'>;
  recipe: Recipe;
  /** The display copy, upright: which way up the original is drawn. */
  preview: SkImage;
  /** A folder that exists, for the original while it is drawn. */
  folder: string;
  onProgress: (progress: DrawProgress) => void;
  signal?: AbortSignal;
}): Promise<Uint8Array> {
  const originalPath = `${folder}original`;
  onProgress({ label: 'Getting the original', share: 0 });
  await downloadOriginal(source, originalPath, {
    sizeBytes: file.sizeBytes,
    renew: () => storageApi.downloadUrl(file.key),
    // Whole percents, where the button takes a share: it read 4200%.
    onProgress: (percent) => onProgress({ label: 'Getting the original', share: percent / 100 }),
    signal,
  });
  try {
    const bytes = await new File(originalPath).bytes();
    onProgress({ label: 'Drawing', share: 0 });
    // Let the label paint before the drawing takes the thread.
    await new Promise((resolve) => setTimeout(resolve, 30));
    const decoded = decodePhoto(bytes);
    if (!decoded) throw new Error('This phone couldn’t read the original file.');
    const full = uprightOriginal(decoded, bytes, preview);
    const made = await engine.saveJpeg(full, recipe, 95, (share) => {
      if (signal?.aborted) throw new DownloadStopped();
      onProgress({ label: 'Drawing', share });
    });
    if (signal?.aborted) throw new DownloadStopped();
    const details = cameraDetails(bytes, made.width, made.height);
    return details ? withCameraDetails(made.bytes, details) : made.bytes;
  } finally {
    try {
      const original = new File(originalPath);
      if (original.exists) original.delete();
    } catch {
      // The folder goes with it.
    }
  }
}
