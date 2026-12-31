import { Share } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import * as MediaLibrary from 'expo-media-library';
import { canSaveToPhotos } from '@/src/lib/photo-permission';
import { toast } from '@/src/lib/toast';

/** The picture as a file for as long as `handOver` needs it: the photo library and the share sheet both want one. */
async function withFile(base64: string, handOver: (uri: string) => Promise<unknown>): Promise<void> {
  const uri = `${FileSystem.cacheDirectory}your-2026-${Date.now()}.jpg`;
  try {
    await FileSystem.writeAsStringAsync(uri, base64, { encoding: FileSystem.EncodingType.Base64 });
    await handOver(uri);
  } finally {
    await FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => undefined);
  }
}

/** Into the phone's Photos, asking to add and nothing more. True when it is there. */
export async function saveYearPicture(base64: string): Promise<boolean> {
  try {
    if (!(await canSaveToPhotos('this picture'))) return false;
    await withFile(base64, (uri) => MediaLibrary.saveToLibraryAsync(uri));
    toast('Saved to your Photos');
    return true;
  } catch {
    // It is already on the phone, so this is never the connection.
    toast({ text: 'Couldn’t save it. Check there is room on your phone and try again.', icon: 'failed' });
    return false;
  }
}

/** The iPhone's own share sheet. React Native hands a file to nothing on Android. */
export async function sendYearPicture(base64: string): Promise<void> {
  try {
    await withFile(base64, (url) => Share.share({ url }));
  } catch (err) {
    // Closing the sheet rejects on some versions; that is not a failure.
    if (err instanceof Error && /cancel/i.test(err.message)) return;
    toast({ text: 'Couldn’t open the share sheet. Save the picture and send it from Photos.', icon: 'failed' });
  }
}
