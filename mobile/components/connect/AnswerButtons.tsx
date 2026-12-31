import { View } from 'react-native';
import { Button } from '@/components/Button';

/**
 * The answer to somebody who asked you something: Decline on the left, Accept
 * on the right, the same size.
 *
 * One pair for a connection request and a hire enquiry. The same enquiry had
 * icons on its buttons on one screen and none on the other, and a request was
 * ignored where an enquiry was declined.
 */
export function AnswerButtons({
  what,
  answering,
  size,
  onDecline,
  onAccept,
}: {
  /** What is being answered, read out after the word: "Ana's request". */
  what: string;
  /** The answer on its way. Neither can be pressed until it is in. */
  answering?: 'accept' | 'decline' | null;
  /** Large at the foot of a page that is there to be answered; medium in a list. */
  size?: 'lg' | 'md';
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
        disabled={!!answering}
        onPress={onDecline}
        className="flex-1"
      />
      <Button
        size={size}
        label="Accept"
        accessibilityLabel={`Accept ${what}`}
        busy={answering === 'accept' && 'Accepting…'}
        disabled={!!answering}
        onPress={onAccept}
        className="flex-1"
      />
    </View>
  );
}
