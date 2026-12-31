import { View } from 'react-native';
import { Button } from '@/components/Button';

/**
 * The answer to somebody who asked you something: Decline on the left, Accept
 * on the right, the same size.
 *
 * One pair for a connection request, a hire enquiry and an invitation. The
 * same enquiry had icons on its buttons on one screen and none on the other,
 * and a request was ignored where an enquiry was declined. A Decline waits
 * with Undo (Declining.tsx), which then stands where these were.
 */
export function AnswerButtons({
  what,
  answering,
  size,
  disabled,
  onDecline,
  onAccept,
}: {
  /** What is being answered, read out after the word: "Ana's request". */
  what: string;
  /** The answer on its way. Neither can be pressed until it is in. */
  answering?: 'accept' | 'decline' | null;
  /** Large at the foot of a page that is there to be answered; medium in a list. */
  size?: 'lg' | 'md';
  /** Nothing to answer with yet. */
  disabled?: boolean;
  onDecline: () => void;
  onAccept: () => void;
}) {
  return (
    <View className="flex-row gap-3">
      <Button
        size={size}
        tone="quiet"
        label="Decline"
        accessibilityLabel={`Decline ${what}`}
        busy={answering === 'decline' && 'Declining…'}
        disabled={disabled || !!answering}
        onPress={onDecline}
        className="flex-1"
      />
      <Button
        size={size}
        label="Accept"
        accessibilityLabel={`Accept ${what}`}
        busy={answering === 'accept' && 'Accepting…'}
        disabled={disabled || !!answering}
        onPress={onAccept}
        className="flex-1"
      />
    </View>
  );
}
