import { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { ChevronDownIcon, ChevronUpIcon } from 'lucide-react-native';
import { BottomSheet } from '@/components/BottomSheet';
import { Button, IconButton } from '@/components/Button';
import { FormCard } from '@/components/Form';
import { SheetHeader } from '@/components/SheetHeader';
import { moveOne, sameOrder } from '@/src/lib/album-selection';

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
      <View className="pb-3" style={{ flexShrink: 1 }}>
        <SheetHeader
          title="Reorder sections"
          note="Move a section with its arrows. The new order is saved when you tap Done."
        />
        <ScrollView style={{ flexShrink: 1 }} contentContainerClassName="px-5" alwaysBounceVertical={false}>
          <FormCard>
            {order.map((section, index) => {
              const files = `${section.count.toLocaleString()} ${section.count === 1 ? 'file' : 'files'}`;
              return (
                <View
                  key={section.id}
                  className={`min-h-[52px] flex-row items-center pl-4 pr-1 ${index > 0 ? 'border-t border-border/40' : ''} ${
                    lastMoved === section.id ? 'bg-secondary' : ''
                  }`}
                >
                  <View
                    className="flex-1 min-w-0 py-2.5"
                    accessible
                    accessibilityLabel={`${section.name}, ${files}, ${index + 1} of ${order.length}`}
                  >
                    <Text className="text-foreground text-body font-semibold" numberOfLines={1}>
                      {section.name}
                    </Text>
                    <Text className="text-muted-foreground text-meta">{files}</Text>
                  </View>
                  <IconButton
                    icon={ChevronUpIcon}
                    label={`Move ${section.name} up`}
                    onPress={() => move(index, -1)}
                    disabled={index === 0}
                  />
                  <IconButton
                    icon={ChevronDownIcon}
                    label={`Move ${section.name} down`}
                    onPress={() => move(index, 1)}
                    disabled={index === order.length - 1}
                  />
                </View>
              );
            })}
          </FormCard>
          <Button size="lg" label="Done" onPress={done} className="mt-5" />
        </ScrollView>
      </View>
    </BottomSheet>
  );
}
