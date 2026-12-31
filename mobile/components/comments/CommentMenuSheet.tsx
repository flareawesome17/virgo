import { Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { CopyIcon, Trash2Icon, UserRoundIcon } from 'lucide-react-native';
import { BottomSheet } from '@/components/BottomSheet';
import { Button } from '@/components/Button';
import { ListRow } from '@/components/ListRow';
import { PersonFace } from '@/components/PersonFace';
import { SheetHeader } from '@/components/SheetHeader';
import type { Comment } from '@/src/api';
import { toast } from '@/src/lib/toast';

/**
 * What can be done with one comment: copy it, go to whoever wrote it, take it
 * out of the thread, which is offered only on the ones that are yours to
 * take out.
 *
 * The remove row is the whole of the asking. It used to be a bin beside the
 * comment and then an alert; here the comment is quoted above the row, which
 * says what will happen, so a second "are you sure" would only be the same
 * question twice.
 */
export function CommentMenuSheet({
  comment,
  mine,
  answers = 0,
  onClose,
  onClosed,
  onViewProfile,
  onRemove,
}: {
  /** The comment the menu is for, or null for none. */
  comment: Comment | null;
  /**
   * Yours by who wrote it. Judged by whose post it was, the owner deleting
   * their own comment was told "they are not told".
   */
  mine: boolean;
  /** How many answers go with it. */
  answers?: number;
  onClose: () => void;
  onClosed?: () => void;
  /** Left out for somebody with no profile to go to. */
  onViewProfile?: (handle: string) => void;
  onRemove: (comment: Comment) => void;
}) {
  const handle = comment?.author.handle ?? null;
  const first = comment?.author.displayName.trim().split(/\s+/)[0] ?? '';
  const note = [
    answers === 1 ? 'The reply to it goes too.' : answers > 1 ? `The ${answers} replies to it go too.` : null,
    mine ? null : 'It goes from the thread. They are not told.',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <BottomSheet visible={comment !== null} onClose={onClose} onClosed={onClosed}>
      {comment ? (
        <View className="pb-3">
          <SheetHeader title="This comment" />
          <View className="mx-5 mb-2 p-4 rounded-[14px] bg-muted flex-row gap-3">
            <PersonFace
              name={comment.author.displayName}
              url={comment.author.avatarUrl}
              size={28}
            />
            <Text numberOfLines={4} className="flex-1 text-secondary-foreground text-body">
              <Text className="text-foreground font-semibold">{comment.author.displayName}</Text>{' '}
              {comment.body}
            </Text>
          </View>

          <ListRow
            sheet
            icon={CopyIcon}
            title="Copy the words"
            onPress={() => {
              void Clipboard.setStringAsync(comment.body).then(
                () => toast('Copied'),
                () => undefined,
              );
              onClose();
            }}
          />
          {handle && onViewProfile ? (
            <ListRow
              sheet
              icon={UserRoundIcon}
              title={first ? `View ${first}'s profile` : 'View their profile'}
              onPress={() => onViewProfile(handle)}
            />
          ) : null}
          {comment.canRemove ? (
            <ListRow
              sheet
              danger
              icon={Trash2Icon}
              title={mine ? 'Delete your comment' : 'Remove from your post'}
              note={note || undefined}
              onPress={() => onRemove(comment)}
            />
          ) : null}

          <Button tone="quiet" label="Cancel" onPress={onClose} className="mx-5 mt-2" />
        </View>
      ) : null}
    </BottomSheet>
  );
}
