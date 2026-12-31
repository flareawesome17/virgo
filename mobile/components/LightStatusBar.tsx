import { useIsFocused } from '@react-navigation/native';
import { StatusBar } from 'expo-status-bar';

/**
 * White clock and battery over a page that is black in both themes: a photo,
 * the films, the editor. Without it a phone in light mode draws them dark on
 * black, where they cannot be seen.
 *
 * Only while the page is in front. One opened from it, and light, would
 * otherwise be left with white on white. A <Modal> has no page to ask, so it
 * draws its own StatusBar.
 */
export function LightStatusBar() {
  return useIsFocused() ? <StatusBar style="light" /> : null;
}
