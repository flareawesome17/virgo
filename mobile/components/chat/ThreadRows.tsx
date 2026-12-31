import { memo, useCallback, useMemo, useRef, useState, type ReactNode } from 'react';
import { View, Text, Pressable, type AccessibilityActionEvent } from 'react-native';
import {
  AlertCircleIcon,
  CheckCheckIcon,
  CheckIcon,
  ClockIcon,
  ForwardIcon,
  type LucideIcon,
} from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import {
  firstVirgoLink,
  isCardKind,
  isFilesMessage,
  isNotice,
  splitLinks,
  type ChatAttachment,
  type ConversationMessage,
  type JobAcceptedContext,
  type ReactionKey,
} from '@/src/api';
import type { OutboxItem } from '@/src/lib/outbox';
import type { UploadJob } from '@/src/lib/chat-uploads';
import { clockTime, dayLabel } from '@/src/lib/dates';
import { Image } from 'expo-image';
import { chatPhotoKey, FilesMessage } from './files/FilesMessage';
import { quoteFromBody, quoteLine } from './files/files-words';
import { JobAcceptedCard } from '@/components/JobAcceptedCard';
import { PayChatCard } from '@/components/money/PayChatCard';
import { PALETTES } from '@/theme';
import { isCentredCard } from './cards/card-icons';
import type { ChatPeople } from './cards/card-words';
import { CARD_WIDTH, cardEdge, useCardWidth } from './cards/CardFrame';
import { ChatCard } from './cards/ChatCard';
import type { HeldRect } from './HoldOverlay';
import { BUBBLE_PAD, BUBBLE_SHARE, LinkPreviewCard } from './LinkPreviewCard';
import { openChatLink } from './links';
import { NotSentFrame, notSentOutline } from './NotSent';
import { ReactionPills } from './ReactionPills';
import { ChatAvatar } from './ChatAvatar';

const BUBBLE_MAX = `${BUBBLE_SHARE * 100}%` as const;

for (const Icon of [AlertCircleIcon, CheckCheckIcon, CheckIcon, ClockIcon, ForwardIcon]) {
  cssInterop(Icon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
}

/**
 * How far one of your own messages has got.
 *
 * `failed` and `sending` live only on the device; the rest are derived from
 * what the other participants' clients have reported back.
 */
export type Delivery = 'sending' | 'failed' | 'sent' | 'delivered' | 'read';

/**
 * What the thread's list holds, newest first.
 *
 * Day separators sit after the oldest message of their day in this order,
 * which an inverted list draws above it.
 */
export type ThreadRow =
  | {
      kind: 'message';
      key: string;
      message: ConversationMessage;
      /** In a group, the sender's name over the first of their run. */
      showName: boolean;
      /**
       * In a group, somebody else's message keeps a column on its left for
       * their photo, so a run of theirs lines up (board 300).
       */
      gutter: boolean;
      /** The photo itself, beside the last (newest) message of the run. */
      showAvatar: boolean;
      /** Your newest message: "Seen by N" goes under this one only. */
      seenLine: boolean;
    }
  | { kind: 'outgoing'; key: string; item: OutboxItem }
  // Photos, a file or a voice note of yours whose message hasn't reached the chat yet.
  | { kind: 'uploading'; key: string; upload: UploadJob }
  | { kind: 'divider'; key: string }
  | { kind: 'day'; key: string; label: string };

export function timeLabel(iso: string): string {
  return clockTime(iso);
}

/** A local calendar day, as a key. */
export function dayKey(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

/**
 * Messages, pending sends, the unread divider and a separator per day.
 *
 * Every bubble showed only a time, so a message from last month read as one
 * from this morning.
 */
export function buildThreadRows({
  messages,
  outbox,
  uploads = [],
  lastReadAt,
  meId,
  isGroup,
  markSeen = true,
}: {
  messages: readonly ConversationMessage[];
  outbox: readonly OutboxItem[];
  /** Photos and files of yours on their way: those not in the chat yet get a row. */
  uploads?: readonly UploadJob[];
  lastReadAt: string | null;
  meId: string | undefined;
  isGroup: boolean;
  /**
   * Whether your newest message gets the "Seen by" line. Off for a window
   * opened around a search match or a pin, whose newest is not the chat's.
   */
  markSeen?: boolean;
}): ThreadRow[] {
  type Entry =
    | { kind: 'message'; at: string; message: ConversationMessage }
    | { kind: 'outgoing'; at: string; item: OutboxItem }
    | { kind: 'uploading'; at: string; upload: UploadJob };

  // Not yet a message here. The socket's copy can land before the send's
  // answer does, and it carries the same client id.
  const arrived = new Set(messages.map((m) => m.client_id).filter(Boolean));
  const pendingUploads = uploads.filter((u) => !u.messageId && !arrived.has(u.clientId));

  // The queues are oldest first and always newer than anything stored.
  const queued: Entry[] = [
    ...outbox.map((item): Entry => ({ kind: 'outgoing', at: item.createdAt, item })),
    ...pendingUploads.map((upload): Entry => ({ kind: 'uploading', at: upload.createdAt, upload })),
  ].sort((a, b) => b.at.localeCompare(a.at));
  const entries: Entry[] = [
    ...queued,
    ...messages.map((message): Entry => ({ kind: 'message', at: message.created_at, message })),
  ];

  // The oldest message from someone else since you last read: the divider
  // goes above it.
  let firstUnread = -1;
  if (lastReadAt) {
    const boundary = new Date(lastReadAt).getTime();
    entries.forEach((e, i) => {
      if (
        e.kind === 'message' &&
        // A notice is never unread: the divider never sits over one.
        !isNotice(e.message) &&
        e.message.sender_id !== meId &&
        new Date(e.message.created_at).getTime() > boundary
      ) {
        firstUnread = i;
      }
    });
  }

  /*
   * Whether entry i carries on the run of the one older than it: the same
   * person, the same day, no unread divider between them, and neither a
   * centred card nor a notice in the way.
   */
  const joinsOlder = (i: number): boolean => {
    const entry = entries[i];
    const older = entries[i + 1];
    return (
      entry?.kind === 'message' &&
      older?.kind === 'message' &&
      dayKey(older.at) === dayKey(entry.at) &&
      i !== firstUnread &&
      older.message.sender_id === entry.message.sender_id &&
      !isCentredCard(older.message.kind) &&
      // After "Jo joined", Jo's first line still says who it is.
      !isNotice(older.message)
    );
  };

  // Your newest message that can be seen: not a notice, not deleted.
  let seenLineId: string | null = null;
  if (markSeen && meId) {
    for (const e of entries) {
      if (e.kind === 'message' && e.message.sender_id === meId && !isNotice(e.message) && !e.message.deleted_at) {
        seenLineId = e.message.id;
        break;
      }
    }
  }

  const now = new Date();
  const rows: ThreadRow[] = [];
  entries.forEach((entry, i) => {
    const older = entries[i + 1];
    const day = dayKey(entry.at);
    const dayEnds = !older || dayKey(older.at) !== day;

    if (entry.kind === 'outgoing') {
      rows.push({ kind: 'outgoing', key: entry.item.clientId, item: entry.item });
    } else if (entry.kind === 'uploading') {
      rows.push({ kind: 'uploading', key: `up-${entry.upload.clientId}`, upload: entry.upload });
    } else {
      const m = entry.message;
      const theirs = isGroup && m.sender_id !== meId;
      // A name over the first of a run from one person, in a group. The
      // unread divider and a new day both start a fresh run.
      const continues = joinsOlder(i);
      // A photo beside the last (newest) of the run: this one, unless the
      // message after it carries the run on as a bubble of its own.
      const newer = entries[i - 1];
      const runGoesOn =
        i > 0 &&
        joinsOlder(i - 1) &&
        newer?.kind === 'message' &&
        !isCentredCard(newer.message.kind) &&
        !isNotice(newer.message);
      const gutter = theirs && !isNotice(m) && !isCentredCard(m.kind);
      rows.push({
        kind: 'message',
        key: m.id,
        message: m,
        showName: theirs && !continues,
        gutter,
        showAvatar: gutter && !runGoesOn,
        seenLine: m.id === seenLineId,
      });
    }
    if (i === firstUnread) rows.push({ kind: 'divider', key: 'divider' });
    if (dayEnds) rows.push({ kind: 'day', key: `day-${day}`, label: dayLabel(entry.at, now) });
  });
  return rows;
}

export const DaySeparator = memo(function DaySeparator({ label }: { label: string }) {
  return (
    <View className="items-center py-2" accessibilityRole="header">
      <View className="px-3 py-1">
        <Text className="text-muted-foreground text-meta font-semibold">{label}</Text>
      </View>
    </View>
  );
});

/**
 * The chat saying who joined, left, was added or removed: a small centred
 * line, never a bubble, with no sender and nothing to hold.
 */
export const NoticeLine = memo(function NoticeLine({ body }: { body: string }) {
  return (
    <View className="items-center py-1.5">
      <View className="rounded-full bg-muted px-3 py-1" style={{ maxWidth: '88%' }}>
        <Text className="text-secondary-foreground text-meta text-center">{body}</Text>
      </View>
    </View>
  );
});

export const UnreadDivider = memo(function UnreadDivider() {
  return (
    <View className="flex-row items-center gap-3 py-1" accessibilityRole="header">
      <View className="flex-1 h-px bg-primary/40" />
      <Text className="text-primary text-meta font-semibold">New messages</Text>
      <View className="flex-1 h-px bg-primary/40" />
    </View>
  );
});

/**
 * On your own bubble, which is the action colour in either theme; so is the
 * colour drawn on it.
 */
const ON_ACTION = PALETTES.light.actionForeground;

/** The tick, clock or warning next to your own message. */
export function DeliveryMark({ state }: { state: Delivery }) {
  if (state === 'failed') return <AlertCircleIcon size={13} color={ON_ACTION} />;
  if (state === 'sending') return <ClockIcon size={12} color={`${ON_ACTION}CC`} />;
  if (state === 'sent') return <CheckIcon size={13} color={`${ON_ACTION}CC`} />;
  // Delivered and read differ by weight, not by shape — two ticks that go
  // solid, which is the convention people already read without a legend.
  return <CheckCheckIcon size={13} color={state === 'read' ? ON_ACTION : `${ON_ACTION}CC`} />;
}

const DELIVERY_WORDS: Record<Delivery, string> = {
  sending: 'Sending',
  failed: 'Not sent',
  sent: 'Sent',
  delivered: 'Delivered',
  read: 'Read',
};

/** Escapes a display name so it can go inside a RegExp. */
function escapeForRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Finds mentions in a body.
 *
 * Matched on the participants' names rather than on stored offsets: names are
 * what is actually in the text, and offsets would rot the moment anything
 * about the body changed. Built once per member list, not once per bubble per
 * render — it was the second.
 */
export function useMentionMatcher(names: readonly string[]) {
  return useMemo(() => {
    const sorted = names.filter(Boolean).slice().sort((a, b) => b.length - a.length);
    if (sorted.length === 0) return null;
    // Longest name first, so "@Ana Cruz" is not cut short by a member "@Ana".
    return {
      pattern: new RegExp(`(@(?:${sorted.map(escapeForRegex).join('|')}))`, 'g'),
      // Membership, not a second regex test: the pattern carries /g, and
      // `.test` on a global regex advances lastIndex.
      names: new Set(sorted.map((n) => `@${n}`)),
    };
  }, [names]);
}

export type MentionMatcher = ReturnType<typeof useMentionMatcher>;

/**
 * Every place a search term appears in a run of words, picked out. Matched
 * the way the server matches: the whole term, any case.
 */
function withHighlight(text: string, term: string | null | undefined, mine: boolean, key: string): ReactNode {
  if (!term) return text;
  const lower = text.toLowerCase();
  const wanted = term.toLowerCase();
  let at = lower.indexOf(wanted);
  if (at < 0) return text;
  const out: ReactNode[] = [];
  let from = 0;
  let n = 0;
  while (at >= 0) {
    if (at > from) out.push(text.slice(from, at));
    out.push(
      <Text
        key={`${key}-h${n++}`}
        // On your own bubble a pale chip with dark words: a tint of the bubble
        // colour would not read.
        className={mine ? 'bg-background text-foreground' : 'bg-warning/25 text-foreground'}
      >
        {text.slice(at, at + wanted.length)}
      </Text>,
    );
    from = at + wanted.length;
    at = lower.indexOf(wanted, from);
  }
  if (from < text.length) out.push(text.slice(from));
  return out;
}

/** The mentions in a run of words, bold — and on your own bubble, underlined. */
function withMentions(
  text: string,
  mine: boolean,
  matcher: MentionMatcher,
  key: string,
  highlight?: string | null,
) {
  if (!matcher || !text.includes('@')) {
    return <Text key={key}>{withHighlight(text, highlight, mine, key)}</Text>;
  }
  return text.split(matcher.pattern).map((part, i) =>
    matcher.names.has(part) ? (
      // Underlined on your own bubble: a lighter tint of the text did not
      // reach a readable contrast on the bubble colour.
      <Text
        key={`${key}-${i}`}
        className={mine ? 'font-bold' : 'font-bold text-primary'}
        style={mine ? { textDecorationLine: 'underline' } : undefined}
      >
        {withHighlight(part, highlight, mine, `${key}-${i}`)}
      </Text>
    ) : (
      <Text key={`${key}-${i}`}>{withHighlight(part, highlight, mine, `${key}-${i}`)}</Text>
    ),
  );
}

/**
 * A message's words: mentions in bold, links underlined and tappable.
 *
 * A Virgo link opens its own screen, anything else the in-app browser. A
 * long press on a link is a long press on the message, as anywhere else in
 * the bubble.
 */
export function MessageBody({
  body,
  mine,
  matcher,
  onLongPress,
  numberOfLines,
  inert = false,
  highlight = null,
}: {
  body: string;
  mine: boolean;
  matcher: MentionMatcher;
  onLongPress?: () => void;
  numberOfLines?: number;
  /** Drawn as links but not tappable: the copy lifted over a dimmed thread. */
  inert?: boolean;
  /** Searching this chat: every place the term appears is picked out. */
  highlight?: string | null;
}) {
  const colour = mine ? 'text-action-foreground' : 'text-foreground';
  const parts = useMemo(() => splitLinks(body), [body]);
  const hasLink = parts.some((p) => p.kind === 'link');
  if (!hasLink && (!matcher || !body.includes('@'))) {
    return (
      <Text className={`text-body ${colour}`} numberOfLines={numberOfLines}>
        {withHighlight(body, highlight, mine, 'b')}
      </Text>
    );
  }
  return (
    <Text className={`text-body ${colour}`} numberOfLines={numberOfLines}>
      {parts.map((part, i) =>
        part.kind === 'link' ? (
          <Text
            key={`l${i}`}
            onPress={inert ? undefined : () => openChatLink(part.href)}
            onLongPress={inert ? undefined : onLongPress}
            accessibilityRole={inert ? undefined : 'link'}
            className={mine ? '' : 'text-primary'}
            style={{ textDecorationLine: 'underline' }}
          >
            {withHighlight(part.text, highlight, mine, `l${i}`)}
          </Text>
        ) : (
          withMentions(part.text, mine, matcher, `t${i}`, highlight)
        ),
      )}
    </Text>
  );
}

/** A tiny copy of the first photo a reply answers, when it has one ready. */
function QuotedPhoto({ quoted, autoLoad }: { quoted: ConversationMessage | null | undefined; autoLoad: boolean }) {
  if (!quoted || quoted.deleted_at || quoted.kind !== 'photos') return null;
  const first = quoted.attachments?.find((a) => a.status === 'ready');
  if (!first) return null;
  const uri = autoLoad && first.thumbUrl ? first.thumbUrl : first.blur;
  if (!uri) return null;
  return (
    <Image
      source={uri === first.thumbUrl ? { uri, cacheKey: chatPhotoKey(first.id, 'thumb') } : { uri }}
      cachePolicy={uri === first.thumbUrl ? 'memory-disk' : 'memory'}
      contentFit="cover"
      style={{ width: 32, height: 32, borderRadius: 6 }}
      accessibilityIgnoresInvertColors
    />
  );
}

interface MessageBubbleProps {
  message: ConversationMessage;
  mine: boolean;
  showName: boolean;
  /** Only for your own messages. */
  state: Delivery;
  /** In a group, how many have read it. */
  seenBy: number;
  /** A group: your messages' time line opens who has seen it. */
  showSeenBy: boolean;
  /** Your newest message in a group: "Seen by N" under it (board 300). */
  seenLine?: boolean;
  /** Somebody else's, in a group: a column for their photo on the left. */
  gutter?: boolean;
  /** Their photo in that column: the last message of their run. */
  showAvatar?: boolean;
  /** Their photograph, from the chat's members; their initials without one. */
  avatarUrl?: string | null;
  matcher: MentionMatcher;
  isDark: boolean;
  /** With where the bubble sits on screen, so the hold can lift it in place. */
  onLongPress: (message: ConversationMessage, rect: HeldRect) => void;
  myId: string | undefined;
  /** False in a frozen thread: reactions show, and cannot be changed. */
  canReact: boolean;
  onToggleReaction: (message: ConversationMessage, reaction: ReactionKey) => void;
  onShowReactions: (message: ConversationMessage) => void;
  /** Your own message, in a group: who has seen it. */
  onShowSeenBy: (message: ConversationMessage) => void;
  /** The one the composer is changing. */
  beingEdited: boolean;
  /** Your change to it is waiting for a connection. */
  waiting: boolean;
  /** Being deleted: faded, with "Deleting…" under it, until the server answers (board 320). */
  deleting?: boolean;
  /** Whether pictures load by themselves on this connection and setting. */
  autoLoadMedia: boolean;
  /** Who is in the chat, for the words on shared cards. */
  people: ChatPeople;
  /** A short word over the foot of the thread, from a card: a failed answer. */
  notify: (words: string) => void;
  /** Searching this chat: the term, picked out wherever it appears. */
  highlight?: string | null;
  /** The search match you are on, or the pin you jumped to: ringed. */
  lit?: boolean;
  /** Your send of it from this phone, while its photos or file are still going. */
  upload?: UploadJob | null;
  isOffline?: boolean;
  /**
   * The message it answers, when that is loaded: photos and a file quote as
   * what they are ("4 photos: …"), with a tiny photo, rather than as the
   * plain line stored for older apps.
   */
  quoted?: ConversationMessage | null;
  onOpenPhoto?: (message: ConversationMessage, index: number) => void;
  onOpenFile?: (message: ConversationMessage, attachment: ChatAttachment) => void;
  /** A tap on a send of yours that is waiting or failed. */
  onSendingPress?: (upload: UploadJob) => void;
}

const noop = () => undefined;

/** The one line a reply quotes. */
function replyLineOf(message: ConversationMessage, quoted: ConversationMessage | null | undefined): string {
  if (message.reply_to_deleted) return 'Message deleted';
  if (quoted && !quoted.deleted_at) return quoteLine(quoted);
  return message.reply_to_body != null ? quoteFromBody(message.reply_to_body) : 'Message unavailable';
}

/** The photo beside somebody's run of messages in a group. */
const RUN_AVATAR = 28;

/**
 * One message.
 *
 * Memoised, with the composer's draft held elsewhere: every keystroke used to
 * re-render every visible bubble, and its mention regex with it, which is
 * what made typing lag in a long thread.
 *
 * In a group (board 300), somebody else's messages sit beside a column with
 * their 28pt photo by the last of each run, the name still over the first, so
 * people are told apart by face and not by small grey names alone; and only
 * your newest message says "Seen by N", under it, rather than every one.
 */
export const MessageBubble = memo(function MessageBubble(props: MessageBubbleProps) {
  const { message, mine, showSeenBy, seenBy, seenLine = false, gutter = false, showAvatar = false } = props;

  let node = <BubbleBody {...props} />;

  if (gutter) {
    node = (
      <View className="flex-row items-end" style={{ gap: 8 }}>
        {/* Decoration: the name over the run and each bubble's label already say who. */}
        <View style={{ width: RUN_AVATAR }} accessible={false} importantForAccessibility="no-hide-descendants">
          {showAvatar ? (
            <ChatAvatar name={message.sender_name ?? '?'} url={props.avatarUrl ?? null} size={RUN_AVATAR} />
          ) : null}
        </View>
        <View className="flex-1 min-w-0">{node}</View>
      </View>
    );
  }

  if (props.deleting) {
    return (
      <View style={{ opacity: 0.4 }} accessibilityLabel="Deleting" importantForAccessibility="no-hide-descendants">
        <View pointerEvents="none">{node}</View>
        <Text className={`text-muted-foreground text-meta mt-1 ${mine ? 'self-end mr-1' : 'ml-1'}`}>Deleting…</Text>
      </View>
    );
  }

  if (seenLine && mine && showSeenBy && seenBy > 0) {
    node = (
      <View>
        {node}
        <Pressable
          onPress={() => props.onShowSeenBy(message)}
          hitSlop={{ top: 13, bottom: 13, left: 16, right: 8 }}
          accessibilityRole="button"
          accessibilityLabel={`Seen by ${seenBy}`}
          accessibilityHint="Shows who has seen it"
          className="self-end mt-1 mr-1 active:opacity-60"
        >
          <Text className="text-muted-foreground text-meta">Seen by {seenBy}</Text>
        </Pressable>
      </View>
    );
  }

  return node;
});

/** What MessageBubble draws inside the photo column and over the "Seen by" line. */
function BubbleBody({
  message,
  mine,
  showName,
  state,
  seenBy,
  showSeenBy,
  matcher,
  isDark,
  onLongPress,
  myId,
  canReact,
  onToggleReaction,
  onShowReactions,
  onShowSeenBy,
  beingEdited,
  waiting,
  autoLoadMedia,
  people,
  notify,
  highlight = null,
  lit = false,
  upload = null,
  isOffline = false,
  quoted = null,
  onOpenPhoto = noop,
  onOpenFile = noop,
  onSendingPress,
}: MessageBubbleProps) {
  const bubbleRef = useRef<View>(null);
  // Set while the link's picture waits for a tap: a screen reader stops at the
  // bubble and never reaches the words that load it, so the bubble offers it.
  const [loadPicture, setLoadPicture] = useState<(() => void) | null>(null);
  const onPictureWaiting = useCallback((load: (() => void) | null) => setLoadPicture(() => load), []);
  const hold = useCallback(() => {
    const node = bubbleRef.current;
    if (!node) return;
    node.measureInWindow((x, y, width, height) => onLongPress(message, { x, y, width, height }));
  }, [message, onLongPress]);

  // Reacting on a deleted message is not offered, and neither is reacting in
  // a frozen thread, where the pills only say who.
  const reactable = canReact && !message.deleted_at;
  const pills = (
    <ReactionPills
      reactions={message.reactions}
      myId={myId}
      align={mine && !isCentredCard(message.kind) ? 'end' : 'start'}
      canReact={reactable}
      onToggle={(reaction) => onToggleReaction(message, reaction)}
      onShowWho={() => onShowReactions(message)}
    />
  );
  const link = useMemo(
    () => (message.deleted_at || (message.kind ?? 'text') !== 'text' ? null : firstVirgoLink(message.body)),
    [message.body, message.deleted_at, message.kind],
  );

  const time = timeLabel(message.created_at);
  const actions = [{ name: 'longpress', label: 'Message actions' }];
  const onAction = (e: AccessibilityActionEvent) => {
    if (e.nativeEvent.actionName === 'longpress') hold();
    if (e.nativeEvent.actionName === 'openLink') {
      const first = splitLinks(message.body).find((p) => p.kind === 'link');
      if (first?.kind === 'link') openChatLink(first.href);
    }
    if (e.nativeEvent.actionName === 'loadPicture') loadPicture?.();
    if (e.nativeEvent.actionName === 'seenBy') onShowSeenBy(message);
  };

  /*
   * Not a bubble, and not anyone's side of the conversation.
   *
   * The app wrote this one, so it sits full width rather than left or right —
   * attaching it to the poster would read as something they typed, and the
   * applicant would have no more reason to act on it than on any other line
   * they sent. It can be reacted to, so it can be held.
   */
  // Nobody's line: no name, no hold, no reactions.
  if (isNotice(message)) return <NoticeLine body={message.body} />;

  /*
   * What is not a bubble of words — a card, a deleted message — is lit by a
   * band behind it rather than a ring, which would hug the wrong shape.
   */
  const band = (node: ReactNode) =>
    lit ? <View className="rounded-[24px] bg-warning/10 -mx-2 px-2 py-1.5">{node}</View> : node;

  if (message.kind === 'job-accepted' && message.context) {
    return band(
      <View>
        <Pressable
          ref={bubbleRef}
          onLongPress={hold}
          delayLongPress={300}
          accessible={false}
          accessibilityActions={actions}
          onAccessibilityAction={onAction}
        >
          <JobAcceptedCard context={message.context as JobAcceptedContext} />
        </Pressable>
        {pills}
      </View>,
    );
  }

  if (message.deleted_at) {
    const words = mine ? 'You deleted this message' : 'This message was deleted';
    return band(
      <View className={mine ? 'items-end' : 'items-start'}>
        <Pressable
          ref={bubbleRef}
          onLongPress={hold}
          delayLongPress={300}
          accessibilityLabel={`${words}, ${time}`}
          accessibilityActions={actions}
          onAccessibilityAction={onAction}
          className="rounded-[20px] px-3.5 py-2.5 bg-muted active:opacity-60"
          style={{ maxWidth: BUBBLE_MAX }}
        >
          <Text className="text-muted-foreground text-meta italic">{words}</Text>
        </Pressable>
        {pills}
      </View>,
    );
  }

  // Photos, a PDF or a voice note from somebody's phone: the grid, the file
  // or the player, then the caption if there is one.
  if (isFilesMessage(message)) {
    // "Seen by N" goes under your newest message alone (MessageBubble).
    const seen = state === 'read' ? 'Seen' : DELIVERY_WORDS[state];
    return (
      <FilesMessage
        message={message}
        mine={mine}
        showName={showName}
        meta={mine ? `${time} · ${seen}` : time}
        upload={upload}
        isOffline={isOffline}
        autoLoadMedia={autoLoadMedia}
        quote={
          message.reply_to_id
            ? { sender: message.reply_to_sender ?? 'Message', line: replyLineOf(message, quoted) }
            : null
        }
        bubbleRef={bubbleRef}
        onHold={hold}
        onOpenPhoto={onOpenPhoto}
        onOpenFile={onOpenFile}
        onSendingPress={onSendingPress}
        pills={pills}
        lit={lit}
        accessibilityActions={actions}
        onAccessibilityAction={onAction}
      />
    );
  }

  // How to pay the sender: a card on their side, like their own line.
  if (message.kind === 'pay-card') {
    return band(
      <PayChatCard ref={bubbleRef} message={message} mine={mine} time={time} onLongPress={hold} pills={pills} />,
    );
  }

  // A Virgo thing shared here: album photos, a booking, a job post, a post,
  // a package or a date. Held and reacted to like any message.
  if (isCardKind(message.kind)) {
    // "Seen by N" goes under your newest message alone (MessageBubble).
    const seen = state === 'read' ? 'Seen' : DELIVERY_WORDS[state];
    return band(
      <ChatCard
        kind={message.kind}
        message={message}
        mine={mine}
        senderName={showName ? (message.sender_name ?? null) : null}
        meta={mine ? `${time} · ${seen}` : time}
        cardRef={bubbleRef}
        onHold={hold}
        pills={pills}
        myId={myId}
        people={people}
        autoLoadMedia={autoLoadMedia}
        notify={notify}
      />,
    );
  }

  const who = mine ? 'You' : (message.sender_name ?? 'Someone');
  const edited = !!message.edited_at;
  const reactionCount = message.reactions?.length ?? 0;
  const label = [
    message.forwarded ? 'Forwarded' : null,
    `${who}: ${message.body}`,
    message.reply_to_id
      ? `replying to ${message.reply_to_sender ?? 'a message'}`
      : null,
    time,
    waiting ? 'change waiting for a connection' : edited ? 'edited' : null,
    mine ? DELIVERY_WORDS[state] : null,
    mine && showSeenBy && seenBy > 0 ? `seen by ${seenBy}` : null,
    reactionCount > 0 ? `${reactionCount} reaction${reactionCount === 1 ? '' : 's'}` : null,
  ]
    .filter(Boolean)
    .join(', ');
  const hasLink = splitLinks(message.body).some((p) => p.kind === 'link');
  const bubbleActions = [
    ...actions,
    ...(hasLink ? [{ name: 'openLink', label: 'Open link' }] : []),
    ...(loadPicture ? [{ name: 'loadPicture', label: 'Load the picture' }] : []),
    // The time line inside the bubble opens this with a tap.
    ...(mine && showSeenBy ? [{ name: 'seenBy', label: 'Seen by' }] : []),
  ];
  const metaColour = mine ? 'text-action-foreground' : 'text-muted-foreground';
  const timeLine = (
    <>
      <Text className={`text-meta ${metaColour}`}>
        {time}
        {/* A change still on this phone is not a failure: it goes when the
            signal comes back, and says so quietly. */}
        {waiting ? ' · Waiting for a connection' : edited ? ' · Edited' : ''}
      </Text>
      {mine && <DeliveryMark state={state} />}
    </>
  );

  return (
    <View className={mine ? 'items-end' : 'items-start'}>
      {/* Only groups need the sender's name; in a direct chat the side of the
          bubble already says who sent it. */}
      {showName && (
        <Text className="text-muted-foreground text-meta mb-0.5 ml-1" numberOfLines={1}>
          {message.sender_name}
        </Text>
      )}
      <Pressable
        ref={bubbleRef}
        onLongPress={hold}
        delayLongPress={300}
        accessibilityLabel={label}
        accessibilityHint="Long press to react, reply, forward, copy, edit or delete"
        accessibilityActions={bubbleActions}
        onAccessibilityAction={onAction}
        className={`rounded-[20px] py-2.5 active:opacity-60 ${mine ? 'bg-action' : 'bg-card border border-border/40'}`}
        style={[
          { maxWidth: BUBBLE_MAX, paddingHorizontal: BUBBLE_PAD },
          // The match you are on, or the pin you jumped to: ringed, so it
          // stands out from the other matches on screen.
          lit && !beingEdited
            ? {
                outlineWidth: 2.5,
                outlineStyle: 'solid',
                outlineOffset: 3,
                outlineColor: (isDark ? PALETTES.dark : PALETTES.light).ring,
              }
            : null,
          // The one being changed, ringed and dimmed, so it is plain which
          // message the box below is editing.
          beingEdited
            ? {
                opacity: 0.55,
                outlineWidth: 2,
                outlineStyle: 'solid',
                outlineOffset: 3,
                outlineColor: (isDark ? PALETTES.dark : PALETTES.light).primary,
              }
            : null,
        ]}
      >
        {message.forwarded ? (
          <View className="flex-row items-center gap-1 mb-1">
            <ForwardIcon size={12} className={metaColour} />
            <Text className={`text-meta ${metaColour}`}>Forwarded</Text>
          </View>
        ) : null}
        {/* What this message answers. Shown even when the original was
            deleted, so a reply never reads as a non-sequitur. */}
        {message.reply_to_id ? (
          <View
            className="rounded-lg px-2 py-1.5 mb-1.5 flex-row items-center gap-2"
            style={{
              backgroundColor: mine ? '#00000026' : isDark ? '#00000033' : '#0000000A',
              borderLeftWidth: 2,
              borderLeftColor: mine ? ON_ACTION : (isDark ? PALETTES.dark : PALETTES.light).primary,
            }}
          >
            <View className="flex-1 min-w-0">
              <Text
                className={`text-meta font-bold ${mine ? 'text-action-foreground' : 'text-primary'}`}
                numberOfLines={1}
              >
                {message.reply_to_sender ?? 'Message'}
              </Text>
              <Text
                className={`text-meta ${mine ? 'text-action-foreground' : 'text-muted-foreground'}`}
                numberOfLines={1}
              >
                {replyLineOf(message, quoted)}
              </Text>
            </View>
            <QuotedPhoto quoted={quoted} autoLoad={autoLoadMedia} />
          </View>
        ) : null}

        <MessageBody
          body={message.body}
          mine={mine}
          matcher={matcher}
          onLongPress={hold}
          highlight={highlight}
        />

        {link ? (
          <LinkPreviewCard
            url={link}
            onBubble={mine ? 'mine' : 'theirs'}
            onLongPress={hold}
            autoLoad={autoLoadMedia}
            onPictureWaiting={onPictureWaiting}
          />
        ) : null}

        {/* In a group, your own message's line says who has seen it, and a
            tap on it names them. */}
        {mine && showSeenBy ? (
          <Pressable
            onPress={() => onShowSeenBy(message)}
            onLongPress={hold}
            delayLongPress={300}
            hitSlop={{ top: 13, bottom: 13, left: 12, right: 12 }}
            accessibilityRole="button"
            accessibilityLabel={seenBy > 0 ? `Seen by ${seenBy}` : 'Not seen yet'}
            accessibilityHint="Shows who has seen it"
            className="flex-row items-center gap-1 mt-1 self-end active:opacity-60"
          >
            {timeLine}
          </Pressable>
        ) : (
          <View className="flex-row items-center gap-1 mt-1 self-end">{timeLine}</View>
        )}
      </Pressable>
      {pills}
    </View>
  );
}

interface OutgoingBubbleProps {
  item: OutboxItem;
  isOffline: boolean;
  /** Sends it again: the round button on a failed one, a tap on a waiting one. */
  onPress: (item: OutboxItem) => void;
  /** Retry, copy or discard. */
  onLongPress: (item: OutboxItem) => void;
  isDark: boolean;
}

/** A message still on its way out, or one that has not made it yet. */
export const OutgoingBubble = memo(function OutgoingBubble({
  item,
  isOffline,
  onPress,
  onLongPress,
  isDark,
}: OutgoingBubbleProps) {
  const failed = item.status === 'failed';
  const refused = item.status === 'refused';
  const waiting = item.status === 'waiting';

  /*
   * Didn't go (board 300): a dashed destructive outline, "Not sent" under it,
   * and a round retry button beside it, unless the server turned it down
   * (it would only be turned down again). A tap on the bubble offers Retry,
   * Copy or Discard, as holding it always did.
   */
  if (failed || refused) {
    const palette = isDark ? PALETTES.dark : PALETTES.light;
    return (
      <NotSentFrame onRetry={failed ? () => onPress(item) : undefined}>
        <Pressable
          onPress={() => onLongPress(item)}
          onLongPress={() => onLongPress(item)}
          accessibilityRole="button"
          accessibilityLabel={`You: ${item.body}, not sent`}
          accessibilityHint={failed ? 'Shows retry and discard' : 'Shows copy and discard'}
          className="rounded-[20px] px-3.5 py-2.5 bg-background active:opacity-60"
          style={notSentOutline(isDark)}
        >
          {item.replyToBody != null && (
            <View
              className="rounded-lg px-2 py-1.5 mb-1.5 bg-muted"
              style={{ borderLeftWidth: 2, borderLeftColor: palette.destructive }}
            >
              <Text className="text-foreground text-meta font-bold" numberOfLines={1}>
                {item.replyToSender}
              </Text>
              <Text className="text-muted-foreground text-meta" numberOfLines={1}>
                {item.replyToBody}
              </Text>
            </View>
          )}
          <Text className="text-body text-foreground">{item.body}</Text>
        </Pressable>
      </NotSentFrame>
    );
  }

  // Offline it waits, and says so plainly (board 319): it goes by itself
  // once the connection is back.
  const status = isOffline
    ? 'Waiting to send'
    : waiting
      ? 'Not sent yet · Tap to retry'
      : 'Sending…';

  return (
    <View className="items-end">
      <Pressable
        onPress={waiting ? () => onPress(item) : undefined}
        onLongPress={waiting ? () => onLongPress(item) : undefined}
        accessibilityRole={waiting ? 'button' : undefined}
        accessibilityLabel={`You: ${item.body}, ${status}`}
        className="rounded-[20px] px-3.5 py-2.5 bg-action active:opacity-60"
        style={{ maxWidth: BUBBLE_MAX }}
      >
        {item.replyToBody != null && (
          <View
            className="rounded-lg px-2 py-1.5 mb-1.5"
            style={{ backgroundColor: '#00000026', borderLeftWidth: 2, borderLeftColor: ON_ACTION }}
          >
            <Text className="text-action-foreground text-meta font-bold" numberOfLines={1}>
              {item.replyToSender}
            </Text>
            <Text className="text-action-foreground text-meta" numberOfLines={1}>
              {item.replyToBody}
            </Text>
          </View>
        )}
        <Text className="text-body text-action-foreground">{item.body}</Text>
        <View className="flex-row items-center gap-1 mt-1 self-end">
          <Text className="text-meta text-action-foreground">{status}</Text>
          <DeliveryMark state="sending" />
        </View>
      </Pressable>
    </View>
  );
});

/**
 * A card of yours on its way (board 320): where it will land, at once, with
 * "Sending…" under it. Picking a card used to show nothing until the server
 * answered, so it was picked again and went twice.
 *
 * As wide as the pay card it turns into, with the same edge.
 */
export function SendingCard({ title, line, icon: Icon }: { title: string; line: string | null; icon: LucideIcon }) {
  const edge = cardEdge(true);
  const width = useCardWidth(CARD_WIDTH);
  return (
    <View className="items-end" accessibilityLabel={`${title}, sending`}>
      <View
        className={`bg-card overflow-hidden ${edge.className}`}
        style={{ ...edge.style, width, opacity: 0.75 }}
      >
        <View className="flex-row items-center gap-3 p-4">
          <Icon size={20} className="text-primary" />
          <View className="flex-1 min-w-0">
            <Text className="text-foreground text-body font-bold" numberOfLines={1}>{title}</Text>
            {line ? <Text className="text-muted-foreground text-meta" numberOfLines={1}>{line}</Text> : null}
          </View>
        </View>
        <View className="flex-row items-center gap-1.5 px-4 py-2.5 border-t border-border/40">
          <ClockIcon size={14} className="text-muted-foreground" />
          <Text className="text-muted-foreground text-meta">Sending…</Text>
        </View>
      </View>
    </View>
  );
}
