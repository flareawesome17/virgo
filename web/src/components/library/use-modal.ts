'use client';

/**
 * What the Library's dialogs do with the keyboard: focus moves into the
 * dialog when it opens (so Tab starts there and nothing behind it reacts),
 * Escape closes it wherever focus is, and focus goes back where it was.
 *
 * Without this a dialog opened from a header button or a shortcut left focus
 * outside it: Escape did nothing, and the Library's own keys stayed blocked
 * until the dialog was clicked.
 */
import { useEffect, useLayoutEffect, useRef } from 'react';

export function useModal<T extends HTMLElement>(onClose: () => void, canClose = true) {
  const ref = useRef<T>(null);
  const now = useRef({ onClose, canClose });
  useLayoutEffect(() => {
    now.current = { onClose, canClose };
  });

  useEffect(() => {
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const node = ref.current;
    if (node && !node.contains(document.activeElement)) node.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !now.current.canClose) return;
      event.preventDefault();
      event.stopPropagation();
      now.current.onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
  }, []);

  return ref;
}
