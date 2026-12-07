import { requireOptionalNativeModule } from 'expo';
import * as FileSystem from 'expo-file-system/legacy';
import { Platform } from 'react-native';
import type { ItemResult, NativeItem } from './handoff-plan';
import { iosPartsDirectory, orphanedParts } from './native-upload-cleanup';

/**
 * The app's own background-upload module (modules/virgo-uploads), in builds
 * that have it: iOS hands every item to a background URL session, Android to
 * a foreground-service job (docs/BACKGROUND_UPLOADS.md). Builds from before it
 * have no such module, and those keep sending from JavaScript.
 */
interface VirgoUploadsModule {
  /** Resolves with how many were handed over; the rest are in takeResults. */
  enqueue(items: NativeItem[]): Promise<number>;
  /** Ids the system still holds. */
  active(): Promise<string[]>;
  /** What finished since the last call, oldest first. Emptied as it is read. */
  takeResults(): Promise<(ItemResult & { etag?: string })[]>;
  cancel(ids: string[]): Promise<void>;
  addListener(
    event: 'progress',
    listener: (event: { id: string; sent: number; total: number }) => void,
  ): { remove(): void };
  addListener(event: 'finished', listener: (event: ItemResult) => void): { remove(): void };
}

export const nativeUploads = requireOptionalNativeModule<VirgoUploadsModule>('VirgoUploads');

/**
 * Stops everything the system is sending for this app. For a session that
 * ends: the files belong to the account leaving, and they went on uploading
 * after sign-out, under the next person's eyes, with Android's "Uploading"
 * notification carried into their session.
 *
 * All of them, not just this account's: only the signed-in account ever
 * hands files over, so whatever the system holds is the leaving account's.
 * Nothing is lost for it. Its saved queue keeps each file, and when it next
 * signs in here reconcileHandoffs finds them no longer held and hands them
 * over afresh (UploadProvider). Never rejects.
 */
export async function stopNativeUploads(): Promise<void> {
  if (!nativeUploads) return;
  try {
    const held = await nativeUploads.active();
    if (held.length > 0) await nativeUploads.cancel(held);
  } catch {
    // Nothing more to do on the way out.
  }
  // Their part files go as each cancelled transfer ends; any a failed cut
  // left behind, now.
  await sweepOrphanedParts();
}

/**
 * Deletes the part files on iOS that nothing will read again
 * (orphanedParts). The module deletes a part when its transfer ends, but not
 * one whose cut failed half way, and those stayed for good. Never rejects.
 */
export async function sweepOrphanedParts(): Promise<void> {
  if (!nativeUploads || Platform.OS !== 'ios') return;
  const dir = iosPartsDirectory(FileSystem.documentDirectory);
  if (!dir) return;
  try {
    // Listed before the system is asked: a part cut after the listing is not
    // in it, so it cannot be taken for orphaned.
    const names = await FileSystem.readDirectoryAsync(dir).catch(() => [] as string[]);
    if (names.length === 0) return;
    const held = await nativeUploads.active();
    const files = await Promise.all(
      names.map(async (name) => {
        const info = await FileSystem.getInfoAsync(`${dir}${name}`).catch(() => null);
        const seconds = info?.exists ? info.modificationTime : undefined;
        return { name, modifiedMs: typeof seconds === 'number' ? seconds * 1000 : null };
      }),
    );
    for (const name of orphanedParts(files, held, Date.now())) {
      await FileSystem.deleteAsync(`${dir}${name}`, { idempotent: true }).catch(() => undefined);
    }
  } catch {
    // Tidying only: tried again on the next launch.
  }
}
