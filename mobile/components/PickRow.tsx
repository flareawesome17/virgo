import type { ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import type { LucideIcon } from 'lucide-react-native';
import { PickMark } from '@/components/PickMark';
import { useTheme } from '@/src/hooks';
import { PALETTES } from '@/theme';

/**
 * A row that is chosen, not opened: one of several, or, with `many`, any
 * number of them. ListRow is a button to a screen reader; this says which it
 * is, and whether it is on.
 *
 * In a card (FormCard) by default. `bare` is for a place that has margins of
 * its own: no padding and no line above. Put a group of them, where only one
 * can be on, in a View with accessibilityRole="radiogroup".
 */
export function PickRow({
  icon: Icon,
  lead,
  title,
  note,
  value,
  on,
  many,
  first,
  bare,
  disabled,
  locked,
  onPress,
  children,
  className = '',
}: {
  icon?: LucideIcon;
  /** In place of the icon: a face, a thumbnail. */
  lead?: ReactNode;
  title: string;
  note?: string;
  /** At the right, before the mark: how many there are. */
  value?: string;
  on: boolean;
  many?: boolean;
  /** The first row of a card has no line above it. */
  first?: boolean;
  bare?: boolean;
  /** There is nothing here to choose. */
  disabled?: boolean;
  /** Not now, because the choice is being acted on: it keeps its looks. */
  locked?: boolean;
  onPress: () => void;
  /** Under the note. */
  children?: ReactNode;
  className?: string;
}) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || locked}
      accessibilityRole={many ? 'checkbox' : 'radio'}
      accessibilityState={{ checked: on, disabled: !!disabled || !!locked }}
      accessibilityLabel={[title, value, note].filter(Boolean).join(', ')}
      className={`min-h-[52px] flex-row items-center gap-3 py-2.5 active:opacity-60 ${
        bare ? '' : `px-4 ${first ? '' : 'border-t border-border/40'}`
      } ${disabled ? 'opacity-50' : ''} ${className}`}
    >
      {lead ?? (Icon ? <Icon size={20} color={palette.secondaryForeground} /> : null)}
      <View className="flex-1 min-w-0">
        <Text className="text-foreground text-body font-semibold">{title}</Text>
        {note ? <Text className="text-muted-foreground text-meta">{note}</Text> : null}
        {children}
      </View>
      {value ? <Text className="text-muted-foreground text-meta">{value}</Text> : null}
      <PickMark on={on} />
    </Pressable>
  );
}
