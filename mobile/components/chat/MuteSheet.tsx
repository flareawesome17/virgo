import { BottomSheet } from '@/components/BottomSheet';
import { Button } from '@/components/Button';
import { ListRow } from '@/components/ListRow';
import { SheetHeader } from '@/components/SheetHeader';
import { MUTE_OPTIONS } from './chat-words';

/** How long to mute a chat for, asked the same way from the list and from its details. */
export function MuteSheet({
  visible,
  onClose,
  onPick,
}: {
  visible: boolean;
  onClose: () => void;
  onPick: (minutes: number) => void;
}) {
  return (
    <BottomSheet visible={visible} onClose={onClose}>
      <SheetHeader
        title="Mute for how long?"
        note="Messages keep arriving and wait in the chat. They just will not sound, show a banner or add to the badge."
      />
      {MUTE_OPTIONS.map((option) => (
        <ListRow key={option.minutes} sheet title={option.label} onPress={() => onPick(option.minutes)} />
      ))}
      <Button size="lg" tone="quiet" label="Cancel" onPress={onClose} className="mx-5 mt-3 mb-5" />
    </BottomSheet>
  );
}
