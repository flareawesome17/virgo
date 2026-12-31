import { useCallback } from 'react';
import { useDismissMoneySuggestion } from '@/src/hooks';
import type { MoneySuggestion } from '@/src/api';
import { sendLater, useHeld } from '@/src/lib/send-later';
import { toastError } from '@/src/lib/toast';

const heldKey = (bookingId: string) => `money-offer:${bookingId}`;

/**
 * "Not this" on a booking Money offers to record. It is never offered again,
 * so it waits out its Undo first; it went for good on one tap, and when it
 * could not be saved the row was simply back.
 */
export function useNotThis() {
  const dismiss = useDismissMoneySuggestion();
  const held = useHeld();
  const send = (bookingId: string): Promise<unknown> =>
    dismiss
      .mutateAsync(bookingId)
      .catch((error: unknown) => toastError('Couldn’t leave it out', error, () => void send(bookingId)));
  return {
    notThis: (suggestion: MoneySuggestion) =>
      sendLater(heldKey(suggestion.bookingId), 'That booking won’t be offered again', () =>
        send(suggestion.bookingId),
      ),
    /** Turned down a moment ago: leave it out. */
    isLeftOut: useCallback((suggestion: MoneySuggestion) => held.has(heldKey(suggestion.bookingId)), [held]),
  };
}
