/**
 * File names for what the editor keeps on the phone, from a photo's key.
 *
 * Keys are long paths with slashes; a file name is at most 255 bytes and has
 * none. Two 32-bit FNV-1a hashes with different seeds make 16 hex characters,
 * which no two photos one person keeps will share.
 */
function fnv(text: string, seed: number): string {
  let hash = seed >>> 0;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

export function nameFor(key: string): string {
  return `${fnv(key, 0x811c9dc5)}${fnv(key, 0x050c5d1f)}`;
}

/** A path from expo-image's cache, or anything else, as a file:// URI. */
export function fileUri(path: string): string {
  return path.startsWith('file://') ? path : `file://${path.startsWith('/') ? '' : '/'}${path}`;
}
