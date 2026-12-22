'use client';

import {
  useId,
  useMemo,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
} from 'react';
import Link from 'next/link';
import { Copy, Ellipsis, Heart, Loader2, Send, Trash2, UserRound, X } from 'lucide-react';
import { toast } from 'sonner';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Pill } from '@/components/kit';
import { useAuth } from '@/hooks/useAuth';
import { useCommentActions, useCommentLike } from '@/hooks/useShowcases';
import { commentsWithAnswers, type Comment } from '@/api';
import { cn } from '@/lib/utils';
import { showcaseActionMessage } from './action-message';
import { copyText } from './copy-text';
import { postedAgo, shortCount } from './posted-time';

/*
 * What a conversation under a post is made of, wherever it is drawn: open
 * under a card in the feed, in the comments window, and on a post's own page.
 */

/** Matches the server's limit on a comment. */
const COMMENT_LIMIT = 1000;
/** From here the box says how much room is left. */
const LIMIT_IN_SIGHT = 900;
/** Past this many answers, the older ones fold away until they are asked for. */
const ANSWERS_SHOWN = 3;

/** Drawn on the tap; it has no id the server knows until the answer comes. */
const isSending = (comment: Comment) => comment.id.startsWith('sending-');

export function PersonAvatar({
  name,
  url,
  className,
}: {
  name: string;
  url: string | null | undefined;
  className?: string;
}) {
  return (
    <Avatar className={cn('size-8', className)}>
      {url && <AvatarImage src={url} alt="" />}
      <AvatarFallback className="bg-primary/15 text-xs font-bold text-primary">
        {name.charAt(0).toUpperCase()}
      </AvatarFallback>
    </Avatar>
  );
}

interface Replying {
  /** The conversation being answered. */
  threadId: string;
  /** Whom the box says it is to. */
  to: string;
  /** What was written, when sending it failed. */
  draft?: string;
}

/**
 * The comments, each with the answers to it under it: who said it, whether
 * they made the post, a like, a reply, and what may be done with it.
 */
export function CommentList({
  showcaseId,
  comments,
  userId,
  makerId,
  canReply,
}: {
  showcaseId: string;
  comments: Comment[];
  /** The signed-in person, to tell their own comments from anybody else's. */
  userId: string | undefined;
  /** Who made the post, so their own comments can say "Maker". */
  makerId: string | null | undefined;
  /** False while the post takes no comments. */
  canReply: boolean;
}) {
  const threads = useMemo(() => commentsWithAnswers(comments), [comments]);
  const { add, remove } = useCommentActions(showcaseId);
  const like = useCommentLike(showcaseId);
  const [replying, setReplying] = useState<Replying | null>(null);
  const [removing, setRemoving] = useState<{ id: string; mine: boolean; answers: number } | null>(
    null,
  );

  const reply = (to: Replying, body: string) => {
    setReplying(null);
    add.mutate(
      { body, parentId: to.threadId },
      {
        onError: (error) => {
          // Back as it was, words and all.
          setReplying({ ...to, draft: body });
          toast.error(showcaseActionMessage(error, 'comment'));
        },
      },
    );
  };

  const confirmRemove = () => {
    if (!removing) return;
    const { id } = removing;
    setRemoving(null);
    remove.mutate(id, {
      onError: (error) => toast.error(showcaseActionMessage(error, 'uncomment')),
    });
  };

  const row = (comment: Comment, threadId: string, answers: number) => {
    const mine = comment.author.id === userId;
    return (
      <CommentRow
        comment={comment}
        answer={comment.id !== threadId}
        byMaker={Boolean(makerId) && comment.author.id === makerId}
        mine={mine}
        onLike={(liked) =>
          like.mutate(
            { commentId: comment.id, liked },
            { onError: (error) => toast.error(showcaseActionMessage(error, 'commentLike')) },
          )
        }
        onReply={
          canReply
            ? () => setReplying({ threadId, to: mine ? 'yourself' : comment.author.displayName })
            : undefined
        }
        onRemove={() => setRemoving({ id: comment.id, mine, answers })}
      />
    );
  };

  return (
    <>
      <ul className="flex flex-col gap-3">
        {threads.map(({ comment, answers }) => {
          // An answer whose comment is further back than what is loaded
          // stands on its own here, but is still part of that conversation.
          const threadId = comment.parentId ?? comment.id;
          return (
            <li key={comment.id} className="flex flex-col gap-3">
              {row(comment, threadId, answers.length)}
              {answers.length > 0 && (
                <Answers answers={answers} draw={(answer) => row(answer, threadId, 0)} />
              )}
              {replying?.threadId === threadId && (
                <CommentBox
                  key={replying.to}
                  className="pl-[42px]"
                  small
                  autoFocus
                  initial={replying.draft}
                  placeholder={`Reply to ${replying.to}…`}
                  label={`Reply to ${replying.to}`}
                  pending={add.isPending}
                  onCancel={() => setReplying(null)}
                  onSend={(body) => reply(replying, body)}
                />
              )}
            </li>
          );
        })}
      </ul>

      <AlertDialog open={removing !== null} onOpenChange={(open) => !open && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {removing?.mine ? 'Delete your comment?' : 'Remove this comment?'}
            </AlertDialogTitle>
            {removing && (!removing.mine || removing.answers > 0) && (
              <AlertDialogDescription>
                {removing.answers === 1 && 'The reply to it goes too. '}
                {removing.answers > 1 && `The ${removing.answers} replies to it go too. `}
                {!removing.mine && 'It goes from your post. They are not told.'}
              </AlertDialogDescription>
            )}
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={confirmRemove}>
              {removing?.mine ? 'Delete' : 'Remove'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/** The answers to a comment, the older ones folded when there are many. */
function Answers({
  answers,
  draw,
}: {
  answers: Comment[];
  draw: (answer: Comment) => ReactNode;
}) {
  const [all, setAll] = useState(false);
  const folded = all ? 0 : Math.max(0, answers.length - ANSWERS_SHOWN);
  return (
    <ul className="flex flex-col gap-3 pl-[42px]">
      {folded > 0 && (
        <li>
          <button
            type="button"
            onClick={() => setAll(true)}
            className="rounded text-[13px] font-semibold text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            View {folded} earlier {folded === 1 ? 'reply' : 'replies'}
          </button>
        </li>
      )}
      {answers.slice(folded).map((answer) => (
        <li key={answer.id}>{draw(answer)}</li>
      ))}
    </ul>
  );
}

/**
 * One comment: the words in a bubble, and under it when, Reply, and a heart
 * with how many. The "⋯" waits until the row is pointed at or tabbed to, and
 * is always there on a touch screen, which can do neither.
 */
function CommentRow({
  comment,
  answer,
  byMaker,
  mine,
  onLike,
  onReply,
  onRemove,
}: {
  comment: Comment;
  answer: boolean;
  byMaker: boolean;
  mine: boolean;
  onLike: (liked: boolean) => void;
  onReply?: () => void;
  onRemove: () => void;
}) {
  const { author } = comment;
  const sending = isSending(comment);
  const ago = postedAgo(comment.createdAt);
  const profileHref = author.handle ? `/u/${author.handle}` : null;
  const liked = comment.likedByMe ?? false;
  const likes = comment.likeCount ?? 0;
  // Absent from an API that has no such thing, where a heart would do nothing.
  const likable = comment.likeCount !== undefined && !sending;
  const avatar = (
    <PersonAvatar
      name={author.displayName}
      url={author.avatarUrl}
      className={answer ? 'size-[26px]' : undefined}
    />
  );

  const copy = () =>
    void copyText(comment.body).then((copied) => {
      if (copied) toast.success('Copied');
      else toast.error("Couldn't copy that.");
    });

  return (
    <div className="group/comment flex gap-2.5">
      {profileHref ? (
        <Link
          href={profileHref}
          aria-label={`${author.displayName}'s profile`}
          className="shrink-0 self-start rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {avatar}
        </Link>
      ) : (
        avatar
      )}
      <div className="flex min-w-0 flex-1 flex-col items-start">
        <div className="flex max-w-full items-center gap-1">
          <div className="min-w-0 rounded-2xl bg-muted px-[13px] py-2 text-sm leading-5">
            <div className="flex min-w-0 items-center gap-1.5">
              {profileHref ? (
                <Link href={profileHref} className="min-w-0 truncate font-semibold hover:underline">
                  {author.displayName}
                </Link>
              ) : (
                <span className="min-w-0 truncate font-semibold">{author.displayName}</span>
              )}
              {byMaker && (
                <Pill tone="warm" className="py-0">
                  Maker
                </Pill>
              )}
            </div>
            <p className="whitespace-pre-line break-words">{comment.body}</p>
          </div>
          {!sending && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Options for ${author.displayName}'s comment`}
                  className="shrink-0 rounded-full text-muted-foreground opacity-0 transition-opacity focus-visible:opacity-100 group-focus-within/comment:opacity-100 group-hover/comment:opacity-100 data-[state=open]:opacity-100 pointer-coarse:opacity-100"
                >
                  <Ellipsis className="size-[15px]" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-48">
                <DropdownMenuItem onSelect={copy}>
                  <Copy />
                  Copy the words
                </DropdownMenuItem>
                {profileHref && (
                  <DropdownMenuItem asChild>
                    <Link href={profileHref}>
                      <UserRound />
                      View {author.displayName}&rsquo;s profile
                    </Link>
                  </DropdownMenuItem>
                )}
                {comment.canRemove && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem variant="destructive" onSelect={onRemove}>
                      <Trash2 />
                      {mine ? 'Delete your comment' : 'Remove from your post'}
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
        <div className="flex h-6 items-center gap-3.5 px-[13px] text-xs text-muted-foreground">
          {sending ? (
            <span>Sending…</span>
          ) : (
            ago.short && (
              <time dateTime={comment.createdAt} suppressHydrationWarning>
                {/* "Just now" is a post's; in a thread the short word sits
                    better with "2h" and "3d". */}
                <span aria-hidden>{ago.short === 'Just now' ? 'now' : ago.short}</span>
                <span className="sr-only">{ago.label}</span>
              </time>
            )
          )}
          {onReply && !sending && (
            <button
              type="button"
              onClick={onReply}
              className="h-6 rounded font-semibold outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              Reply
              <span className="sr-only"> to {author.displayName}</span>
            </button>
          )}
          {likable && (
            <button
              type="button"
              onClick={() => onLike(!liked)}
              aria-pressed={liked}
              aria-label={
                likes > 0
                  ? `Like this comment. ${likes} ${likes === 1 ? 'like' : 'likes'}.`
                  : 'Like this comment'
              }
              className="-mx-1.5 flex h-6 items-center gap-1 rounded px-1.5 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Heart
                aria-hidden
                className={cn(
                  'size-3 transition-transform motion-safe:active:scale-90',
                  liked && 'fill-current text-destructive',
                )}
              />
              {likes > 0 && <span className="tabular-nums">{shortCount(likes)}</span>}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * The box to say something in, with your own face beside it. Enter sends and
 * Shift+Enter starts a line, as in a chat; on a touch keyboard, which has no
 * Shift+Enter, Enter starts a line and the button sends.
 */
export function CommentBox({
  onSend,
  onCancel,
  pending,
  initial = '',
  placeholder = 'Write a comment…',
  label = 'Write a comment',
  autoFocus = false,
  small = false,
  boxRef,
  className,
}: {
  /**
   * What was written. `restore` puts it back in the box, for a send that
   * failed: words somebody has to write again from memory are lost words.
   */
  onSend: (body: string, restore: () => void) => void;
  /** Offers to close the box, and closes it on Escape: a reply not wanted after all. */
  onCancel?: () => void;
  pending: boolean;
  initial?: string;
  placeholder?: string;
  label?: string;
  autoFocus?: boolean;
  small?: boolean;
  boxRef?: Ref<HTMLTextAreaElement>;
  className?: string;
}) {
  const { profile, user } = useAuth();
  const [draft, setDraft] = useState(initial);
  const hint = useId();
  const myName = profile?.displayName?.trim() || user?.email || '';
  const written = Boolean(draft.trim());

  const send = () => {
    const body = draft.trim();
    if (!body || pending) return;
    setDraft('');
    // Only into an empty box: they may have started on something else.
    onSend(body, () => setDraft((now) => now || body));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Escape' && onCancel && !written) {
      event.stopPropagation();
      onCancel();
      return;
    }
    // Enter while choosing a word from an input method picks the word.
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
    const touch = window.matchMedia('(pointer: coarse)').matches;
    if (event.metaKey || event.ctrlKey || (!event.shiftKey && !touch)) {
      event.preventDefault();
      send();
    }
  };

  return (
    <form
      className={cn('flex min-w-0 items-end gap-2.5', className)}
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      {/* Lined up with a one-line box, and staying at the foot of a tall one. */}
      <PersonAvatar
        name={myName}
        url={profile?.avatarUrl}
        className={small ? 'mb-1.5 size-[26px]' : 'mb-[3px]'}
      />
      <label className="flex min-h-[38px] min-w-0 flex-1 cursor-text items-end gap-1 rounded-[19px] bg-muted pl-3.5 pr-1 ring-1 ring-inset ring-transparent transition-shadow focus-within:ring-2 focus-within:ring-ring/60">
        <textarea
          ref={boxRef}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={onKeyDown}
          placeholder={placeholder}
          aria-label={label}
          aria-describedby={draft.length >= LIMIT_IN_SIGHT ? hint : undefined}
          maxLength={COMMENT_LIMIT}
          autoFocus={autoFocus}
          rows={1}
          className="field-sizing-content max-h-40 min-w-0 flex-1 resize-none bg-transparent py-[9px] text-sm leading-5 text-foreground outline-none placeholder:text-muted-foreground"
        />
        {draft.length >= LIMIT_IN_SIGHT && (
          <span
            id={hint}
            className="shrink-0 pb-[11px] text-xs leading-4 tabular-nums text-muted-foreground"
          >
            {COMMENT_LIMIT - draft.length} left
          </span>
        )}
        {(written || pending) && (
          <button
            type="submit"
            disabled={!written || pending}
            aria-label="Post this comment"
            // Dark, never terracotta: the page's one filled button is not
            // this one.
            className="mb-[3px] grid size-8 shrink-0 place-items-center rounded-full bg-foreground text-background outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring disabled:bg-transparent disabled:text-muted-foreground"
          >
            {pending ? (
              <Loader2 className="size-[15px] animate-spin" />
            ) : (
              <Send className="size-[15px]" />
            )}
          </button>
        )}
        {onCancel && !written && !pending && (
          <button
            type="button"
            onClick={onCancel}
            aria-label="Don't reply"
            className="mb-[3px] grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            <X className="size-[15px]" />
          </button>
        )}
      </label>
    </form>
  );
}
