import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  Text,
  TextInput,
  View,
} from 'react-native';
import { router } from 'expo-router';
import {
  ArrowUpIcon,
  MessageCircleIcon,
  MessageCircleOffIcon,
  XIcon,
} from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { EmptyState } from '@/components/EmptyState';
import { usePlaceholderColor } from '@/components/Form';
import { LoadFailed } from '@/components/LoadFailed';
import { CommentMenuSheet } from '@/components/comments/CommentMenuSheet';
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
import { PALETTES } from '@/theme';

for (const Icon of [ArrowUpIcon, MessageCircleIcon, MessageCircleOffIcon, XIcon]) {
  cssInterop(Icon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
}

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
    <View className="px-5 pt-6">
      <Text
        accessibilityRole="header"
        accessibilityLabel={count === 1 ? '1 comment' : count > 0 ? `${count} comments` : 'Comments'}
        className="text-foreground text-heading leading-6 font-bold"
      >
        Comments
        {count > 0 ? <Text className="text-muted-foreground font-medium">{` ${count}`}</Text> : null}
      </Text>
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
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const { comments, allowed, isLoading, loadFailed } = useComments(showcaseId);
  const { update } = useShowcaseActions();

  if (allowed || !isOwner || isLoading || (loadFailed && comments.length === 0)) return null;

  // The same change the edit form's switch makes. Every showcase query is
  // refreshed by it, this thread's among them, which is what brings the box
  // back.
  const turnOn = () =>
    update.mutate(
      { id: showcaseId, body: { allowComments: true } },
      {
        onError: (error) =>
          Alert.alert("Couldn't change that", profileActionMessage(error, 'setting')),
      },
    );

  return (
    <View className={`rounded-2xl bg-muted p-3.5 gap-2.5 ${className}`}>
      <View className="flex-row gap-2.5">
        <MessageCircleOffIcon size={18} className="text-secondary-foreground mt-0.5" />
        <Text className="flex-1 text-secondary-foreground text-body leading-[22px]">
          <Text className="text-foreground font-semibold">Comments are off.</Text> Nobody else
          sees the thread, and nothing new can be added. Nothing said was deleted.
        </Text>
      </View>
      <Pressable
        onPress={turnOn}
        disabled={update.isPending}
        accessibilityRole="button"
        accessibilityState={{ busy: update.isPending, disabled: update.isPending }}
        className="h-11 rounded-[14px] bg-card items-center justify-center active:opacity-60"
      >
        {update.isPending ? (
          <ActivityIndicator size="small" color={palette.primary} />
        ) : (
          <Text className="text-foreground text-body leading-5 font-semibold">
            Turn comments on
          </Text>
        )}
      </Pressable>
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
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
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
  // What to do once the menu has gone: a profile opened while it was still
  // leaving would have the sheet behind it closing with a sheet still on it.
  const afterMenu = useRef<(() => void) | null>(null);

  const maker = makerId ?? (isOwner ? user?.id : undefined);

  const removeComment = (comment: Comment) => {
    setMenuFor(null);
    // Nothing left to answer.
    if (replying && (replying.threadId === comment.id || replying.commentId === comment.id)) {
      onReplying(null);
    }
    remove.mutate(comment.id, {
      onError: (error) =>
        Alert.alert("Couldn't remove it", profileActionMessage(error, 'unshowcase')),
    });
  };

  const openProfile = (handle: string) => {
    if (onOpenProfile) onOpenProfile(handle);
    else router.push(`/u/${handle}`);
  };

  const row = (comment: Comment, answers: number) => (
    <CommentRow
      comment={comment}
      byMaker={Boolean(maker) && comment.author.id === maker}
      answering={replying?.commentId === comment.id}
      onOpenProfile={openProfile}
      onLike={(liked) => like.mutate({ commentId: comment.id, liked })}
      onReply={allowed ? () => onReplying(replyingTo(comment, user?.id)) : undefined}
      onMenu={() => setMenuFor({ comment, answers })}
    />
  );

  // The owner still sees the thread with comments off — the server sends it
  // to them so they can keep track of it and remove from it — and it was
  // hidden from them along with everyone else.
  if (!allowed && !isOwner) {
    return (
      <View className="grow items-center justify-center px-5 py-10 gap-1.5">
        <View className="w-12 h-12 rounded-2xl bg-muted items-center justify-center mb-1.5">
          <MessageCircleOffIcon size={22} className="text-secondary-foreground" />
        </View>
        <Text className="text-muted-foreground text-body leading-[22px] text-center">
          Comments are off for this post.
        </Text>
      </View>
    );
  }
  if (isLoading) {
    return (
      <View className="py-6 items-center">
        <ActivityIndicator color={palette.primary} />
      </View>
    );
  }
  if (loadFailed && comments.length === 0) {
    return (
      <View className="mt-3">
        <LoadFailed what="the comments" onRetry={() => refetch()} compact />
      </View>
    );
  }

  return (
    <>
      {!hideOffNotice && (
        <CommentsOffNotice showcaseId={showcaseId} isOwner={isOwner} className="mt-3" />
      )}
      {hasEarlier && (
        <Pressable
          onPress={() => {
            onEarlier?.();
            void loadEarlier();
          }}
          disabled={loadingEarlier}
          accessibilityRole="button"
          className="mt-1 min-h-[44px] self-start justify-center active:opacity-60"
        >
          {loadingEarlier ? (
            <ActivityIndicator size="small" color={palette.primary} />
          ) : (
            <Text className="text-primary text-body leading-5 font-semibold">
              View earlier comments
            </Text>
          )}
        </Pressable>
      )}
      {comments.length === 0 ? (
        allowed ? (
          <View className="grow justify-center">
            <EmptyState
              icon={MessageCircleIcon}
              title="Nothing said yet"
              body="If the note taught you something, that is worth saying."
            />
          </View>
        ) : (
          <Text className="text-muted-foreground text-body leading-[22px] mt-3">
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
        answers={menuFor?.answers}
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
        onRemove={removeComment}
      />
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
        <Pressable
          onPress={() => setAll(true)}
          accessibilityRole="button"
          hitSlop={{ top: 12, bottom: 12 }}
          className="self-start active:opacity-60"
        >
          <Text className="text-muted-foreground text-meta font-semibold">
            View {folded} earlier {folded === 1 ? 'reply' : 'replies'}
          </Text>
        </Pressable>
      ) : null}
      {answers.slice(folded).map((answer) => (
        <View key={answer.id}>{draw(answer)}</View>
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
  const me = useMe();
  const { allowed, isLoading, loadFailed, comments } = useComments(showcaseId);
  const { add } = useCommentActions(showcaseId);
  const input = useRef<TextInput>(null);
  const [draft, setDraft] = useState('');
  const [focused, setFocused] = useState(false);
  const latestDraft = useRef(draft);
  latestDraft.current = draft;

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
    onReplying(null);
    onSent?.(answering !== null);
    // mutateAsync: a per-call callback is dropped once the sheet has closed,
    // and the failure would vanish with it.
    add.mutateAsync({ body, parentId: answering?.threadId }).catch((error: unknown) => {
      if (!latestDraft.current.trim()) {
        setDraft(body);
        onReplying(answering);
      }
      Alert.alert("Couldn't post that", profileActionMessage(error, 'comment'));
    });
  };

  if (!shown) return null;

  const ready = Boolean(draft.trim());

  return (
    <View className={className}>
      {replying ? (
        <View className="min-h-[38px] -mt-2.5 flex-row items-center">
          <Text className="flex-1 pl-1 text-secondary-foreground text-[14px] leading-5" numberOfLines={1}>
            Answering <Text className="text-foreground font-semibold">{replying.to}</Text>
          </Text>
          <Pressable
            onPress={() => onReplying(null)}
            accessibilityRole="button"
            accessibilityLabel="Stop answering"
            hitSlop={4}
            className="w-9 h-9 items-center justify-center active:opacity-60"
          >
            <XIcon size={16} className="text-secondary-foreground" />
          </Pressable>
        </View>
      ) : null}
      <View className="flex-row items-end gap-[9px]">
        {/* Lined up with a one-line box, and staying at the foot of a tall one. */}
        <View className="mb-1">
          <PersonFace name={me.name} url={me.avatarUrl} size={32} />
        </View>
        <TextInput
          ref={input}
          value={draft}
          onChangeText={setDraft}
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
          className="flex-1 bg-muted rounded-[20px] px-[15px] py-2.5 min-h-10 max-h-32 text-foreground text-body leading-5"
          style={{ textAlignVertical: 'top' }}
        />
        {focused || ready || add.isPending ? (
          <Pressable
            onPress={send}
            disabled={!ready || add.isPending}
            accessibilityRole="button"
            accessibilityLabel={replying ? 'Post this reply' : 'Post this comment'}
            accessibilityState={{ busy: add.isPending, disabled: !ready }}
            hitSlop={2}
            className={`w-10 h-10 rounded-full items-center justify-center active:opacity-60 ${ready ? 'bg-action' : 'bg-muted'}`}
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
        <Text className="mt-2 self-end pr-[49px] text-muted-foreground text-meta leading-4">
          {draft.length >= LIMIT ? '1,000' : draft.length} of 1,000
        </Text>
      ) : null}
    </View>
  );
}
