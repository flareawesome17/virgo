import { useCallback, useRef } from 'react';
import { useNavigation } from 'expo-router';
import { usePreventRemove } from '@react-navigation/native';

/** What a way back is dispatched as: the arrow and Android's back, and the iOS swipe. */
const BACK = new Set(['GO_BACK', 'POP']);

/**
 * A step inside a screen, such as a booking's "Edit terms" or a support
 * request: while `on`, every way back does what the header's arrow does and
 * goes back that one step. Android's back and the iOS swipe left the whole
 * screen, and took what was typed or chosen in the step with them.
 *
 * Anything that is not a way back, like opening the chat just made, goes
 * through. Call the returned `allowLeave` before going back on purpose, once
 * the step has done what it was for.
 */
export function useStepBack(on: boolean, back: () => void): () => void {
  const navigation = useNavigation();
  const leaving = useRef(false);
  usePreventRemove(on, ({ data }) => {
    if (leaving.current || !BACK.has(data.action.type)) navigation.dispatch(data.action);
    else back();
  });
  return useCallback(() => {
    leaving.current = true;
  }, []);
}
