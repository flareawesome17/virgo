/**
 * From the computer (phone editor part 4): what to do with one photo's edit
 * when this computer and Virgo (the phone) are compared. Kept apart from the
 * runner (components/library/phone-sync.ts) so it can be tested.
 *
 * - none: neither side changed since they last agreed.
 * - send: only this computer's changed; it goes to the phone.
 * - keep: both changed and this computer's is newer; it stays and goes to
 *   the phone, the phone's is kept in History.
 * - apply: the phone's changed (and is newer, if both did); it becomes the
 *   photo's edit here, this computer's kept in History.
 */
export type PhoneEditStep = 'none' | 'send' | 'keep' | 'apply';

export interface PhoneEditSides {
  /** When the photo's edit here last changed (ms). */
  editAt: number;
  /** The local edit time Virgo's copy carries. */
  syncedEdit: number;
  /** Virgo's edit time when they last agreed ('' for none). */
  serverEdit: string;
}

/**
 * serverUpdatedAt is Virgo's edit time now, null when the phone has no edit
 * (a reset): a reset is the newest thing there is, so it wins.
 */
export function phoneEditStep(item: PhoneEditSides, serverUpdatedAt: string | null, now = Date.now()): PhoneEditStep {
  const serverChanged = (serverUpdatedAt ?? '') !== item.serverEdit;
  const localChanged = item.editAt !== item.syncedEdit;
  if (!serverChanged) return localChanged ? 'send' : 'none';
  const phoneAt = serverUpdatedAt ? Date.parse(serverUpdatedAt) : now;
  return localChanged && item.editAt > phoneAt ? 'keep' : 'apply';
}
