import { memo, useEffect, useState } from 'react';
import { Pressable, Text, View, useWindowDimensions, type AccessibilityActionEvent } from 'react-native';
import { BriefcaseIcon, FileTextIcon, ImageIcon } from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { describeAlbumCount, type LinkPreview } from '@/src/api';
import { useLinkPreview } from '@/src/hooks/useChat';
import { RemoteImage } from '@/components/RemoteImage';
import { shortDate } from '@/src/lib/dates';
import { PAGE_MARGIN } from '@/src/lib/layout';
import { ChatAvatar } from './ChatAvatar';
import { openChatLink } from './links';

for (const Icon of [BriefcaseIcon, FileTextIcon, ImageIcon]) {
  cssInterop(Icon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
}

/** What a bubble of words keeps clear on each side. The card's width is worked out from it. */
export const BUBBLE_PAD = 12.25;
/** A hairline each side, on somebody else's bubble. */
const BUBBLE_EDGES = 2;
/** How much of the thread's width a bubble or a card may take. */
export const BUBBLE_SHARE = 0.84;

/**
 * The card's width inside a bubble. A bubble is at most BUBBLE_SHARE of the thread's
 * width; the card fills what its padding leaves, up to this.
 */
const PREVIEW_MAX = 240;

/** What a screen reader says for the card. */
function describe(preview: LinkPreview): string {
  switch (preview.kind) {
    case 'album':
      return `Album, ${preview.title}, ${describeAlbumCount(preview.counts)}, client link`;
    case 'profile':
      return `Profile, ${preview.title}${preview.subtitle ? `, ${preview.subtitle}` : ''}`;
    case 'post':
      return `Post, ${preview.title}, by ${preview.subtitle}`;
    case 'job':
      return `Job, ${preview.title}${preview.date ? `, ${shortDate(preview.date)}` : ''}`;
    case 'statement':
      return 'Package statement';
  }
}

/**
 * What a Virgo link is, under the message that holds it: the album with its
 * cover and how much is in it, who a profile is, the post, the job, or that
 * it is a package statement. A tap opens the link.
 *
 * Nothing at all while it loads or when there is no preview: the link in the
 * words is still there, and still opens.
 *
 * On a slow line, or with "Only when I tap", the picture is not asked for at
 * all: the card is its words, with "Tap to load picture" for this one card.
 * A profile shows its initial rather than its photograph.
 */
export const LinkPreviewCard = memo(function LinkPreviewCard({
  url,
  onBubble,
  onLongPress,
  autoLoad,
  onPictureWaiting,
}: {
  url: string;
  /** Which bubble it sits in: a white card on yours, a paper one on theirs. */
  onBubble: 'mine' | 'theirs';
  onLongPress?: () => void;
  /** Whether its picture loads without a tap, on this connection and setting. */
  autoLoad: boolean;
  /** Told how to load the picture while it waits for a tap, and null once it does not. */
  onPictureWaiting?: (load: (() => void) | null) => void;
}) {
  const { data: preview } = useLinkPreview(url);
  const [asked, setAsked] = useState(false);
  const showPicture = autoLoad || asked;
  const { width: windowWidth } = useWindowDimensions();
  const bubble = Math.floor((windowWidth - PAGE_MARGIN * 2) * BUBBLE_SHARE);
  const width = Math.min(PREVIEW_MAX, bubble - BUBBLE_PAD * 2 - (onBubble === 'theirs' ? BUBBLE_EDGES : 0));
  const image =
    preview?.kind === 'album' ? (preview.thumbs[0] ?? null) : preview?.kind === 'post' ? preview.imageUrl : null;
  const waiting = !!image && !showPicture;
  useEffect(() => {
    if (!waiting || !onPictureWaiting) return;
    onPictureWaiting(() => setAsked(true));
    return () => onPictureWaiting(null);
  }, [waiting, onPictureWaiting]);
  if (!preview) return null;

  const surface = onBubble === 'mine' ? 'bg-card' : 'bg-background';
  const open = () => openChatLink(preview.url || url);
  const common = {
    onPress: open,
    onLongPress,
    delayLongPress: 300,
    accessibilityRole: 'link' as const,
    accessibilityLabel: describe(preview),
    accessibilityHint: 'Opens the link',
    accessibilityActions: [
      ...(onLongPress ? [{ name: 'longpress', label: 'Message actions' }] : []),
      ...(waiting ? [{ name: 'loadPicture', label: 'Load the picture' }] : []),
    ],
    onAccessibilityAction: (e: AccessibilityActionEvent) => {
      if (e.nativeEvent.actionName === 'longpress') onLongPress?.();
      if (e.nativeEvent.actionName === 'loadPicture') setAsked(true);
    },
  };
  // In a group a face stands beside the bubble, which leaves it less room.
  const size = { width, maxWidth: '100%' as const };

  if (preview.kind === 'album' || preview.kind === 'post') {
    const subtitle =
      preview.kind === 'album'
        ? `${describeAlbumCount(preview.counts)} · Client link`
        : preview.subtitle;
    return (
      <Pressable
        {...common}
        className={`mt-2 rounded-[14px] overflow-hidden ${surface} active:opacity-60`}
        style={size}
      >
        {image && showPicture ? (
          <RemoteImage source={{ uri: image }} style={{ width: '100%', height: 112 }} contentFit="cover" />
        ) : !image ? (
          <View className="bg-muted items-center justify-center" style={{ height: 112 }}>
            <ImageIcon size={24} className="text-muted-foreground" />
          </View>
        ) : null}
        <View className="p-3">
          <Text className="text-foreground text-body font-semibold" numberOfLines={2}>
            {preview.title}
          </Text>
          {subtitle ? (
            <Text className="text-muted-foreground text-meta" numberOfLines={1}>
              {subtitle}
            </Text>
          ) : null}
          {waiting ? (
            <Pressable
              onPress={() => setAsked(true)}
              accessibilityRole="button"
              accessibilityLabel="Load the picture"
              hitSlop={{ top: 13, bottom: 13 }}
              className="mt-2 self-start flex-row items-center gap-1.5 active:opacity-60"
            >
              <ImageIcon size={14} className="text-primary" />
              <Text className="text-primary text-meta font-semibold">
                Tap to load picture
              </Text>
            </Pressable>
          ) : null}
        </View>
      </Pressable>
    );
  }

  // A profile, a job or a statement: a tile and two lines.
  const day = preview.kind === 'job' && preview.date ? shortDate(preview.date) : null;
  const subtitle =
    preview.kind === 'profile'
      ? preview.subtitle
      : preview.kind === 'job'
        ? [day, preview.subtitle].filter(Boolean).join(' · ') || null
        : null;
  return (
    <Pressable
      {...common}
      className={`mt-2 rounded-[14px] p-3 flex-row items-center gap-3 ${surface} active:opacity-60`}
      style={size}
    >
      {preview.kind === 'profile' ? (
        <ChatAvatar
          name={preview.title}
          url={showPicture ? preview.imageUrl : null}
          size={40}
        />
      ) : (
        <View className="w-10 h-10 rounded-full bg-primary/10 items-center justify-center">
          {preview.kind === 'job' ? (
            <BriefcaseIcon size={18} className="text-primary" />
          ) : (
            <FileTextIcon size={18} className="text-primary" />
          )}
        </View>
      )}
      <View className="flex-1 min-w-0">
        <Text className="text-foreground text-body font-semibold" numberOfLines={1}>
          {preview.kind === 'statement' ? 'Package statement' : preview.title}
        </Text>
        {subtitle ? (
          <Text className="text-muted-foreground text-meta" numberOfLines={1}>
            {subtitle}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
});
