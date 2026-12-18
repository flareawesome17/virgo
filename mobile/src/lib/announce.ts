import { AccessibilityInfo } from 'react-native';

/**
 * Says something to VoiceOver or TalkBack, without moving focus.
 *
 * `accessibilityLiveRegion` is Android only, so on an iPhone a toast, a
 * field's error and a form's "couldn't save" were all silent: the screen
 * changed and nothing was read out. Everything the app says in passing goes
 * through here instead, on both platforms; whatever calls it drops the live
 * region, or TalkBack would read it twice.
 *
 * A no-op when no screen reader is on.
 */
export function announce(words: string): void {
  const said = words.trim();
  if (!said) return;
  try {
    AccessibilityInfo.announceForAccessibility?.(said);
  } catch {
    // Not every platform (the web preview) can announce. Nothing to do.
  }
}
