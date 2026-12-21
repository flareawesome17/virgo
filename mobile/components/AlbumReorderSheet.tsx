import { useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { ChevronDownIcon, ChevronUpIcon } from 'lucide-react-native';
import { BottomSheet } from '@/components/BottomSheet';
import { useTheme } from '@/src/hooks';
import { moveOne, sameOrder } from '@/src/lib/album-selection';
import { PALETTES } from '@/theme';

export type ReorderableSection = { id: string; name: string; count: number };

/**
 * Every section of an album in one list, each moved up or down by its arrows,
 * and saved once on Done (Round 5, board 294).
 *
 * It was Move left and Move right in each chip's long-press menu, one place a
 * time and a save each time: taking the sixth section to first was five
 * long-presses. Arrows rather than a drag, because a screen reader reaches
 * them and they never fight the sheet's own swipe down.
 *
 * Mount it with a fresh `key` per opening so it starts from the order passed in.
 */
export function AlbumReorderSheet({
  visible,
  sections,
  onDone,
  onClose,
}: {
  visible: boolean;
  sections: ReorderableSection[];
  /** Called once, with the new order, only when it changed. */
  onDone: (ids: string[]) => void;
  onClose: () => void;
}) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const [order, setOrder] = useState<readonly ReorderableSection[]>(sections);
  const [lastMoved, setLastMoved] = useState<string | null>(null);

  const move = (index: number, step: -1 | 1) => {
    setLastMoved(order[index]?.id ?? null);
    setOrder((current) => moveOne(current, index, step));
  };

  const done = () => {
    const ids = order.map((section) => section.id);
    if (!sameOrder(ids, sections.map((section) => section.id))) onDone(ids);
    onClose();
  };

  return (
    <BottomSheet visible={visible} onClose={onClose}>
      <ScrollView
        alwaysBounceVertical={false}
        contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: 16 }}
      >
        <Text className="text-foreground text-heading font-bold" accessibilityRole="header">
          Reorder sections
        </Text>
        <Text className="text-muted-foreground text-meta mt-1 mb-4">
          Move a section with its arrows. The new order is saved when you tap Done.
        </Text>
        <View className="rounded-[20px] border border-border bg-card overflow-hidden">
          {order.map((section, index) => {
            const first = index === 0;
            const last = index === order.length - 1;
            return (
              <View
                key={section.id}
                className={`flex-row items-center pl-4 pr-1 min-h-[60px] ${index > 0 ? 'border-t border-border' : ''} ${
                  lastMoved === section.id ? 'bg-secondary' : ''
                }`}
              >
                <View
                  className="flex-1 min-w-0 py-2.5"
                  accessible
                  accessibilityLabel={`${section.name}, ${section.count.toLocaleString()} ${section.count === 1 ? 'file' : 'files'}, ${index + 1} of ${order.length}`}
                >
                  <Text className="text-foreground text-body font-semibold" numberOfLines={1}>
                    {section.name}
                  </Text>
                  <Text className="text-muted-foreground text-meta">
                    {section.count.toLocaleString()} {section.count === 1 ? 'file' : 'files'}
                  </Text>
                </View>
                <Pressable
                  onPress={() => move(index, -1)}
                  disabled={first}
                  accessibilityRole="button"
                  accessibilityLabel={`Move ${section.name} up`}
                  accessibilityState={{ disabled: first }}
                  className={`w-11 h-11 items-center justify-center ${first ? 'opacity-30' : 'active:opacity-60'}`}
                >
                  <ChevronUpIcon size={20} color={palette.foreground} />
                </Pressable>
                <Pressable
                  onPress={() => move(index, 1)}
                  disabled={last}
                  accessibilityRole="button"
                  accessibilityLabel={`Move ${section.name} down`}
                  accessibilityState={{ disabled: last }}
                  className={`w-11 h-11 items-center justify-center ${last ? 'opacity-30' : 'active:opacity-60'}`}
                >
                  <ChevronDownIcon size={20} color={palette.foreground} />
                </Pressable>
              </View>
            );
          })}
        </View>
        <Pressable
          onPress={done}
          accessibilityRole="button"
          className="mt-5 h-12 rounded-2xl bg-action items-center justify-center active:opacity-60"
        >
          <Text className="text-action-foreground text-control font-bold">Done</Text>
        </Pressable>
      </ScrollView>
    </BottomSheet>
  );
}
