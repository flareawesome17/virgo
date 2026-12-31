import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, Text, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import {
  ArrowUpIcon,
  MessageCircleIcon,
  MessageCircleOffIcon,
  XIcon,
} from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { IconButton, TextButton } from '@/components/Button';
import { useCaret } from '@/components/caret';
import { useConfirm } from '@/components/ConfirmSheet';
import { EmptyState } from '@/components/EmptyState';
import { FormHint, FormNotice, usePlaceholderColor } from '@/components/Form';
import { LoadFailed } from '@/components/LoadFailed';
import { SectionHeading } from '@/components/SectionHeading';
import { Skeleton } from '@/components/Skeleton';
import { CommentMenuSheet } from '@/components/comments/CommentMenuSheet';
import { CommentReportSheet } from '@/components/WorkReportSheets';
import {
  ANSWER_INDENT,
  CommentRow,
  replyingTo,
  type Replying,
} from '@/components/comments/CommentRow';
import { useMe } from '@/components/feed/parts';
import { PersonFace } from '@/components/PersonFace';
import {
  useAuth,
  useCommentActions,
  useCommentLike,
  useComments,
  useShowcaseActions,
  useTheme,
} from '@/src/hooks';
import { commentsWithAnswers, type Comment } from '@/src/api';
import { profileActionMessage } from '@/src/lib/profile-media';
import { sayErrorLine } from '@/src/lib/say-error';
import { toast } from '@/src/lib/toast';
import { PALETTES } from '@/theme';

cssInterop(ArrowUpIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });

/** The most a comment can be, and where the box starts counting towards it. */
const LIMIT = 1000;
const COUNT_FROM = 800;
/** Past this many answers, the older ones fold away until they are asked for. */
const ANSWERS_SHOWN = 3;
/** The box waits this long for the sheet it is in to arrive before it takes the keyboard. */
const FOCUS_AFTER_MS = 400;

/**
 * How many comments to say there are, beside the word "Comments".
 *
 * The showcase's own count until the thread has loaded, and wherever there
 * are earlier comments still to fetch: counting only the ones loaded read 30
 * while the card said 41. Once the whole thread is in hand it is counted
 * instead, since the showcase a sheet was opened with does not hear about a
 * comment added or removed since.
 */
export function useCommentCount(showcaseId: string | undefined, total?: number): number {
  const { comments, hasEarlier, isLoading, loadFailed } = useComments(showcaseId);
  if (isLoading || (loadFailed && comments.length === 0)) return total ?? 0;
  return hasEarlier ? Math.max(total ?? 0, comments.length) : comments.length;
}

/**
 * The conversation under a showcase, on the post's own screen.
 *
 * Oldest first, which is how a conversation reads — newest-first is for a feed,
 * where you are catching up, not for a thread, where you are following along.
 * The newest page loads, and earlier comments come in above it on request.
 *
 * Built from CommentList and CommentComposer, which the comments sheet lays
 * out differently — the list scrolling, the box pinned under it — so the two
 * places a thread is read cannot drift apart in what they allow.
 */
export function CommentThread({
  showcaseId,
  isOwner,
  makerId,
  total,
  onComposerFocus,
}: {
  showcaseId: string;
  isOwner: boolean;
  /** Who made the post, so their own comments can say "Maker". */
  makerId?: string | null;
  /**
   * How many there are in all, from the showcase. The header counted the
   * ones loaded, so it read 30 while the card said 41.
   */
  total?: number;
  /** For a parent that has to scroll the box into view above the keyboard. */
  onComposerFocus?: () => void;
}) {
  const count = useCommentCount(showcaseId, total);
  const [replying, setReplying] = useState<Replying | null>(null);

  return (
    <View className="px-5 pt-5">
      <SectionHeading
        accessibilityLabel={count === 1 ? '1 comment' : count > 0 ? `${count} comments` : undefined}
      >
        {count > 0 ? `Comments ${count}` : 'Comments'}
      </SectionHeading>
      <CommentList
        showcaseId={showcaseId}
        isOwner={isOwner}
        makerId={makerId}
        replying={replying}
        onReplying={setReplying}
      />
      <CommentComposer
        showcaseId={showcaseId}
        replying={replying}
        onReplying={setReplying}
        onFocus={onComposerFocus}
        className="mt-4"
      />
    </View>
  );
}

/**
 * What the owner is told while their post takes no comments, with the way
 * back. Nothing at all for anybody else, or while commenting is on.
 *
 * Its own piece because the sheet pins it above the scrolling thread: inside
 * a list that keeps to its newest end it would be scrolled out of sight on
 * arrival.
 */
export function CommentsOffNotice({
  showcaseId,
  isOwner,
  className = '',
}: {
  showcaseId: string;
  isOwner: boolean;
  className?: string;
}) {
  const { comments, allowed, isLoading, loadFailed } = useComments(showcaseId);
  const { update } = useShowcaseActions();

  if (allowed || !isOwner || isLoading || (loadFailed && comments.length === 0)) return null;

  // The same change the edit form's switch makes. Every showcase query is
  // refreshed by it, this thread's among them, which is what brings the box
  // back.
  const turnOn = () => {
    if (!update.isPending) update.mutate({ id: showcaseId, body: { allowComments: true } });
  };

  return (
    <View className={`gap-2 ${className}`}>
      <FormNotice
        icon={MessageCircleOffIcon}
        title="Comments are off"
        body="Nobody else sees the thread, and nothing new can be added. Nothing said was deleted."
        action={{ label: update.isPending ? 'Turning on…' : 'Turn on', onPress: turnOn }}
      />
      {update.isError ? (
        <FormHint wrong>{sayErrorLine(update.error, 'Couldn’t turn comments on')}</FormHint>
      ) : null}
    </View>
  );
}

/**
 * The comments themselves, each with the answers to it under it, and "View
 * earlier comments" above them.
 *
 * `onOpenProfile` is for a list inside a sheet: a push from there would land
 * under the sheet, so the sheet closes first and then goes. Without it, a
 * commenter's picture opens their profile directly.
 */
export function CommentList({
  showcaseId,
  isOwner,
  makerId,
  replying,
  onReplying,
  onOpenProfile,
  onEarlier,
  hideOffNotice = false,
}: {
  showcaseId: string;
  isOwner: boolean;
  /**
   * Who made the post, so their own comments can say "Maker". Without it the
   * owner's are still marked on their own post, where the maker is known to
   * be whoever is looking.
   */
  makerId?: string | null;
  /** The comment being answered, kept by whoever draws the box as well. */
  replying: Replying | null;
  onReplying: (next: Replying | null) => void;
  onOpenProfile?: (handle: string) => void;
  /** Before earlier comments are asked for, for a list that follows the newest. */
  onEarlier?: () => void;
  /** For a parent that draws CommentsOffNotice itself, outside what scrolls. */
  hideOffNotice?: boolean;
}) {
  const { user } = useAuth();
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
  const { remove } = useCommentActions(showcaseId);
  const like = useCommentLike(showcaseId);
  const threads = useMemo(() => commentsWithAnswers(comments), [comments]);
  const [menuFor, setMenuFor] = useState<{ comment: Comment; answers: number } | null>(null);
  // Said under the comment it is about, not in a toast: on Android a toast is
  // drawn behind the sheet this list is usually in.
  const [failed, setFailed] = useState<{ id: string; line: string } | null>(null);
  // What to do once the menu has gone: a profile opened while it was still
  // leaving would have the sheet behind it closing with a sheet still on it.
  const afterMenu = useRef<(() => void) | null>(null);

  const confirm = useConfirm();
  const [reporting, setReporting] = useState<Comment | null>(null);

  const maker = makerId ?? (isOwner ? user?.id : undefined);

  /** Asked first: the answers under a comment go with it, and nothing brings them back. */
  const removeComment = (comment: Comment, answers: number) => {
    const mine = comment.author.id === user?.id;
    const first = comment.author.displayName.trim().split(/\s+/)[0] || 'They';
    afterMenu.current = () =>
      confirm.ask({
        title: mine ? 'Delete your comment?' : 'Remove this comment?',
        message: [
          answers === 0 ? null : answers === 1 ? 'The reply to it goes too.' : `The ${answers} replies to it go too.`,
          mine ? 'It can’t be brought back.' : `It can’t be brought back. ${first} isn’t told.`,
        ]
          .filter(Boolean)
          .join(' '),
        confirmLabel: mine ? 'Delete' : 'Remove',
        busyLabel: mine ? 'Deleting…' : 'Removing…',
        onConfirm: async () => {
          await remove.mutateAsync(comment.id);
          // Nothing left to answer.
          if (replying && (replying.threadId === comment.id || replying.commentId === comment.id)) {
            onReplying(null);
          }
        },
      });
    setFailed(null);
    setMenuFor(null);
  };

  const likeComment = (comment: Comment, liked: boolean) => {
    setFailed(null);
    like
      .mutateAsync({ commentId: comment.id, liked })
      .catch((error: unknown) =>
        setFailed({
          id: comment.id,
          line: sayErrorLine(error, liked ? 'Couldn’t like it' : 'Couldn’t unlike it'),
        }),
      );
  };

  const openProfile = (handle: string) => {
    if (onOpenProfile) onOpenProfile(handle);
    else router.push(`/u/${handle}`);
  };

  const row = (comment: Comment, answers: number) => (
    <View>
      <CommentRow
        comment={comment}
        byMaker={Boolean(maker) && comment.author.id === maker}
        answering={replying?.commentId === comment.id}
        onOpenProfile={openProfile}
        onLike={(liked) => likeComment(comment, liked)}
        onReply={allowed ? () => onReplying(replyingTo(comment, user?.id)) : undefined}
        onMenu={() => setMenuFor({ comment, answers })}
      />
      {failed?.id === comment.id ? (
        <View className="pt-2" style={{ paddingLeft: ANSWER_INDENT }}>
          <FormHint wrong>{failed.line}</FormHint>
        </View>
      ) : null}
    </View>
  );

  // The owner still sees the thread with comments off — the server sends it
  // to them so they can keep track of it and remove from it — and it was
  // hidden from them along with everyone else.
  if (!allowed && !isOwner) {
    return (
      <View className="grow justify-center">
        <EmptyState icon={MessageCircleOffIcon} title="Comments are off for this post" compact />
      </View>
    );
  }
  if (isLoading) return <CommentsLoading />;
  if (loadFailed && comments.length === 0) {
    return <LoadFailed what="the comments" onRetry={() => refetch()} compact />;
  }

  return (
    <>
      {!hideOffNotice && (
        <CommentsOffNotice showcaseId={showcaseId} isOwner={isOwner} className="mt-3" />
      )}
      {hasEarlier && (
        <TextButton
          label="View earlier comments"
          busy={loadingEarlier && 'Loading…'}
          onPress={() => {
            onEarlier?.();
            void loadEarlier();
          }}
          className="mt-1 self-start"
        />
      )}
      {comments.length === 0 ? (
        allowed ? (
          <View className="grow justify-center">
            <EmptyState
              icon={MessageCircleIcon}
              title="Nothing said yet"
              body="If the note taught you something, that is worth saying."
              compact
            />
          </View>
        ) : (
          <Text className="text-muted-foreground text-body mt-3">
            Nothing was said before you turned them off.
          </Text>
        )
      ) : (
        // Dimmed while commenting is off: the thread is kept, not live. The
        // owner can still take a comment out of it.
        <View className="mt-1.5 gap-3.5" style={allowed ? undefined : { opacity: 0.55 }}>
          {threads.map(({ comment, answers }) => (
            <View key={comment.id} className="gap-3.5">
              {row(comment, answers.length)}
              {answers.length > 0 ? <Answers answers={answers} draw={(answer) => row(answer, 0)} /> : null}
            </View>
          ))}
        </View>
      )}
      <CommentMenuSheet
        comment={menuFor?.comment ?? null}
        mine={menuFor?.comment.author.id === user?.id}
        onClose={() => setMenuFor(null)}
        onClosed={() => {
          const run = afterMenu.current;
          afterMenu.current = null;
          run?.();
        }}
        onViewProfile={(handle) => {
          afterMenu.current = () => openProfile(handle);
          setMenuFor(null);
        }}
        onReport={(comment) => {
          afterMenu.current = () => setReporting(comment);
          setMenuFor(null);
        }}
        onRemove={(comment) => removeComment(comment, menuFor?.answers ?? 0)}
      />
      <CommentReportSheet
        showcaseId={showcaseId}
        comment={reporting}
        onClose={() => setReporting(null)}
      />
      {confirm.element}
    </>
  );
}

/** The answers to a comment, the older ones folded when there are many. */
function Answers({ answers, draw }: { answers: Comment[]; draw: (answer: Comment) => ReactNode }) {
  const [all, setAll] = useState(false);
  const folded = all ? 0 : Math.max(0, answers.length - ANSWERS_SHOWN);
  return (
    <View className="gap-3.5" style={{ paddingLeft: ANSWER_INDENT }}>
      {folded > 0 ? (
        // 44 to the finger, without the room it takes showing in the thread.
        <TextButton
          small
          tone="quiet"
          label={`View ${folded} earlier ${folded === 1 ? 'reply' : 'replies'}`}
          onPress={() => setAll(true)}
          className="-my-3 self-start"
        />
      ) : null}
      {answers.slice(folded).map((answer) => (
        <View key={answer.id}>{draw(answer)}</View>
      ))}
    </View>
  );
}

/** A thread in outline: a face and a bubble, three times. */
function CommentsLoading() {
  return (
    <View
      className="mt-3 gap-3.5"
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel="Loading the comments"
    >
      {(['72%', '54%', '64%'] as const).map((width) => (
        <View key={width} className="flex-row gap-[9px]">
          <Skeleton className="rounded-full" style={{ width: 32, height: 32 }} />
          <View className="flex-1">
            <Skeleton className="rounded-[17px]" style={{ width, height: 52 }} />
          </View>
        </View>
      ))}
    </View>
  );
}

/**
 * The box a comment is written in. Not drawn at all while commenting is off,
 * for the owner too: nothing new can be added then, by anyone.
 *
 * While it answers somebody, a line over it says whom, with the ✕ that makes
 * it an ordinary comment again.
 */
export function CommentComposer({
  showcaseId,
  replying,
  onReplying,
  autoFocus = false,
  onFocus,
  onSent,
  className = '',
}: {
  showcaseId: string;
  replying: Replying | null;
  onReplying: (next: Replying | null) => void;
  /** Ready to type in as it arrives: the way here was a box to write in. */
  autoFocus?: boolean;
  onFocus?: () => void;
  /** Around the box, and gone with it when there is no box to draw. */
  className?: string;
  /** Once the comment is in the thread, for a list that should show it. */
  onSent?: (answer: boolean) => void;
}) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const placeholder = usePlaceholderColor();
  const caret = useCaret();
  const me = useMe();
  const { allowed, isLoading, loadFailed, comments } = useComments(showcaseId);
  const { add } = useCommentActions(showcaseId);
  const input = useRef<TextInput>(null);
  const [draft, setDraft] = useState('');
  const [focused, setFocused] = useState(false);
  const latestDraft = useRef(draft);
  latestDraft.current = draft;
  /** Why the last one was not posted, over the box until it is typed in or sent again. */
  const [problem, setProblem] = useState<string | null>(null);
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);

  // Hidden until the thread has said whether it takes comments, so a box is
  // not offered and then taken away; and on a thread that failed to load,
  // where the list above already says so.
  const shown = allowed && !isLoading && !(loadFailed && comments.length === 0);

  // Only the first time does it wait: a keyboard asked for while the sheet is
  // still rising is dropped on Android and fights the sheet on iOS.
  const arrived = useRef(false);
  const writing = autoFocus || replying !== null;
  useEffect(() => {
    if (!shown) return;
    const wait = arrived.current ? 0 : FOCUS_AFTER_MS;
    const timer = setTimeout(() => {
      arrived.current = true;
      if (writing) input.current?.focus();
    }, wait);
    return () => clearTimeout(timer);
  }, [shown, writing, replying]);

  const send = () => {
    const body = draft.trim();
    if (!body) return;
    const answering = replying;
    // The comment is in the thread on the tap (see useCommentActions), so the
    // box empties on the tap too. If the server refuses, the words come back
    // to the box, still an answer to whoever they answered, unless something
    // new has been typed there since: a failed send that also lost what
    // somebody wrote is the version of this people rewrite from memory.
    setDraft('');
    setProblem(null);
    onReplying(null);
    onSent?.(answering !== null);
    // mutateAsync: a per-call callback is dropped once the sheet has closed,
    // and the failure would vanish with it.
    add.mutateAsync({ body, parentId: answering?.threadId }).catch((error: unknown) => {
      if (!latestDraft.current.trim()) {
        setDraft(body);
        onReplying(answering);
      }
      const line = profileActionMessage(error, 'comment');
      // The sheet may have been closed by now, with nowhere left to say it.
      if (here.current) setProblem(line);
      else toast({ text: line, icon: 'failed' });
    });
  };

  if (!shown) return null;

  const ready = Boolean(draft.trim());

  return (
    <View className={className}>
      {replying ? (
        <View className="-mt-2.5 flex-row items-center">
          <Text className="flex-1 text-secondary-foreground text-body" numberOfLines={1}>
            Answering <Text className="text-foreground font-semibold">{replying.to}</Text>
          </Text>
          <IconButton
            icon={XIcon}
            tone="muted"
            label="Stop answering"
            onPress={() => onReplying(null)}
            className="-mr-2"
          />
        </View>
      ) : null}
      {problem ? (
        <View className="pb-2">
          <FormHint wrong>{problem}</FormHint>
        </View>
      ) : null}
      <View className="flex-row items-end gap-[9px]">
        {/* Lined up with a one-line box, and staying at the foot of a tall one. */}
        <View className="mb-1.5">
          <PersonFace name={me.name} url={me.avatarUrl} size={32} />
        </View>
        <TextInput
          {...caret}
          ref={input}
          value={draft}
          onChangeText={(next) => {
            setDraft(next);
            setProblem(null);
          }}
          placeholder={replying ? 'Write a reply…' : 'Write a comment…'}
          placeholderTextColor={placeholder}
          onFocus={() => {
            setFocused(true);
            onFocus?.();
          }}
          onBlur={() => setFocused(false)}
          multiline
          maxLength={LIMIT}
          accessibilityLabel={replying ? `Reply to ${replying.to}` : 'Write a comment'}
          className="flex-1 bg-muted rounded-[22px] px-4 py-[11px] min-h-11 max-h-32 text-foreground text-body"
          style={{ textAlignVertical: 'top' }}
        />
        {focused || ready || add.isPending ? (
          <Pressable
            onPress={send}
            disabled={!ready || add.isPending}
            accessibilityRole="button"
            accessibilityLabel={replying ? 'Post this reply' : 'Post this comment'}
            accessibilityState={{ busy: add.isPending, disabled: !ready }}
            className={`w-11 h-11 rounded-full items-center justify-center active:opacity-60 ${ready ? 'bg-action' : 'bg-muted'}`}
          >
            {add.isPending ? (
              <ActivityIndicator
                size="small"
                color={ready ? palette.actionForeground : palette.mutedForeground}
              />
            ) : (
              <ArrowUpIcon
                size={20}
                strokeWidth={2.5}
                className={ready ? 'text-action-foreground' : 'text-muted-foreground'}
              />
            )}
          </Pressable>
        ) : null}
      </View>
      {draft.length > COUNT_FROM ? (
        // Under the box's right edge, clear of the button beside it.
        <Text className="mt-2 self-end pr-[53px] text-muted-foreground text-meta">
          {draft.length >= LIMIT ? '1,000' : draft.length} of 1,000
        </Text>
      ) : null}
    </View>
  );
}
