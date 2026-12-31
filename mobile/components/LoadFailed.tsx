import { View, Text } from 'react-native';
import { CloudOffIcon, RotateCwIcon } from 'lucide-react-native';
import { Button, TextButton } from '@/components/Button';
import { useTabObstruction } from '@/components/TabScreen';
import { useTheme } from '@/src/hooks';
import { useRevealOnMount } from '@/src/providers/ChromeProvider';
import { PALETTES } from '@/theme';

/**
 * A list that couldn’t load, said plainly.
 *
 * Every list on the phone used to fall through to its empty state when the
 * query failed, so a dropped connection or an expired session read as "No open
 * jobs right now" — a confident statement about the world, made from a failed
 * request. That is worse than an error: the reader believes it and stops
 * looking.
 *
 * It matters more since reads started requiring an account. A 401 now has the
 * same shape as a quiet weekend on the job board, and only one of those is
 * worth telling somebody about.
 */
export function LoadFailed({
  what,
  onRetry,
  compact = false,
  inline = false,
  onDark = false,
}: {
  /** What failed, in a noun phrase: "the job board", "your applications". */
  what: string;
  onRetry: () => void;
  /** As tall as it needs to be, in a list or a card, rather than filling the screen. */
  compact?: boolean;
  /** One row, for one part of a page that is otherwise there. */
  inline?: boolean;
  /** On a screen that is dark in both themes (the films, the viewer): the same, in light ink. Not with `inline`. */
  onDark?: boolean;
}) {
  // Nothing here scrolls, so it is the one place hidden bars can come back.
  useRevealOnMount();
  const obstruction = useTabObstruction();
  const { isDark } = useTheme();
  const ink = (isDark || onDark ? PALETTES.dark : PALETTES.light).mutedForeground;
  if (inline) {
    return (
      <View className="min-h-[52px] flex-row items-center gap-3 px-4">
        <CloudOffIcon size={18} color={ink} />
        <Text className="flex-1 text-muted-foreground text-meta py-2">Couldn’t load {what}</Text>
        <TextButton small label="Try again" onPress={onRetry} />
      </View>
    );
  }
  return (
    <View
      className={`items-center px-10 ${compact ? 'py-8' : 'flex-1 justify-center'}`}
      // Centred in what can be seen, not in a frame that runs under the tab bar.
      style={compact ? undefined : { paddingBottom: obstruction }}
    >
      <CloudOffIcon size={compact ? 24 : 30} color={ink} />
      <Text accessibilityRole="header" className={`${onDark ? 'text-white' : 'text-foreground'} text-heading font-bold mt-3 text-center`}>
        Couldn’t load {what}
      </Text>
      <Text className={`${onDark ? 'text-white/65' : 'text-muted-foreground'} text-meta text-center mt-1.5`}>
        Check your connection and try again.
      </Text>
      <Button tone="quiet" onDark={onDark} icon={RotateCwIcon} label="Try again" onPress={onRetry} className="mt-5" />
    </View>
  );
}
