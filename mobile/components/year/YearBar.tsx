import { Platform, Text, View } from 'react-native';
import { useSafeAreaInsets, type EdgeInsets } from 'react-native-safe-area-context';
import type { LucideIcon } from 'lucide-react-native';
import { IconButton, TextButton } from '@/components/Button';
import { useWindowInsets } from '@/src/lib/window-insets';

/**
 * What the phone keeps for itself, for a full-screen modal that lays itself
 * out: the same choice InsetFrame makes, and for the same reason.
 */
export function useYearInsets(): EdgeInsets {
  const local = useSafeAreaInsets();
  const window = useWindowInsets();
  return Platform.OS === 'ios' ? window : local;
}

/** The top of the two pages behind the clip: a way out, what this is, and Done when there is something to finish. */
export function YearBar({
  icon,
  label,
  title,
  onLeave,
  done,
}: {
  icon: LucideIcon;
  /** What leaving does: "Close", "Back". */
  label: string;
  title: string;
  onLeave: () => void;
  done?: { onPress: () => void; disabled: boolean };
}) {
  return (
    <View className="min-h-[52px] flex-row items-center px-1.5">
      <IconButton icon={icon} label={label} onPress={onLeave} />
      <Text accessibilityRole="header" numberOfLines={1} className="flex-1 text-foreground text-heading font-bold">
        {title}
      </Text>
      {done ? <TextButton label="Done" onPress={done.onPress} disabled={done.disabled} className="px-3.5" /> : null}
    </View>
  );
}
