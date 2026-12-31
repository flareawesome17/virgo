import { Text, View } from 'react-native';
import type { LucideIcon } from 'lucide-react-native';
import { Button, TextButton } from '@/components/Button';
import { useTheme } from '@/src/hooks';
import { useRevealOnMount } from '@/src/providers/ChromeProvider';
import { PALETTES, softFill } from '@/theme';

/**
 * What a screen says when there is nothing in it yet.
 *
 * One look for all of them. They had grown five: icons in tinted circles of
 * three sizes or in no circle at all, titles from 15 to 18 points, and
 * buttons in the action colour, in a hard-coded copper, and with icons or
 * without. What stays is what each one is for — saying what will be here, and
 * the one way to make the first of it.
 *
 * Not for a failed load: that is LoadFailed, which says so and offers a retry.
 * "Nothing here" on a failure tells somebody their work is gone.
 */
export function EmptyState({
  icon: Icon,
  title,
  body,
  action,
  secondary,
  compact,
  fill,
  onDark,
}: {
  icon: LucideIcon;
  title: string;
  body?: string;
  /** The one way forward, if there is one. */
  action?: { label: string; onPress: () => void; icon?: LucideIcon };
  /** A quieter second way, as a text link. */
  secondary?: { label: string; onPress: () => void };
  /** In a sheet or a card, where a page's worth of room would be too much. */
  compact?: boolean;
  /** Alone on its page: in the middle of it. Under a search or other content it stays just below that. In a list, the content needs flexGrow 1. */
  fill?: boolean;
  /** On a screen that is dark in both themes (the films, the viewer): the same, in light ink. Not with `secondary`. */
  onDark?: boolean;
}) {
  // Nothing here scrolls, so it is the one place hidden bars can come back.
  useRevealOnMount();
  const { isDark } = useTheme();
  const ink = (isDark || onDark ? PALETTES.dark : PALETTES.light).primary;

  return (
    <View className={`items-center px-10 ${compact ? 'py-8' : 'py-12'} ${fill ? 'grow justify-center' : ''}`}>
      <View
        className={`rounded-full items-center justify-center ${compact ? 'w-12 h-12' : 'w-16 h-16'}`}
        style={{ backgroundColor: softFill(ink) }}
      >
        <Icon size={compact ? 22 : 26} color={ink} />
      </View>
      <Text accessibilityRole="header" className={`${onDark ? 'text-white' : 'text-foreground'} text-heading font-bold text-center mt-4`}>
        {title}
      </Text>
      {body ? (
        <Text className={`${onDark ? 'text-white/65' : 'text-muted-foreground'} text-meta text-center mt-1.5`}>{body}</Text>
      ) : null}
      {action ? <Button label={action.label} icon={action.icon} onPress={action.onPress} className="mt-5" /> : null}
      {secondary ? <TextButton label={secondary.label} onPress={secondary.onPress} className="mt-2 px-3" /> : null}
    </View>
  );
}
