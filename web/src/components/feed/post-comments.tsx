'use client';

import { useMemo, useState, type Ref } from 'react';
import { toast } from 'sonner';
import { useCommentActions, useComments } from '@/hooks/useShowcases';
import { commentsWithAnswers, type FeedItem } from '@/api';
import { showcaseActionMessage } from '@/components/showcase/action-message';
import { CommentBox, CommentList } from '@/components/showcase/comments';

/** How many conversations a thread opens with, and how many more each time it is asked. */
const STEP = 10;

const QUIET_LINK =
  'self-start rounded text-sm font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60';

/**
 * What people said, under the post they said it about.
 *
 * Closed, it is the newest couple of comments, which came with the feed.
 * Opened, it is the thread in the same place, from its newest end, so a post
 * with two hundred comments does not push the next post two hundred comments
 * away. The box to write in is there either way.
 */
export function PostComments({
  item,
  mine,
  userId,
  open,
  onOpen,
  boxRef,
}: {
  item: FeedItem;
  mine: boolean;
  userId: string | undefined;
  /** Whether the whole thread was asked for. */
  open: boolean;
  onOpen: () => void;
  boxRef: Ref<HTMLTextAreaElement>;
}) {
  const thread = useComments(item.id, { enabled: open });
  const { add } = useCommentActions(item.id);
  const [shown, setShown] = useState(STEP);

  const loaded = open && Boolean(thread.data);
  const allowed = loaded ? thread.allowed : item.allowComments;
  const talks = useMemo(
    () => (loaded ? commentsWithAnswers(thread.comments) : []),
    [loaded, thread.comments],
  );
  const above = Math.max(0, talks.length - shown);
  const comments = !loaded
    ? (item.commentPreview ?? [])
    : above > 0
      ? talks.slice(above).flatMap(({ comment, answers }) => [comment, ...answers])
      : thread.comments;

  // The owner still reads and tidies a thread they turned off.
  if (!allowed && !mine) return null;

  const earlier = () => {
    setShown((now) => now + STEP);
    if (above <= STEP && thread.hasEarlier) void thread.loadEarlier();
  };

  const send = (body: string, restore: () => void) => {
    // One more at the foot, so that none at the top gives way to it.
    setShown((now) => now + 1);
    add.mutate(
      { body },
      {
        onError: (error) => {
          restore();
          toast.error(showcaseActionMessage(error, 'comment'));
        },
      },
    );
  };

  const total = item.commentCount;

  return (
    <section aria-label="Comments" className="flex flex-col gap-3 px-4 pt-3.5">
      {!open && total > comments.length && (
        <button type="button" onClick={onOpen} className={QUIET_LINK}>
          {total === 1 ? 'See 1 comment' : `See all ${total.toLocaleString()} comments`}
        </button>
      )}
      {open && !loaded && !thread.loadFailed && (
        <p role="status" className="text-sm font-medium text-muted-foreground">
          Loading the comments…
        </p>
      )}
      {open && !loaded && thread.loadFailed && (
        <p role="alert" className="text-sm text-muted-foreground">
          Couldn&rsquo;t load the comments.{' '}
          <button
            type="button"
            onClick={() => void thread.refetch()}
            className="rounded font-semibold text-foreground underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
          >
            Try again
          </button>
        </p>
      )}
      {loaded && (above > 0 || thread.hasEarlier) && (
        <button
          type="button"
          onClick={earlier}
          disabled={thread.loadingEarlier}
          className={QUIET_LINK}
        >
          {thread.loadingEarlier ? 'Loading…' : 'View earlier comments'}
        </button>
      )}

      {comments.length > 0 && (
        <CommentList
          showcaseId={item.id}
          comments={comments}
          userId={userId}
          makerId={item.userId}
          canReply={allowed}
        />
      )}

      {allowed ? (
        <CommentBox boxRef={boxRef} pending={add.isPending} onSend={send} />
      ) : (
        <p className="text-[13px] text-muted-foreground">Comments are off for this post.</p>
      )}
    </section>
  );
}
