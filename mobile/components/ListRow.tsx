import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { ChevronRightIcon, type LucideIcon } from 'lucide-react-native';
import { useTheme } from '@/src/hooks';
import { PALETTES } from '@/theme';

/**
 * A row that opens something, in a card or a sheet: a plain icon, what it is,
 * a line under it, and an arrow when it leads to another screen.
 *
 * Settings, the menus and the lists of things each drew their own, with icons
 * in coloured squares of four sizes. In a card (FormCard) give every row but
 * the first a divider with `first` left off; in a sheet, `sheet` sets it to
 * the sheet's margin and leaves the dividers out.
 *
 * For a form's own rows, whose answer matters more than their name, there is
 * FormRow.
 */
export function ListRow({
  icon: Icon,
  lead,
  title,
  note,
  value,
  count,
  trailing,
  onPress,
  onLongPress,
  arrow,
  danger,
  busy,
  disabled,
  first,
  sheet,
  lines = 1,
  accessibilityLabel,
  accessibilityHint,
  accessibilityRole = 'button',
}: {
  icon?: LucideIcon;
  /** In place of the icon: a face, a thumbnail. */
  lead?: ReactNode;
  title: string;
  /** What it is for, or what will happen. */
  note?: string;
  /** At the right, before the arrow: "On", "3 waiting". */
  value?: string;
  /** Things waiting behind it, before the arrow. */
  count?: number;
  /** At the right, in place of the arrow unless `arrow` asks for both: a switch, a button, an amount. */
  trailing?: ReactNode;
  onPress?: () => void;
  onLongPress?: () => void;
  /** Off for a row that acts where it is. On by default in a card, unless something else is at its end. */
  arrow?: boolean;
  danger?: boolean;
  busy?: boolean;
  disabled?: boolean;
  /** The first row of a card has no line above it. */
  first?: boolean;
  /** In a sheet rather than a card. */
  sheet?: boolean;
  /** How many lines the title may take. */
  lines?: number;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  /** `link` for a row that leaves the app: a mail address, a web page. */
  accessibilityRole?: 'button' | 'link';
}) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const pressable = !!onPress || !!onLongPress;
  const showArrow = (arrow ?? (!sheet && !trailing)) && !!onPress;
  const look = `min-h-[52px] flex-row items-center gap-3 py-2.5 ${sheet ? 'px-5' : 'px-4'} ${
    first || sheet ? '' : 'border-t border-border/40'
  } ${disabled ? 'opacity-50' : ''}`;
  const said = accessibilityLabel ?? [title, value, note].filter(Boolean).join(', ');
  const parts = (
    <>
      {lead ?? (Icon ? <Icon size={20} color={danger ? palette.destructive : palette.secondaryForeground} /> : null)}
      <View className="flex-1 min-w-0">
        <Text
          numberOfLines={lines}
          textBreakStrategy="simple"
          className={`text-body font-semibold ${danger ? 'text-destructive' : 'text-foreground'}`}
        >
          {title}
        </Text>
        {note ? <Text className="text-muted-foreground text-meta">{note}</Text> : null}
      </View>
      {value ? (
        <Text numberOfLines={1} className="text-muted-foreground text-meta max-w-[45%]">
          {value}
        </Text>
      ) : null}
      {count ? (
        <View className="min-w-[20px] h-5 rounded-full items-center justify-center px-1.5 bg-action">
          <Text maxFontSizeMultiplier={1.3} className="text-action-foreground text-eyebrow font-bold">
            {count > 99 ? '99+' : count}
          </Text>
        </View>
      ) : null}
      {busy ? <ActivityIndicator size="small" color={palette.mutedForeground} /> : trailing}
      {showArrow && !busy ? <ChevronRightIcon size={16} color={palette.mutedForeground} /> : null}
    </>
  );

  // A plain fact. Not a button that is turned off: a screen reader calls that
  // "dimmed". With something at its end to press, each part is reached alone.
  if (!pressable) {
    return (
      <View accessible={!trailing} accessibilityLabel={trailing ? undefined : said} className={look}>
        {parts}
      </View>
    );
  }

  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      disabled={disabled || busy}
      accessibilityRole={accessibilityRole}
      accessibilityLabel={said}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: !!disabled, busy: !!busy }}
      className={`${look} active:opacity-60`}
    >
      {parts}
    </Pressable>
  );
}
