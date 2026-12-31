import { Text, View } from 'react-native';
import { Undo2Icon } from 'lucide-react-native';
import { TextButton } from '@/components/Button';
import { hold, takeBack, useHeldState } from '@/src/lib/send-later';

/** How long a Decline waits, with Undo, before it is sent (board 325). */
const DECLINE_UNDO_MS = 5000;

/**
 * Declining, for anything somebody asked you: a connection, a workspace, an
 * event, a hire. One way for all four (board 381). One asked first in the
 * phone's own box, two went on the tap with no way back, and only a hire
 * enquiry could be undone.
 *
 * It waits five seconds with Undo and then goes. Held by `key` and not by the
 * card that asked, so the same request reads the same on another screen, and
 * leaving the screen neither drops the answer nor sends it early.
 *
 * `send` is a `mutateAsync` that says its own failure: the card has usually
 * left its list by then, and callbacks given to `mutate` go with it.
 */
export function useDecline(key: string, send: () => Promise<unknown>) {
  const state = useHeldState(`decline:${key}`);
  return {
    /** Null until Decline is pressed; 'sending' once Undo is too late. */
    state,
    start: () => hold(`decline:${key}`, send, DECLINE_UNDO_MS),
    undo: () => takeBack(`decline:${key}`),
  };
}

/** What stands where the two buttons were while a Decline can be taken back. */
export function DeclinedUndo({
  what,
  line = 'Declined. It leaves your list in a moment.',
  state,
  onUndo,
}: {
  /** What was declined, for the button read out: "Ana's request". */
  what: string;
  /** Where there is no list for it to leave. */
  line?: string;
  state: 'waiting' | 'sending';
  onUndo: () => void;
}) {
  return (
    <View
      accessibilityLiveRegion="polite"
      className="min-h-[44px] flex-row items-center gap-3 rounded-[14px] bg-background px-3.5"
    >
      <Text className="flex-1 text-foreground text-meta py-3">{line}</Text>
      {/* Gone once it has been sent: an Undo that does nothing says it did. */}
      {state === 'waiting' ? (
        <TextButton
          small
          icon={Undo2Icon}
          label="Undo"
          accessibilityLabel={`Undo declining ${what}`}
          onPress={onUndo}
        />
      ) : null}
    </View>
  );
}
