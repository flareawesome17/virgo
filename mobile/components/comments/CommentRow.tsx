import { Pressable, Text, View } from 'react-native';
import { EllipsisIcon, HeartIcon } from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { PersonFace } from '@/components/PersonFace';
import { useTheme } from '@/src/hooks';
import type { Comment } from '@/src/api';
import { postedAgo } from '@/src/lib/posted-time';
import { PALETTES } from '@/theme';

for (const Icon of [EllipsisIcon, HeartIcon]) {
  cssInterop(Icon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
}

/** Drawn on the tap; it has no id the server knows until the answer comes. */
export const isSending = (comment: Comment) => comment.id.startsWith('sending-');

/** An answer starts under the words it answers, clear of the picture beside them. */
export const ANSWER_INDENT = 41;

/** Which comment the box is answering. */
export interface Replying {
  /** The conversation it goes in: an answer to an answer joins the one it is in. */
  threadId: string;
  /** The comment tapped, which is the one tinted. */
  commentId: string;
  /** Whom the box says it is to. */
  to: string;
}

export const replyingTo = (comment: Comment, userId: string | undefined): Replying => ({
  threadId: comment.parentId ?? comment.id,
  commentId: comment.id,
  to: comment.author.id === userId ? 'yourself' : comment.author.displayName,
});

/**
 * The words under a comment: 18pt to look at, 44pt to touch. The height is the
 * button's own, since a touch outside the row it sits in is not always given
 * to it; the row pulls the room it does not show back in.
 */
const ACTION = 'min-h-11 flex-row items-center active:opacity-60';
const SLOP = { left: 8, right: 8 };

/**
 * One comment: the words in a bubble, and under it when, Reply, and a heart
 * with how many. The same under a post in the feed as in the sheet and on the
 * post's own screen.
 *
 * Its menu opens by holding the bubble or by the "⋯", on anybody's: it was
 * drawn only on the ones that can be taken out, and now any other can be
 * reported (board 380), which nobody would find by holding.
 */
export function CommentRow({
  comment,
  byMaker,
  answering = false,
  onOpenProfile,
  onLike,
  onReply,
  onMenu,
  onOpen,
}: {
  comment: Comment;
  /** Written by whoever made the post. */
  byMaker: boolean;
  /** The box is answering this one. */
  answering?: boolean;
  onOpenProfile: (handle: string) => void;
  onLike: (liked: boolean) => void;
  /** Left out while the post takes no comments. */
  onReply?: () => void;
  onMenu?: () => void;
  /** What a tap on the bubble opens: the whole conversation, under a post in the feed. */
  onOpen?: () => void;
}) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const { author } = comment;
  const sending = isSending(comment);
  const ago = postedAgo(comment.createdAt);
  const liked = comment.likedByMe ?? false;
  const likes = comment.likeCount ?? 0;
  // Absent from an API that has no such thing, where a heart would do nothing.
  const likable = comment.likeCount !== undefined && !sending;
  const openMenu = sending ? undefined : onMenu;
  const face = comment.parentId ? 26 : 32;

  return (
    <View className="flex-row gap-[9px]">
      <Pressable
        onPress={author.handle ? () => onOpenProfile(author.handle as string) : undefined}
        disabled={!author.handle}
        accessibilityRole="button"
        accessibilityLabel={`${author.displayName}'s profile`}
        hitSlop={(44 - face) / 2}
        className="self-start active:opacity-60"
      >
        <PersonFace name={author.displayName} url={author.avatarUrl} size={face} />
      </Pressable>
      <View className="flex-1 min-w-0 items-start">
        <Pressable
          onPress={onOpen}
          onLongPress={openMenu}
          accessibilityRole={onOpen ? 'button' : undefined}
          accessibilityLabel={`${author.displayName}${byMaker ? ', who made this' : ''}: ${comment.body}`}
          accessibilityActions={openMenu ? [{ name: 'longpress', label: 'Options' }] : undefined}
          onAccessibilityAction={(e) => {
            if (e.nativeEvent.actionName === 'longpress') openMenu?.();
          }}
          className={`max-w-full rounded-[17px] px-[13px] pt-[7px] pb-2 ${onOpen || openMenu ? 'active:opacity-60' : ''} ${answering ? 'bg-action-soft' : 'bg-muted'}`}
        >
          <View className="flex-row items-center gap-1.5">
            <Text numberOfLines={1} className="shrink text-foreground text-body font-semibold">
              {author.displayName}
            </Text>
            {byMaker ? (
              <Text className="text-action-soft-foreground text-meta font-semibold">Maker</Text>
            ) : null}
          </View>
          <Text className="text-foreground text-body">{comment.body}</Text>
        </Pressable>
        <View
          pointerEvents="box-none"
          className="self-stretch min-h-11 -mt-[9px] -mb-[13px] flex-row items-center gap-4 px-[13px]"
        >
          {sending ? (
            <Text className="text-muted-foreground text-meta">Sending…</Text>
          ) : ago.short ? (
            <Text accessibilityLabel={ago.label} className="text-muted-foreground text-meta">
              {/* "Just now" is a post's; in a thread the short word sits
                  better with "2h" and "3d". */}
              {ago.short === 'Just now' ? 'now' : ago.short}
            </Text>
          ) : null}
          {onReply && !sending ? (
            <Pressable
              onPress={onReply}
              accessibilityRole="button"
              accessibilityLabel={`Reply to ${author.displayName}`}
              hitSlop={SLOP}
              className={ACTION}
            >
              <Text className="text-muted-foreground text-meta font-semibold">Reply</Text>
            </Pressable>
          ) : null}
          {likable ? (
            <Pressable
              onPress={() => onLike(!liked)}
              accessibilityRole="button"
              accessibilityState={{ selected: liked }}
              accessibilityLabel={
                likes > 0
                  ? `Like this comment. ${likes} ${likes === 1 ? 'like' : 'likes'}.`
                  : 'Like this comment'
              }
              hitSlop={{ left: 8, right: 12 }}
              className={`${ACTION} min-w-[24px] gap-1`}
            >
              <HeartIcon
                size={13}
                className={liked ? 'text-destructive' : 'text-muted-foreground'}
                fill={liked ? palette.destructive : 'none'}
              />
              {likes > 0 ? (
                <Text className="text-muted-foreground text-meta" style={{ fontVariant: ['tabular-nums'] }}>
                  {likes}
                </Text>
              ) : null}
            </Pressable>
          ) : null}
          {openMenu ? (
            <Pressable
              onPress={openMenu}
              accessibilityRole="button"
              accessibilityLabel={`Options for ${author.displayName}'s comment`}
              hitSlop={{ left: 12, right: 8 }}
              className={`${ACTION} ml-auto min-w-[24px] justify-end`}
            >
              <EllipsisIcon size={16} className="text-muted-foreground" />
            </Pressable>
          ) : null}
        </View>
      </View>
    </View>
  );
}
