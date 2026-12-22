'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { Loader2, MessageCircle, MessageCircleOff } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { ErrorState } from '@/components/states';
import { useCommentActions, useComments, useShowcaseActions } from '@/hooks/useShowcases';
import { cn } from '@/lib/utils';
import { showcaseActionMessage } from './action-message';
import { CommentBox, CommentList } from './comments';

/**
 * The conversation under a showcase: the phone's thread, on the web.
 *
 * Oldest first, each comment with the answers to it under it, which is how a
 * conversation reads — newest-first is for a feed, where you are catching up,
 * not for a thread, where you are following along. The newest page loads, and earlier comments come in above it on
 * request.
 *
 * Two layouts. `section` sits beside a post on its own page, headed and
 * flowing with the page. `panel` fills a dialog: the dialog carries the
 * heading, the comments scroll, and the box to write in stays at the bottom
 * where the newest comment is — opened from a card, that is what somebody
 * came to read or add to.
 */
export function CommentThread({
  showcaseId,
  isOwner,
  makerId,
  total,
  userId,
  layout = 'section',
  autoFocus = false,
}: {
  showcaseId: string;
  isOwner: boolean;
  /**
   * Who made the post, so their own comments can say "Maker". Without it the
   * owner's are still marked on their own post, where the maker is known to
   * be whoever is looking.
   */
  makerId?: string | null;
  /**
   * How many there are in all, from the showcase. Counting the ones loaded
   * read 30 while the card said 41.
   */
  total?: number;
  /** The signed-in person, to tell their own comments from anybody else's. */
  userId: string | undefined;
  layout?: 'section' | 'panel';
  /** Puts the cursor in the box: the comment button was pressed to write one. */
  autoFocus?: boolean;
}) {
  const {
    comments,
    allowed,
    isLoading,
    loadFailed,
    refetch,
    hasEarlier,
    loadEarlier,
    loadingEarlier,
  } = useComments(showcaseId);
  const count = Math.max(total ?? 0, comments.length);
  const { add } = useCommentActions(showcaseId);
  const { update } = useShowcaseActions();
  const panel = layout === 'panel';
  const maker = makerId ?? (isOwner ? userId : undefined);
  // How many are above the ones loaded, when the post's own count says.
  const earlier = hasEarlier ? count - comments.length : 0;

  /*
   * In a panel, kept at the newest comment: on opening, and when one is
   * added. Keyed on the last comment rather than the count, so loading
   * earlier ones above does not throw the reader to the bottom.
   */
  const scroller = useRef<HTMLDivElement>(null);
  const newest = comments[comments.length - 1]?.id;
  useEffect(() => {
    const el = scroller.current;
    if (panel && el && newest) el.scrollTop = el.scrollHeight;
  }, [panel, newest]);

  const send = (body: string, restore: () => void) =>
    add.mutate(
      { body },
      {
        onError: (error) => {
          restore();
          toast.error(showcaseActionMessage(error, 'comment'));
        },
      },
    );

  // The same change the edit form's switch makes. Every showcase query is
  // refreshed by it, this thread's among them, which is what brings the box
  // back.
  const turnOn = () =>
    update.mutate(
      { id: showcaseId, body: { allowComments: true } },
      {
        onError: (error) =>
          toast.error("Couldn't change that", {
            description: showcaseActionMessage(error, 'takedown'),
          }),
      },
    );

  const heading = count === 1 ? '1 comment' : count > 0 ? `${count} comments` : 'Comments';
  // The owner still sees the thread with comments off — the server sends it
  // to them so they can keep track of it and remove from it.
  const shut = !allowed && !isOwner;
  const failed = loadFailed && comments.length === 0;

  /*
   * What the owner is told while their post takes no comments, with the way
   * back. A dialog pins it above the comments: inside a list that keeps to
   * its newest end it would be scrolled out of sight on arrival.
   */
  const offNotice = !allowed && isOwner && !isLoading && !failed && (
    <div className={cn('flex flex-col gap-2.5 rounded-2xl bg-muted p-3.5', panel && 'mx-4 mt-3')}>
      <div className="flex gap-2.5">
        <MessageCircleOff
          aria-hidden
          className="mt-px size-[18px] shrink-0 text-secondary-foreground"
        />
        <p className="min-w-0 flex-1 text-sm leading-5 text-secondary-foreground">
          <span className="font-semibold text-foreground">Comments are off.</span> Nobody else
          sees the thread, and nothing new can be added. Nothing said was deleted.
        </p>
      </div>
      <Button
        variant="outline"
        size="lg"
        className="self-start rounded-[10px] px-3.5 font-semibold"
        onClick={turnOn}
        disabled={update.isPending}
      >
        {update.isPending && <Loader2 className="animate-spin" />}
        Turn comments on
      </Button>
    </div>
  );

  const thread = shut ? (
    <Quiet icon={MessageCircleOff} className={cn(panel && 'my-auto')}>
      <p className="text-sm text-muted-foreground">Comments are off for this post.</p>
    </Quiet>
  ) : isLoading ? (
    <div className="grid place-items-center py-6 text-muted-foreground">
      <Loader2 className="size-5 animate-spin" />
    </div>
  ) : failed ? (
    <ErrorState message="Couldn't load the comments." onRetry={() => void refetch()} />
  ) : (
    <>
      {!panel && offNotice}
      {hasEarlier && (
        <button
          type="button"
          disabled={loadingEarlier}
          onClick={() => void loadEarlier()}
          className="self-start rounded text-[13px] font-semibold text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
        >
          {loadingEarlier
            ? 'Loading…'
            : earlier > 0
              ? `View ${earlier.toLocaleString()} earlier ${earlier === 1 ? 'comment' : 'comments'}`
              : 'View earlier comments'}
        </button>
      )}

      {comments.length > 0 ? (
        <CommentList
          showcaseId={showcaseId}
          comments={comments}
          userId={userId}
          makerId={maker}
          canReply={allowed}
        />
      ) : allowed ? (
        <Quiet icon={MessageCircle} className={cn(panel && 'my-auto')}>
          <p className="text-[15px] font-bold leading-5">Nothing said yet</p>
          <p className="text-sm text-muted-foreground">
            If the note taught you something, that is worth saying.
          </p>
        </Quiet>
      ) : (
        <p className="text-sm text-muted-foreground">
          Nothing was said before you turned them off.
        </p>
      )}
    </>
  );

  // Not drawn at all while commenting is off, for the owner too: nothing new
  // can be added then, by anyone.
  const composer = !shut && !isLoading && !failed && allowed && (
    <CommentBox
      className={cn(panel && 'border-t border-border px-4 py-3')}
      autoFocus={autoFocus}
      pending={add.isPending}
      onSend={send}
    />
  );

  return (
    <section
      id={panel ? undefined : 'comments'}
      aria-labelledby={panel ? undefined : 'comments-heading'}
      aria-label={panel ? heading : undefined}
      className={
        panel
          ? 'flex min-h-0 flex-1 flex-col'
          : 'flex scroll-mt-24 flex-col gap-4 border-t border-border pt-4'
      }
    >
      {!panel && (
        <h2 id="comments-heading" className="text-base font-bold">
          Comments
          {count > 0 && (
            <span className="font-medium text-muted-foreground"> {count.toLocaleString()}</span>
          )}
        </h2>
      )}

      {panel && offNotice}
      <div
        ref={scroller}
        className={cn(
          'flex flex-col gap-4',
          panel && 'min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4',
        )}
      >
        {thread}
      </div>
      {composer}
    </section>
  );
}

/** A thread with nothing in it to read: an icon over a line or two saying why. */
function Quiet({
  icon: Icon,
  className,
  children,
}: {
  icon: typeof MessageCircle;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn('flex flex-col items-center gap-1 px-5 py-6 text-center', className)}>
      <span className="mb-2 grid size-12 place-items-center rounded-2xl bg-muted">
        <Icon aria-hidden className="size-[22px] text-secondary-foreground" />
      </span>
      {children}
    </div>
  );
}
