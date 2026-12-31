import { useEffect } from 'react';
import { useConfirm } from '@/components/ConfirmSheet';
import { DISCARD_MESSAGE, hostDiscard } from '@/src/lib/ask-discard';

/**
 * Asks "Discard your changes?" on Android, for whichever form or sheet is
 * being left (see askDiscard). At the root, so a sheet that asks does not have
 * to hold the card itself: it comes up over the sheet, in a window of its own.
 */
export function DiscardHost() {
  const { ask, element } = useConfirm();
  useEffect(
    () =>
      hostDiscard(({ title, onDiscard }) =>
        ask({
          title,
          message: DISCARD_MESSAGE,
          cancelLabel: 'Keep editing',
          confirmLabel: 'Discard',
          onConfirm: () => undefined,
          onDone: onDiscard,
        }),
      ),
    [ask],
  );
  return element;
}
