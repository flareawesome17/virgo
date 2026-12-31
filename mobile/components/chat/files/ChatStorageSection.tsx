import type { ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { router } from 'expo-router';
import { InfoIcon, PaperclipIcon } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { type ChatFilesUsage } from '@/src/api';
import { useChatFilesUsage } from '@/src/hooks/useChatFiles';
import { TextButton } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { FormCard, FormNotice } from '@/components/Form';
import { ListRow } from '@/components/ListRow';
import { LoadFailed } from '@/components/LoadFailed';
import { PickMark } from '@/components/PickMark';
import { SectionHeading } from '@/components/SectionHeading';
import { Skeleton } from '@/components/Skeleton';
import { useTheme } from '@/src/hooks';
import { PALETTES } from '@/theme';
import { sizeText } from '@/src/lib/size-text';

/**
 * The two shares of the bar, as on board 144: albums in the theme's primary,
 * chats in the same colour at 45%, so the two read as one family in either
 * theme.
 */
function useShareColours() {
  const { isDark } = useTheme();
  const primary = (isDark ? PALETTES.dark : PALETTES.light).primary;
  return { albums: primary, chats: `${primary}73` };
}

/** How many chats show before "See all". */
const TOP = 3;

/** A share's colour, before its name. */
function Dot({ color }: { color: string }) {
  return <View style={{ width: 8, height: 8, borderRadius: 2, backgroundColor: color }} />;
}

/** Before anything was sent: here, and on the list of every chat. */
export const NOTHING_SENT = {
  icon: PaperclipIcon,
  title: 'Nothing sent from your phone yet',
  body: 'Photos, files and voice notes you send in chats show here. Photos others send you count toward their storage, not yours.',
};

/** The rows of a card, while they load. */
export function RowsLoading({ count = 3 }: { count?: number }) {
  return (
    <View className="p-4 gap-5" accessible accessibilityRole="progressbar" accessibilityLabel="Loading">
      {Array.from({ length: count }, (_, i) => (
        <Skeleton key={i} style={{ width: i % 2 ? '46%' : '64%', height: 14 }} />
      ))}
    </View>
  );
}

/**
 * A file that can be ticked: what it is, a line under it, and the mark.
 *
 * PickRow's looks, with the name on one line, since a file's can be forty
 * letters with no space in it, and words of its own for a screen reader.
 */
export function FilePickRow({
  lead,
  title,
  note,
  on,
  onPress,
  className = 'px-4',
  accessibilityLabel,
}: {
  lead: ReactNode;
  title: string;
  note: string;
  on: boolean;
  onPress: () => void;
  /** Where it sits: its margin, and the line above it. */
  className?: string;
  accessibilityLabel?: string;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: on }}
      accessibilityLabel={accessibilityLabel ?? `${title}, ${note}`}
      className={`min-h-[52px] flex-row items-center gap-3 py-2.5 active:opacity-60 ${className}`}
    >
      {lead}
      <View className="flex-1 min-w-0">
        <Text className="text-foreground text-body font-semibold" numberOfLines={1}>
          {title}
        </Text>
        <Text className="text-muted-foreground text-meta" numberOfLines={1}>
          {note}
        </Text>
      </View>
      <PickMark on={on} />
    </Pressable>
  );
}

/**
 * What to do with the ticked files, over the foot of their list. It says how
 * tall it came out, so the list can leave exactly that much room under its
 * last row.
 */
export function PickedBar({ onHeight, children }: { onHeight: (height: number) => void; children: ReactNode }) {
  const insets = useSafeAreaInsets();
  return (
    <View
      onLayout={(event) => onHeight(Math.round(event.nativeEvent.layout.height))}
      className="absolute left-0 right-0 bottom-0 px-5 pt-3 bg-card border-t border-border/40"
      style={{ paddingBottom: Math.max(insets.bottom, 12) }}
    >
      {children}
    </View>
  );
}

/** One chat's row: its name, what you sent there, and the way in. */
export function ChatUsageRow({
  chat,
  first,
}: {
  chat: ChatFilesUsage['chats'][number];
  first?: boolean;
}) {
  const size = sizeText(chat.bytes);
  return (
    <ListRow
      first={first}
      title={chat.title}
      note={chat.member ? undefined : 'You left this chat'}
      value={size}
      onPress={() =>
        router.push({
          pathname: '/settings/storage/chat/[id]',
          params: { id: chat.conversationId, title: chat.title },
        })
      }
      accessibilityLabel={`${chat.title}, ${size}${chat.member ? '' : ', you left this chat'}`}
      accessibilityHint="Shows what you sent there"
    />
  );
}

/** What everyone reads under the chats: who pays for what, and how to free it. */
export function ChatStorageNote() {
  return (
    <Text className="text-muted-foreground text-meta">
      Open one to see what you sent and delete it for everyone. Photos others send you count toward their
      storage, not yours.
    </Text>
  );
}

/**
 * Storage, with chat (board 144): how much of what you use went into albums
 * and how much you sent in chats from your phone, the chats using the most,
 * and what running out means. Only the figures the server gives: there is no
 * separate figure for posts, so there is no Posts row.
 *
 * The page gives it its margin; its own parts are a section's gap apart.
 */
export function ChatStorageSection({
  usedBytes,
  limitBytes,
}: {
  usedBytes: number;
  limitBytes: number | null;
}) {
  const { usage, loadFailed, refetch } = useChatFilesUsage();
  const share = useShareColours();

  if (!usage) {
    return (
      <View className="gap-2">
        <SectionHeading>Where it goes</SectionHeading>
        <FormCard>
          {loadFailed ? (
            <LoadFailed what="what you sent in chats" onRetry={() => void refetch()} compact />
          ) : (
            <RowsLoading count={2} />
          )}
        </FormCard>
      </View>
    );
  }

  const chatBytes = usage.bytes;
  // What /me/usage counts, less the chats: albums, and anything not in one yet.
  const albumBytes = Math.max(usedBytes - chatBytes, 0);
  const scale = limitBytes && limitBytes > 0 ? limitBytes : Math.max(usedBytes, 1);
  const pct = (bytes: number) => `${Math.min(100, (bytes / scale) * 100)}%` as const;
  const top = usage.chats.slice(0, TOP);

  return (
    <View className="gap-5">
      <View className="gap-2">
        <SectionHeading>Where it goes</SectionHeading>
        <View className="h-2 bg-muted rounded-full overflow-hidden flex-row my-1">
          <View style={{ width: pct(albumBytes), backgroundColor: share.albums }} />
          <View style={{ width: pct(chatBytes), backgroundColor: share.chats }} />
        </View>
        <FormCard>
          <ListRow first lead={<Dot color={share.albums} />} title="Albums" value={sizeText(albumBytes)} />
          <ListRow
            lead={<Dot color={share.chats} />}
            title="Sent in chats"
            note="Photos, files and voice notes from your phone"
            value={sizeText(chatBytes)}
            onPress={() => router.push('/settings/storage/chats')}
            accessibilityLabel={`Sent in chats, photos, files and voice notes from your phone, ${sizeText(chatBytes)}`}
          />
        </FormCard>
      </View>

      <View className="gap-2">
        <SectionHeading>Chats using the most</SectionHeading>
        <FormCard>
          {top.length === 0 ? (
            <EmptyState compact {...NOTHING_SENT} />
          ) : (
            <>
              {top.map((chat, i) => (
                <ChatUsageRow key={chat.conversationId} chat={chat} first={i === 0} />
              ))}
              {usage.chats.length > TOP ? (
                <View className="border-t border-border/40 px-4 py-1">
                  <TextButton label="See all" onPress={() => router.push('/settings/storage/chats')} />
                </View>
              ) : null}
            </>
          )}
        </FormCard>
        {top.length > 0 ? <ChatStorageNote /> : null}
      </View>

      <FormNotice
        icon={InfoIcon}
        title="If you run out"
        body="Photos, files and voice notes from your phone won't send. Messages, album photos, cards and dates always will."
      />
    </View>
  );
}
