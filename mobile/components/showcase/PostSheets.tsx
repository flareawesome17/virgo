import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, Pressable, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { CheckIcon, CopyIcon, EllipsisIcon } from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { BottomSheet } from '@/components/BottomSheet';
import { Button } from '@/components/Button';
import { RemoteImage } from '@/components/RemoteImage';
import { SheetHeader } from '@/components/SheetHeader';
import { makerOf, showcaseShareUrl, showcaseStatus, type FeedItem } from '@/src/api';
import { SITE } from '@/src/lib/profile-media';
import { isShareable } from '@/src/lib/showcase-share';

for (const Icon of [CheckIcon, CopyIcon, EllipsisIcon]) {
  cssInterop(Icon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
}

/** What the owner is told about a post of theirs that has no public link. */
export const NOT_SHAREABLE = 'Make it public to share it.';

/**
 * Puts the post's link on the clipboard, and says whether it got there.
 *
 * Only ever called for a post that has a link (see isShareable). A clipboard
 * that refuses is not worth an alert: the caller simply never says "copied".
 */
export async function copyShowcaseLink(id: string): Promise<boolean> {
  try {
    await Clipboard.setStringAsync(showcaseShareUrl(id, SITE));
    return true;
  } catch {
    return false;
  }
}

/** The post's first piece, small: a photograph's thumbnail or a film's poster. */
export function PostThumb({
  item,
  size,
  rounded = true,
}: {
  item: FeedItem;
  size: number;
  rounded?: boolean;
}) {
  const first = item.pieces?.[0];
  return (
    <View
      className={`bg-muted overflow-hidden ${rounded ? 'rounded-xl' : ''}`}
      style={{ width: size, height: size }}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {first ? (
        <RemoteImage
          source={{ uri: first.url }}
          style={{ width: size, height: size }}
          contentFit="cover"
          recyclingKey={first.fileKey}
        />
      ) : null}
    </View>
  );
}

/** One of the ways out of the share sheet: a tile and a word under it. */
function ShareTile({
  icon,
  label,
  onPress,
}: {
  icon: ReactNode;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      className="w-[76px] items-center gap-1.5 active:opacity-60"
    >
      <View className="w-14 h-14 rounded-[14px] bg-muted items-center justify-center">{icon}</View>
      <Text className="text-muted-foreground text-meta text-center">{label}</Text>
    </Pressable>
  );
}

/**
 * Sharing a post.
 *
 * A post with a link: what is about to be sent, then copying the link or the
 * phone's own share sheet. A link, never the files (see shareShowcase).
 *
 * Your own post without one: what would give it one, and the button that
 * does it — except a post Virgo took down, which nothing here can put back.
 * Somebody else's post without a link never gets this far.
 *
 * `onMore` and `onMakePublic` are run by the host once this sheet has gone:
 * iOS will not present the share sheet over one that is still leaving.
 */
export function PostShareSheet({
  target,
  onMore,
  onMakePublic,
  onClose,
  onClosed,
}: {
  target: { item: FeedItem; mine: boolean } | null;
  onMore: (item: FeedItem) => void;
  onMakePublic: (item: FeedItem) => void;
  onClose: () => void;
  onClosed: () => void;
}) {
  return (
    <BottomSheet visible={target !== null} onClose={onClose} onClosed={onClosed}>
      {target ? (
        isShareable(target.item) ? (
          <ShareBody item={target.item} onMore={() => onMore(target.item)} onClose={onClose} />
        ) : (
          <NoLinkBody
            item={target.item}
            onMakePublic={() => onMakePublic(target.item)}
            onClose={onClose}
          />
        )
      ) : (
        <View />
      )}
    </BottomSheet>
  );
}

function ShareBody({
  item,
  onMore,
  onClose,
}: {
  item: FeedItem;
  onMore: () => void;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const copy = async () => {
    if (!(await copyShowcaseLink(item.id))) return;
    setCopied(true);
    // Said aloud as well: the word under the tile changes without focus
    // moving, which a screen reader would otherwise pass over.
    AccessibilityInfo.announceForAccessibility('Link copied');
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 2000);
  };

  const link = showcaseShareUrl(item.id, SITE).replace(/^https?:\/\//i, '');

  return (
    <View className="pb-3">
      <SheetHeader title="Share this post" />

      <View className="mx-5 mb-5 flex-row items-center gap-3 pr-4 rounded-[20px] border border-border/40 bg-card overflow-hidden">
        <PostThumb item={item} size={76} rounded={false} />
        <View className="flex-1 min-w-0">
          <Text className="text-foreground text-body font-semibold" numberOfLines={1}>
            {item.title?.trim() || 'Post'}
          </Text>
          <Text className="text-muted-foreground text-meta" numberOfLines={1}>
            by {makerOf(item).displayName}
          </Text>
          <Text className="text-muted-foreground text-meta" numberOfLines={1}>
            {link}
          </Text>
        </View>
      </View>

      <View className="flex-row justify-center gap-6">
        <ShareTile
          icon={
            copied ? (
              <CheckIcon size={22} className="text-foreground" />
            ) : (
              <CopyIcon size={22} className="text-foreground" />
            )
          }
          label={copied ? 'Link copied' : 'Copy link'}
          onPress={() => void copy()}
        />
        <ShareTile
          icon={<EllipsisIcon size={22} className="text-foreground" />}
          label="More"
          onPress={onMore}
        />
      </View>

      <Text className="mx-5 text-muted-foreground text-meta text-center mt-5 mb-3">
        Anyone with the link can see the post, with or without Virgo.
      </Text>
      <Button tone="quiet" label="Cancel" onPress={onClose} className="mx-5" />
    </View>
  );
}

function NoLinkBody({
  item,
  onMakePublic,
  onClose,
}: {
  item: FeedItem;
  onMakePublic: () => void;
  onClose: () => void;
}) {
  const removed = showcaseStatus(item) === 'removed';
  return (
    <View className="pb-3">
      <SheetHeader
        title={NOT_SHAREABLE}
        note={
          removed
            ? 'Virgo took this post down, so it has no public link.'
            : 'Only a public post has a link other people can open.'
        }
      />
      {/* Publishing a post Virgo took down changes nothing while the
          moderation flag hides it, so it is not offered. */}
      <View className="px-5 pt-2 flex-row gap-3">
        <Button
          size="lg"
          tone="quiet"
          label={removed ? 'Close' : 'Cancel'}
          onPress={onClose}
          className="flex-1"
        />
        {removed ? null : (
          <Button size="lg" label="Make public" onPress={onMakePublic} className="flex-1" />
        )}
      </View>
    </View>
  );
}
