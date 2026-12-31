import { ActivityIndicator, Text } from 'react-native';
import { ChevronDownIcon, type LucideIcon } from 'lucide-react-native';
import { PressableFade } from '@/components/PressableFade';
import { useTheme } from '@/src/hooks';
import { useChrome } from '@/src/providers/ChromeProvider';
import { INK_ROOM } from '@/src/lib/ink-room';
import { PALETTES } from '@/theme';

/**
 * One choice in a row of filters: a role, a status, whose workspaces.
 *
 * The rows had three looks — copper outlines on the jobs board, dark pills on
 * workspaces and albums — for the same idea. This is the dark pill, which is
 * the one that reads as "narrowing" rather than "going somewhere", and which
 * SegmentedTabs, for switching views, does not look like.
 */
export function FilterChip({
  label,
  on,
  icon: Icon,
  iconFilled,
  count = 0,
  total,
  opens,
  busy,
  onPress,
  onLongPress,
  accessibilityLabel,
  accessibilityHint,
}: {
  label: string;
  /** Left out for one that opens a screen rather than narrowing this one. */
  on?: boolean;
  icon?: LucideIcon;
  /** For a closed shape that means something: the heart on a client's picks. */
  iconFilled?: boolean;
  /** New things behind it. Nothing is drawn for none. */
  count?: number;
  /** How many there are behind it, all told, said quietly and in full. */
  total?: number;
  /** It opens a sheet of choices: an arrow after the words. */
  opens?: boolean;
  /** The list is being asked for again: a spinner where the arrow was. */
  busy?: boolean;
  onPress: () => void;
  /** What can be done to the thing it stands for. Say so in `accessibilityHint`. */
  onLongPress?: () => void;
  accessibilityLabel?: string;
  accessibilityHint?: string;
}) {
  // A filter can leave a list too short to scroll, which couldn’t then bring
  // hidden bars back; so a change brings them back.
  const { reveal } = useChrome();
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const iconInk = on ? palette.background : iconFilled ? palette.primary : palette.secondaryForeground;
  return (
    <PressableFade
      onLongPress={onLongPress}
      accessibilityHint={accessibilityHint}
      onPress={() => {
        onPress();
        reveal();
      }}
      // 36pt to look at, 44pt to touch.
      hitSlop={{ top: 4, bottom: 4 }}
      accessibilityRole="button"
      accessibilityState={on === undefined ? undefined : { selected: on }}
      accessibilityLabel={accessibilityLabel ?? (count > 0 ? `${label}, ${count} new` : label)}
      className={`min-h-[36px] rounded-full px-4 flex-row items-center gap-1.5 ${
        on ? 'bg-foreground' : 'bg-card border border-border'
      }`}
    >
      {Icon ? <Icon size={15} color={iconInk} fill={iconFilled ? iconInk : 'none'} /> : null}
      <Text
        numberOfLines={1}
        // A place can be a long one, and the rest of the row matters too.
        style={{ maxWidth: 180 }}
        className={`text-meta font-semibold ${on ? 'text-background' : 'text-foreground'}`}
      >
        {label}
        {INK_ROOM}
      </Text>
      {count > 0 ? (
        <Text className={`text-meta font-semibold ${on ? 'text-background' : 'text-primary'}`}>
          {count > 99 ? '99+' : count}
        </Text>
      ) : null}
      {total !== undefined ? (
        <Text className={`text-meta ${on ? 'text-background' : 'text-muted-foreground'}`}>{total.toLocaleString()}</Text>
      ) : null}
      {busy ? (
        <ActivityIndicator size="small" color={on ? palette.background : palette.primary} />
      ) : opens ? (
        <ChevronDownIcon size={14} color={on ? palette.background : palette.mutedForeground} />
      ) : null}
    </PressableFade>
  );
}
