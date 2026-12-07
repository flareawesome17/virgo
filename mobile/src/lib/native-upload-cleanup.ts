/**
 * Tidying after the background-upload module (modules/virgo-uploads), from
 * JavaScript. Pure, so it can be tested; native-uploads.ts does the calls.
 */

/**
 * Where VirgoUploadSession.swift cuts a file's parts: Application Support,
 * next to the app's Documents folder. Null when `documentDirectory` is not
 * the iOS shape this expects, so nothing is guessed at.
 */
export function iosPartsDirectory(documentDirectory: string | null | undefined): string | null {
  if (!documentDirectory || !documentDirectory.startsWith('file://')) return null;
  const match = /^(.*\/)Documents\/?$/.exec(documentDirectory);
  if (!match) return null;
  return `${match[1]}Library/Application%20Support/VirgoUploads/parts/`;
}

/** The part file VirgoUploadSession.swift names after an item (partFile(for:)). */
export function partFileName(itemId: string): string {
  return `${itemId.replace(/[^A-Za-z0-9]/g, '_')}.part`;
}

/**
 * How long a part file may sit without its item before it is taken for
 * orphaned. The module writes a part and starts its transfer in one go, so a
 * part not yet in `active()` is either being cut right now (seconds, even for
 * a film) or was left behind by a cut that failed half way.
 */
export const ORPHANED_PART_AGE_MS = 15 * 60_000;

/**
 * The part files no transfer will ever read or delete: not one of the items
 * the system still holds, and old enough not to be one being cut this moment.
 *
 * The module deletes a part when its transfer ends; but a cut that fails half
 * way (the source unreadable, the disk full) leaves the file behind, and
 * nothing else ever looks in that folder.
 */
export function orphanedParts(
  files: readonly { name: string; modifiedMs: number | null }[],
  activeItemIds: readonly string[],
  now: number,
): string[] {
  const held = new Set(activeItemIds.map(partFileName));
  return files
    .filter(({ name, modifiedMs }) => {
      if (!name.endsWith('.part') || held.has(name)) return false;
      // No time to go by: left alone, rather than risk one being written.
      if (modifiedMs === null || !Number.isFinite(modifiedMs)) return false;
      return now - modifiedMs >= ORPHANED_PART_AGE_MS;
    })
    .map(({ name }) => name);
}
