import { Pressable, Text, View } from 'react-native';
import { TextButton } from '@/components/Button';
import type { ShowcaseCardActions } from '@/components/ShowcaseCard';
import { ANSWER_INDENT, CommentRow } from '@/components/comments/CommentRow';
import { PersonFace } from '@/components/PersonFace';
import { useCommentLike } from '@/src/hooks';
import { commentsWithAnswers, type FeedItem } from '@/src/api';
import { toastError } from '@/src/lib/toast';
import { useMe } from './parts';

/**
 * Who liked a post: up to three faces and one name, people you are connected
 * with first. Nothing while there is nobody to name.
 */
export function LikedBy({ item }: { item: FeedItem }) {
  const likers = item.likedBy ?? [];
  const first = likers[0];
  const others = item.likeCount - (item.likedByMe ? 1 : 0) - (first ? 1 : 0);
  if (!first && !item.likedByMe) return null;
  const rest = others > 0 ? `${others.toLocaleString()} ${others === 1 ? 'other' : 'others'}` : null;

  return (
    <View className="flex-row items-center gap-[9px] px-5">
      {likers.length > 0 ? (
        <View
          className="flex-row -ml-0.5"
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          {likers.map((liker, i) => (
            <View
              key={liker.id}
              className="rounded-full border-2 border-card"
              style={i > 0 ? { marginLeft: -9 } : undefined}
            >
              <PersonFace name={liker.displayName} url={liker.avatarUrl} size={18} />
            </View>
          ))}
        </View>
      ) : null}
      <Text className="flex-1 text-foreground text-meta" numberOfLines={2}>
        Liked by {item.likedByMe ? 'you' : ''}
        {item.likedByMe && first ? (rest ? ', ' : ' and ') : ''}
        {first ? <Text className="font-semibold">{first.displayName}</Text> : null}
        {rest ? ` and ${rest}` : ''}
      </Text>
    </View>
  );
}

/**
 * The talk under a post: the way to all of it, the newest comment with its
 * latest answer, and the box to join in. Everything here opens the comments
 * sheet, so a feed being read never changes length under the thumb.
 */
export function PostTalk({
  item,
  mine,
  actions,
}: {
  item: FeedItem;
  mine: boolean;
  actions: ShowcaseCardActions;
}) {
  const me = useMe();
  const like = useCommentLike(item.id);
  const allowed = item.allowComments !== false;
  const likeComment = (commentId: string, liked: boolean) => {
    like
      .mutateAsync({ commentId, liked })
      .catch((error: unknown) =>
        toastError(liked ? 'Couldn’t like it' : 'Couldn’t unlike it', error),
      );
  };
  // The owner still reads and tidies a thread they turned off.
  if (!allowed && !mine) return null;

  const newest = commentsWithAnswers(item.commentPreview ?? []).at(-1);
  const shown = newest ? [newest.comment, ...newest.answers] : [];
  const total = item.commentCount;

  return (
    <View className="px-5 pt-[13px] gap-[11px]">
      {total > shown.length ? (
        // 44 to the finger, without the room it takes showing under the post.
        <TextButton
          small
          tone="quiet"
          label={total === 1 ? 'See 1 comment' : `See all ${total.toLocaleString()} comments`}
          onPress={() => actions.comments(item)}
          className="-my-3 self-start"
        />
      ) : null}
      {shown.map((comment) => (
        <View
          key={comment.id}
          style={comment.id === newest?.comment.id ? undefined : { paddingLeft: ANSWER_INDENT }}
        >
          <CommentRow
            comment={comment}
            byMaker={comment.author.id === item.userId}
            onOpenProfile={(handle) => actions.go(`/u/${handle}`)}
            onLike={(liked) => likeComment(comment.id, liked)}
            onReply={allowed ? () => actions.comments(item, { replyTo: comment }) : undefined}
            onOpen={() => actions.comments(item)}
          />
        </View>
      ))}
      {allowed ? (
        <Pressable
          onPress={() => actions.comments(item, { write: true })}
          accessibilityRole="button"
          accessibilityLabel="Write a comment"
          hitSlop={{ top: 2, bottom: 2 }}
          className="flex-row items-center gap-[9px] active:opacity-60"
        >
          <PersonFace name={me.name} url={me.avatarUrl} size={32} />
          <View className="flex-1 h-10 rounded-full bg-muted px-4 justify-center">
            <Text className="text-muted-foreground text-body" numberOfLines={1}>
              Write a comment…
            </Text>
          </View>
        </Pressable>
      ) : (
        <Text className="text-muted-foreground text-meta">Comments are off for this post.</Text>
      )}
    </View>
  );
}
