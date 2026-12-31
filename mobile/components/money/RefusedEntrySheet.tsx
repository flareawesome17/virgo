import { useRef } from 'react';
import { View } from 'react-native';
import { router } from 'expo-router';
import { PencilIcon, Trash2Icon } from 'lucide-react-native';
import { BottomSheet } from '@/components/BottomSheet';
import { Button } from '@/components/Button';
import { ListRow } from '@/components/ListRow';
import { SheetHeader } from '@/components/SheetHeader';
import { discardQueuedMoneyEntry, queueMoneyEntry, type QueuedMoneyEntry } from '@/src/lib/money-outbox';
import { isDeveloperText } from '@/src/lib/say-error';
import { toast } from '@/src/lib/toast';

const NO_REASON = 'It couldn’t be saved.';

/** Why the server turned it down, for its row in the list. */
export function refusedWhy(queued: QueuedMoneyEntry): string | null {
  return queued.error && isDeveloperText(queued.error) ? NO_REASON : queued.error;
}

/** The same under a title that already says it couldn’t be saved: only a reason, or nothing. */
export function refusedReason(queued: QueuedMoneyEntry): string | null {
  const why = refusedWhy(queued);
  return why === NO_REASON ? null : why;
}

/**
 * An entry the server turned down (board 382): put right and sent again, or
 * let go. It could only be kept or discarded, so a slip in one field meant
 * typing the whole entry again.
 */
export function RefusedEntrySheet({ queued, onClose }: { queued: QueuedMoneyEntry | null; onClose: () => void }) {
  // The form opens once the sheet has gone: iOS will not present one over the other.
  const edit = useRef<string | null>(null);
  const discard = ({ input, error }: QueuedMoneyEntry) => {
    discardQueuedMoneyEntry(input.id);
    onClose();
    toast({
      text: 'Entry discarded',
      action: { label: 'Undo', onPress: () => queueMoneyEntry(input, error) },
    });
  };

  return (
    <BottomSheet
      visible={queued !== null}
      onClose={onClose}
      onClosed={() => {
        const id = edit.current;
        edit.current = null;
        if (id) router.push({ pathname: '/money/new', params: { queued: id } });
      }}
    >
      {queued ? (
        <View className="pb-3">
          <SheetHeader title="This entry couldn’t be saved" note={refusedReason(queued) ?? undefined} />
          <ListRow
            sheet
            icon={PencilIcon}
            title="Edit and try again"
            onPress={() => {
              edit.current = queued.input.id;
              onClose();
            }}
          />
          <ListRow sheet danger icon={Trash2Icon} title="Discard it" onPress={() => discard(queued)} />
          <Button size="lg" tone="quiet" label="Keep it for now" onPress={onClose} className="mx-5 mt-2" />
        </View>
      ) : null}
    </BottomSheet>
  );
}
