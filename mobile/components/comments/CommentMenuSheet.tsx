import { Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { CopyIcon, FlagIcon, Trash2Icon, UserRoundIcon } from 'lucide-react-native';
import { BottomSheet } from '@/components/BottomSheet';
import { Button } from '@/components/Button';
import { ListRow } from '@/components/ListRow';
import { PersonFace } from '@/components/PersonFace';
import { SheetHeader } from '@/components/SheetHeader';
import type { Comment } from '@/src/api';
import { toast } from '@/src/lib/toast';

/**
 * What can be done with one comment: copy it, go to whoever wrote it, report
 * it when somebody else did, and take it out of the thread, which is offered
 * only on the ones that are yours to take out.
 *
 * Removing one asks first, once the menu has gone (CommentThread), and says
 * there what goes with it: one tap here took a comment and every answer under
 * it for good.
 */
export function CommentMenuSheet({
  comment,
  mine,
  onClose,
  onClosed,
  onViewProfile,
  onReport,
  onRemove,
}: {
  /** The comment the menu is for, or null for none. */
  comment: Comment | null;
  /** Yours by who wrote it, not by whose post it is on. */
  mine: boolean;
  onClose: () => void;
  onClosed?: () => void;
  /** Left out for somebody with no profile to go to. */
  onViewProfile?: (handle: string) => void;
  onReport: (comment: Comment) => void;
  onRemove: (comment: Comment) => void;
}) {
  const handle = comment?.author.handle ?? null;
  const first = comment?.author.displayName.trim().split(/\s+/)[0] ?? '';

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
          {mine ? null : (
            <ListRow
              sheet
              icon={FlagIcon}
              title="Report this comment"
              onPress={() => onReport(comment)}
            />
          )}
          {comment.canRemove ? (
            <ListRow
              sheet
              danger
              icon={Trash2Icon}
              title={mine ? 'Delete your comment' : 'Remove from your post'}
              onPress={() => onRemove(comment)}
            />
          ) : null}

          <Button tone="quiet" label="Cancel" onPress={onClose} className="mx-5 mt-2" />
        </View>
      ) : null}
    </BottomSheet>
  );
}
