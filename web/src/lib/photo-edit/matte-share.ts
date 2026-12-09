/**
 * Sends what this computer found to the server for the phone (Phase 6b).
 * See matte-png.ts.
 */
import { photoEditsApi } from '@/api/endpoints/photoEdits';
import { mattePng, type GreyImage } from './matte-png';

function base64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** Sent in this window already, so stepping back to a photo doesn't send it again. */
const shared = new Set<string>();

/**
 * Saves what this computer found for the phone. Quiet: a phone without it
 * says so and asks for the computer, so a failure here costs nothing now.
 */
export async function shareMatte(photoKey: string, model: 'subject' | 'sky', image: GreyImage): Promise<void> {
  const id = `${photoKey}|${model}`;
  if (shared.has(id) || typeof CompressionStream === 'undefined') return;
  shared.add(id);
  try {
    const png = await mattePng(image);
    if (!png) return;
    await photoEditsApi.saveMatte(photoKey, model, base64(png));
  } catch {
    shared.delete(id);
  }
}
