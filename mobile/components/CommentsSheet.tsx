import { useRef, useState } from 'react';
import { ScrollView, View, useWindowDimensions } from 'react-native';
import { XIcon } from 'lucide-react-native';
import { BottomSheet } from '@/components/BottomSheet';
import { IconButton } from '@/components/Button';
import { replyingTo, type Replying } from '@/components/comments/CommentRow';
import {
  CommentComposer,
  CommentList,
  CommentsOffNotice,
  useCommentCount,
} from '@/components/CommentThread';
import { SheetHeader } from '@/components/SheetHeader';
import { useAuth } from '@/src/hooks';
import type { Comment } from '@/src/api';
import { PAGE_MARGIN } from '@/src/lib/layout';

/**
 * A post's thread, over the feed rather than on a screen of its own: the
 * comments scrolling, the box pinned under them.
 *
 * Keyboard-safe through the sheet itself, which rises with the keyboard and
 * gives up height to it — the list is what shrinks, so the box and what is
 * being typed stay in sight. A KeyboardAvoidingView in here as well would
 * lift it twice.
 *
 * `onOpenProfile` gets a commenter's handle once the sheet has gone, so the
 * profile does not open underneath it.
 */
export function CommentsSheet({
  showcaseId,
  isOwner,
  makerId,
  total,
  replyTo,
  write = false,
  onClose,
  onOpenProfile,
}: {
  /** The post whose thread is open, or null for none. */
  showcaseId: string | null;
  isOwner: boolean;
  /** Who made the post, so their own comments can say "Maker". */
  makerId?: string | null;
  /** How many comments the post says it has, for beside the title. */
  total?: number;
  /** Opened by Reply on this comment, under the post: the box answers it. */
  replyTo?: Comment;
  /** Opened by the box under the post: ready to type in. */
  write?: boolean;
  onClose: () => void;
  onOpenProfile: (handle: string) => void;
}) {
  const { height: windowHeight } = useWindowDimensions();
  const after = useRef<(() => void) | null>(null);
  const count = useCommentCount(showcaseId ?? undefined, total);

  return (
    <BottomSheet
      visible={showcaseId !== null}
      onClose={onClose}
      onClosed={() => {
        const run = after.current;
        after.current = null;
        run?.();
      }}
      closeLabel="Close the comments"
    >
      {/* Tall whatever the thread's length, the way every feed's comment
          sheet is, and shrinking only for a small screen or the keyboard. */}
      <View style={{ height: Math.round(windowHeight * 0.78), flexShrink: 1 }}>
        <SheetHeader
          title={count > 0 ? `Comments ${count}` : 'Comments'}
          right={<IconButton icon={XIcon} label="Close the comments" onPress={onClose} />}
        />
        {showcaseId ? (
          <SheetThread
            key={showcaseId}
            showcaseId={showcaseId}
            isOwner={isOwner}
            makerId={makerId}
            replyTo={replyTo}
            write={write}
            onOpenProfile={(handle) => {
              after.current = () => onOpenProfile(handle);
              onClose();
            }}
          />
        ) : null}
      </View>
    </BottomSheet>
  );
}

/** What is in the sheet while it is open, starting afresh each time it is. */
function SheetThread({
  showcaseId,
  isOwner,
  makerId,
  replyTo,
  write,
  onOpenProfile,
}: {
  showcaseId: string;
  isOwner: boolean;
  makerId?: string | null;
  replyTo?: Comment;
  write: boolean;
  onOpenProfile: (handle: string) => void;
}) {
  const { user } = useAuth();
  const [replying, setReplying] = useState<Replying | null>(() =>
    replyTo ? replyingTo(replyTo, user?.id) : null,
  );
  const list = useRef<ScrollView>(null);
  // Newest is at the end. Kept there as the thread loads and after a send;
  // let go of once somebody asks for earlier comments, which arrive above, or
  // answers one further up, whose answer goes in where they are looking.
  const stickToEnd = useRef(true);
  const offset = useRef(0);
  const height = useRef(0);

  return (
    <>
      {/* Above what scrolls: the list keeps to its newest end, which would
          carry this out of sight as the sheet opened. */}
      <CommentsOffNotice showcaseId={showcaseId} isOwner={isOwner} className="mx-5 mb-2" />
      <ScrollView
        ref={list}
        style={{ flex: 1 }}
        // Grows to the sheet's height, so "Nothing said yet" sits in the
        // middle of it rather than under the title.
        contentContainerStyle={{ flexGrow: 1, paddingHorizontal: PAGE_MARGIN, paddingBottom: 14 }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        onContentSizeChange={() => {
          if (stickToEnd.current) list.current?.scrollToEnd({ animated: false });
        }}
        onScroll={(e) => {
          offset.current = e.nativeEvent.contentOffset.y;
        }}
        scrollEventThrottle={32}
        onLayout={(e) => {
          // Shorter by the keyboard: what was at the foot of the list stays
          // there, so the comment being answered is not covered by the box.
          const next = e.nativeEvent.layout.height;
          const lost = height.current - next;
          height.current = next;
          if (lost <= 0) return;
          offset.current += lost;
          list.current?.scrollTo({ y: offset.current, animated: false });
        }}
        onScrollBeginDrag={() => {
          stickToEnd.current = false;
        }}
      >
        <CommentList
          showcaseId={showcaseId}
          isOwner={isOwner}
          makerId={makerId}
          replying={replying}
          onReplying={setReplying}
          hideOffNotice
          onEarlier={() => {
            stickToEnd.current = false;
          }}
          onOpenProfile={onOpenProfile}
        />
      </ScrollView>
      <CommentComposer
        showcaseId={showcaseId}
        replying={replying}
        onReplying={setReplying}
        autoFocus={write}
        className="px-5 pt-2.5 pb-0.5 border-t border-border/40"
        onSent={(answer) => {
          stickToEnd.current = !answer;
          if (!answer) setTimeout(() => list.current?.scrollToEnd({ animated: true }), 50);
        }}
      />
    </>
  );
}
