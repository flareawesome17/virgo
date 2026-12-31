import type { ReactNode } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { ChevronDownIcon, ChevronUpIcon, InfoIcon } from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { IconButton, TextButton } from '@/components/Button';
import { SearchField } from '@/components/SearchField';
import { useTheme } from '@/src/hooks';
import { PALETTES } from '@/theme';

cssInterop(InfoIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });

/** Searching one chat: the thread's header becomes the box, with Done to go back. */
export function ChatSearchHeader({
  value,
  onChangeText,
  onDone,
  autoFocus,
}: {
  value: string;
  onChangeText: (text: string) => void;
  onDone: () => void;
  autoFocus: boolean;
}) {
  return (
    <View className="min-h-[56px] px-5 py-1.5 flex-row items-center gap-3">
      <SearchField
        value={value}
        onChangeText={onChangeText}
        placeholder="Search this chat"
        autoFocus={autoFocus}
        className="flex-1"
      />
      <TextButton label="Done" accessibilityHint="Goes back to the latest messages" onPress={onDone} />
    </View>
  );
}

/**
 * "2 of 5 in Marco Uy", and the arrows: up for older, down for newer. The
 * matches are newest first, so 1 is the latest.
 */
export function ChatSearchCount({
  where,
  term,
  total,
  at,
  loading,
  failed,
  onOlder,
  onNewer,
}: {
  /** The chat's name, as the header said it. */
  where: string;
  term: string;
  total: number;
  /** Which match is showing, from 0 (the newest). */
  at: number;
  loading: boolean;
  failed: boolean;
  onOlder: () => void;
  onNewer: () => void;
}) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const hasOlder = total > 0 && at < total - 1;
  const hasNewer = total > 0 && at > 0;
  let line: ReactNode;
  if (!term) {
    line = <Text className="text-muted-foreground text-meta">Type to search what was said here</Text>;
  } else if (loading && total === 0) {
    line = <Text className="text-muted-foreground text-meta">Searching…</Text>;
  } else if (failed && total === 0) {
    line = (
      <Text className="text-muted-foreground text-meta" numberOfLines={1}>
        {"Couldn't search. Check your connection."}
      </Text>
    );
  } else if (total === 0) {
    line = (
      <Text className="text-foreground text-body font-semibold" numberOfLines={1}>
        No matches <Text className="font-normal text-muted-foreground">in {where}</Text>
      </Text>
    );
  } else {
    line = (
      <Text
        className="text-foreground text-body font-semibold"
        numberOfLines={1}
        style={{ fontVariant: ['tabular-nums'] }}
      >
        {at + 1} of {total}
        {total >= 200 ? '+' : ''} <Text className="font-normal text-muted-foreground">in {where}</Text>
      </Text>
    );
  }
  return (
    <View
      className="min-h-12 pl-5 pr-3 flex-row items-center gap-1 border-b border-border/40"
      accessibilityLiveRegion="polite"
    >
      <View className="flex-1 min-w-0 flex-row items-center gap-2">
        {line}
        {loading && total > 0 ? <ActivityIndicator size="small" color={palette.primary} /> : null}
      </View>
      <IconButton icon={ChevronUpIcon} label="Older match" disabled={!hasOlder} onPress={onOlder} />
      <IconButton icon={ChevronDownIcon} label="Newer match" disabled={!hasNewer} onPress={onNewer} />
    </View>
  );
}

/** Where the composer was, while searching. */
export function ChatSearchFooter({ bottomInset }: { bottomInset: number }) {
  return (
    <View
      className="px-5 pt-3 flex-row items-center gap-2.5 border-t border-border/40"
      style={{ paddingBottom: bottomInset + 12 }}
    >
      <InfoIcon size={16} className="text-muted-foreground" />
      <Text className="flex-1 text-muted-foreground text-meta">
        Searching the list finds this chat too, and opens it here
      </Text>
    </View>
  );
}
