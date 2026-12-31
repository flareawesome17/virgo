import { Pressable, ScrollView, Text, View } from 'react-native';
import { ChevronRightIcon, PinIcon, PinOffIcon } from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { BottomSheet } from '@/components/BottomSheet';
import { Button, IconButton } from '@/components/Button';
import { FormCard } from '@/components/Form';
import { ListRow } from '@/components/ListRow';
import { LoadFailed } from '@/components/LoadFailed';
import { SheetHeader } from '@/components/SheetHeader';
import { RowsSkeleton } from '@/components/Skeleton';
import { pinLine, type ConversationMessage } from '@/src/api';
import { shortDate } from '@/src/lib/dates';
import { PAGE_MARGIN } from '@/src/lib/layout';
import { CARD_ICON } from './cards/card-icons';

for (const Icon of [ChevronRightIcon, PinIcon, PinOffIcon]) {
  cssInterop(Icon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
}

/** "Ana Lim · Wed, Dec 2", or "You · Sat, Nov 28". */
function pinByline(m: ConversationMessage, myId: string | undefined): string {
  const who = m.sender_id === myId ? 'You' : (m.sender_name ?? 'Someone');
  return `${who} · ${shortDate(m.created_at)}`;
}

/** A card's icon on a tile; a typed message has none. Never a picture: pins load no images. */
function PinTile({ message }: { message: ConversationMessage }) {
  const kind = message.kind ?? 'text';
  if (kind === 'text' || kind === 'notice') return null;
  const Icon = CARD_ICON[kind];
  return (
    <View className="w-11 h-11 rounded-[10px] bg-muted items-center justify-center">
      <Icon size={20} className="text-foreground" />
    </View>
  );
}

/**
 * Under the thread's header, only while something is pinned: how many, and
 * the newest pin's line. Words only, so it costs nothing on a weak signal.
 */
export function PinnedStrip({
  pins,
  onJump,
  onAll,
}: {
  pins: readonly ConversationMessage[];
  /** The newest pin tapped: the thread goes to it (board 318). */
  onJump: (message: ConversationMessage) => void;
  /** Every pin, in the sheet. Offered when there is more than one. */
  onAll: () => void;
}) {
  const newest = pins[0];
  if (!newest) return null;
  // One 44pt line: two lines pushed the thread down by 52 on every chat with
  // a pin, and a tap opened the list when the pin itself was what you wanted.
  return (
    <View className="min-h-[44px] flex-row items-center bg-card border-b border-border/40">
      <Pressable
        onPress={() => onJump(newest)}
        accessibilityRole="button"
        accessibilityLabel={`Pinned: ${pinLine(newest)}`}
        accessibilityHint="Goes to the message"
        className="flex-1 min-w-0 min-h-[44px] flex-row items-center gap-2.5 pl-5 pr-2 active:opacity-60"
      >
        <PinIcon size={17} className="text-primary" />
        <Text className="flex-1 text-foreground text-body" numberOfLines={1}>
          {pinLine(newest)}
        </Text>
      </Pressable>
      {pins.length > 1 ? (
        <Pressable
          onPress={onAll}
          accessibilityRole="button"
          accessibilityLabel={`All ${pins.length} pinned messages`}
          className="min-h-[44px] flex-row items-center gap-0.5 pl-2 pr-5 active:opacity-60"
        >
          <Text className="text-primary text-meta font-semibold">{pins.length} pins</Text>
          <ChevronRightIcon size={16} className="text-muted-foreground" />
        </Pressable>
      ) : (
        <View className="pr-5">
          <ChevronRightIcon size={16} className="text-muted-foreground" />
        </View>
      )}
    </View>
  );
}

/**
 * The Pinned sheet: every pin, newest first. A tap jumps to it in the chat;
 * Unpin takes it down for everyone.
 */
export function PinsSheet({
  visible,
  pins,
  loading,
  failed,
  onRetry,
  myId,
  unpinning,
  onJump,
  onUnpin,
  onClose,
  onClosed,
}: {
  visible: boolean;
  pins: readonly ConversationMessage[];
  loading: boolean;
  failed: boolean;
  onRetry: () => void;
  myId: string | undefined;
  /** The pin coming down, so only its row shows the spinner. */
  unpinning: string | null;
  onJump: (message: ConversationMessage) => void;
  onUnpin: (message: ConversationMessage) => void;
  onClose: () => void;
  onClosed?: () => void;
}) {
  return (
    <BottomSheet visible={visible} onClose={onClose} onClosed={onClosed}>
      <View className="pb-3" style={{ flexShrink: 1 }}>
        <SheetHeader
          title="Pinned"
          note={pins.length > 0 ? 'Tap one to jump to it in the chat' : 'Nothing is pinned in this chat yet'}
        />

        {pins.length === 0 && loading ? (
          <RowsSkeleton count={2} label="Loading the pins" />
        ) : pins.length === 0 && failed ? (
          <LoadFailed what="the pins" onRetry={onRetry} compact />
        ) : pins.length > 0 ? (
          <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ paddingHorizontal: PAGE_MARGIN }}>
            <FormCard>
              {pins.map((m, i) => (
                <View
                  key={m.id}
                  className={`flex-row items-center pr-1 ${i > 0 ? 'border-t border-border/40' : ''}`}
                >
                  <View className="flex-1 min-w-0">
                    <ListRow
                      first
                      lead={<PinTile message={m} />}
                      title={pinLine(m)}
                      lines={2}
                      note={pinByline(m, myId)}
                      arrow={false}
                      onPress={() => onJump(m)}
                      accessibilityHint="Jumps to it in the chat"
                    />
                  </View>
                  <IconButton
                    icon={PinOffIcon}
                    label="Unpin"
                    tone="muted"
                    busy={unpinning === m.id}
                    onPress={() => {
                      // One at a time.
                      if (unpinning === null) onUnpin(m);
                    }}
                    accessibilityHint="Takes it off the pins for everyone"
                  />
                </View>
              ))}
            </FormCard>
          </ScrollView>
        ) : null}

        <Text className="text-muted-foreground text-meta px-5 pt-3">
          Anyone here can pin, three at most. Pinning a fourth asks which one to take down. Everyone
          sees the same pins.
        </Text>
      </View>
    </BottomSheet>
  );
}

/**
 * The chat already holds three: which one comes down to make room. Opened
 * from the 409 a fourth pin gets; the pin goes up with `replace`.
 */
export function PinReplaceSheet({
  visible,
  pins,
  myId,
  replacing,
  onPick,
  onClose,
}: {
  visible: boolean;
  pins: readonly ConversationMessage[];
  myId: string | undefined;
  /** The pin being swapped out, while it is. */
  replacing: string | null;
  onPick: (message: ConversationMessage) => void;
  onClose: () => void;
}) {
  return (
    <BottomSheet visible={visible} onClose={onClose}>
      <SheetHeader
        title="Which one should come down?"
        note="This chat has three pinned, the most it can hold. The one you tap comes down for everyone, and yours goes up."
      />
      <View className="px-5">
        <FormCard>
          {pins.map((m, i) => (
            <ListRow
              key={m.id}
              first={i === 0}
              lead={<PinTile message={m} />}
              title={pinLine(m)}
              lines={2}
              note={pinByline(m, myId)}
              busy={replacing === m.id}
              trailing={<PinOffIcon size={20} className="text-muted-foreground" />}
              onPress={() => {
                // One at a time.
                if (replacing === null) onPick(m);
              }}
              accessibilityLabel={`Take down ${pinLine(m)}, ${pinByline(m, myId)}`}
            />
          ))}
        </FormCard>
      </View>
      <Button size="lg" tone="quiet" label="Cancel" onPress={onClose} className="mx-5 mt-3 mb-5" />
    </BottomSheet>
  );
}
