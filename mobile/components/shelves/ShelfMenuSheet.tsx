import { useRef } from 'react';
import { GlobeIcon, LockIcon, PencilIcon, Trash2Icon } from 'lucide-react-native';
import { BottomSheet } from '@/components/BottomSheet';
import { Button } from '@/components/Button';
import { ListRow } from '@/components/ListRow';
import { SheetHeader } from '@/components/SheetHeader';

/**
 * What can be done to a shelf of your own: rename it, change who sees it,
 * delete it.
 *
 * Each row says what will happen under its name, where that is not plain from
 * the name: making a shelf private takes it off your profile, and deleting
 * one leaves the work on it where it was. It was three bare words in a list.
 *
 * The chosen action runs once the sheet has finished closing. Each opens
 * something else — a name to type, a confirmation — and iOS will not present
 * one over a sheet that is still on its way out.
 */
export function ShelfMenuSheet({
  visible,
  name,
  isPublic,
  count,
  onClose,
  onRename,
  onTogglePrivacy,
  onDelete,
}: {
  visible: boolean;
  name: string;
  isPublic: boolean;
  /** How much is kept on it, for what Delete says it leaves alone. */
  count: number;
  onClose: () => void;
  onRename: () => void;
  onTogglePrivacy: () => void;
  onDelete: () => void;
}) {
  const chosen = useRef<(() => void) | null>(null);
  const choose = (action: () => void) => () => {
    chosen.current = action;
    onClose();
  };
  const runChosen = () => {
    const run = chosen.current;
    chosen.current = null;
    run?.();
  };

  return (
    <BottomSheet visible={visible} onClose={onClose} onClosed={runChosen}>
      <SheetHeader title={name} />

      <ListRow sheet icon={PencilIcon} title="Rename" onPress={choose(onRename)} />
      {isPublic ? (
        <ListRow
          sheet
          icon={LockIcon}
          title="Make private"
          note="It leaves your profile. Only you will see it."
          onPress={choose(onTogglePrivacy)}
        />
      ) : (
        <ListRow
          sheet
          icon={GlobeIcon}
          title="Make public"
          note="It goes on your profile, under Kept."
          onPress={choose(onTogglePrivacy)}
        />
      )}
      <ListRow
        sheet
        danger
        icon={Trash2Icon}
        title="Delete shelf"
        note={
          count > 1
            ? `The ${count} pieces stay in the feed and on their makers’ profiles.`
            : count === 1
              ? 'The piece on it stays in the feed and on its maker’s profile.'
              : undefined
        }
        onPress={choose(onDelete)}
      />

      <Button tone="quiet" label="Cancel" onPress={onClose} className="mx-5 mt-2 mb-3" />
    </BottomSheet>
  );
}
