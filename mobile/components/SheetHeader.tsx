import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import { ArrowLeftIcon } from 'lucide-react-native';
import { IconButton } from '@/components/Button';

/**
 * The top of a bottom sheet: what it is, and a line under it when that needs
 * one. `right` takes one IconButton or a small Button; `onBack` is for a
 * second step in the same sheet.
 *
 * The title was drawn on the spot by thirty sheets, in five sizes and at four
 * distances from the edge.
 */
export function SheetHeader({
  title,
  note,
  right,
  onBack,
}: {
  title: string;
  note?: string;
  right?: ReactNode;
  onBack?: () => void;
}) {
  return (
    <View className="px-5 pt-1 pb-3 flex-row items-center gap-3">
      {onBack ? <IconButton icon={ArrowLeftIcon} label="Go back" onPress={onBack} className="-ml-3 -mr-2 -my-2.5" /> : null}
      <View className="flex-1 min-w-0">
        <Text accessibilityRole="header" className="text-foreground text-heading font-bold">
          {title}
        </Text>
        {note ? <Text className="text-muted-foreground text-meta mt-0.5">{note}</Text> : null}
      </View>
      {right ? <View className="flex-row items-center -mr-2 -my-2.5">{right}</View> : null}
    </View>
  );
}
