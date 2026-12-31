import { Alert, Platform } from 'react-native';

/**
 * "Discard your changes?", asked the same way by every form and sheet.
 *
 * iOS keeps the system's alert: its red button is red, and it can come up over
 * a sheet, which a card of ours cannot do from here. On Android that alert is
 * a box in the phone's own style. Its two buttons were the same green, so the
 * one that throws the work away looked like the one that keeps it, and Back
 * did not close it. There DiscardHost, mounted once at the root, asks with the
 * app's own card: Back and a tap beside it both mean keep editing.
 */

export interface DiscardQuestion {
  title: string;
  onDiscard: () => void;
}

export const DISCARD_MESSAGE = 'What you have typed here will be lost.';

type Listener = (question: DiscardQuestion) => void;

let host: Listener | null = null;

/** For DiscardHost. Returns the unsubscribe. */
export function hostDiscard(listener: Listener): () => void {
  host = listener;
  return () => {
    if (host === listener) host = null;
  };
}

export function askDiscard(onDiscard: () => void, title = 'Discard your changes?'): void {
  if (Platform.OS !== 'ios' && host) {
    host({ title, onDiscard });
    return;
  }
  Alert.alert(title, DISCARD_MESSAGE, [
    { text: 'Keep editing', style: 'cancel' },
    { text: 'Discard', style: 'destructive', onPress: onDiscard },
  ]);
}
