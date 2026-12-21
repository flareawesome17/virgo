import type { ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { RotateCcwIcon } from 'lucide-react-native';
import { useTheme } from '@/src/hooks';
import { PALETTES } from '@/theme';

const RETRY = 36;
const GAP = 8;

/**
 * The dashed outline a message that did not go wears, in the destructive
 * colour. Spread into a bubble's style.
 */
export function notSentOutline(isDark: boolean) {
  return {
    borderWidth: 1.5,
    borderStyle: 'dashed' as const,
    borderColor: (isDark ? PALETTES.dark : PALETTES.light).destructive,
  };
}

/**
 * A message of yours that did not go (board 300): the bubble, a round retry
 * button beside it you can't miss, and "Not sent" under it in the destructive
 * colour. It was the same bubble as a sent one with an 11pt "tap to retry".
 *
 * The bubble itself draws the dashed outline (see notSentOutline), as only it
 * knows its own shape. With no `onRetry` — something the server turned down,
 * which would only be turned down again — there is no button.
 */
export function NotSentFrame({
  children,
  onRetry,
  words = 'Not sent',
}: {
  children: ReactNode;
  onRetry?: () => void;
  /** What went wrong, when there is more to say than "Not sent". */
  words?: string;
}) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;

  return (
    <View className="items-end">
      <View className="self-stretch flex-row items-center justify-end" style={{ gap: GAP }}>
        <View className="items-end" style={{ flexShrink: 1, maxWidth: onRetry ? '72%' : '80%' }}>
          {children}
        </View>
        {onRetry ? (
          <Pressable
            onPress={onRetry}
            accessibilityRole="button"
            accessibilityLabel="Retry sending"
            hitSlop={4}
            className="rounded-full bg-destructive-solid items-center justify-center active:opacity-60"
            style={{ width: RETRY, height: RETRY }}
          >
            <RotateCcwIcon size={18} color={palette.destructiveForeground} strokeWidth={2.25} />
          </Pressable>
        ) : null}
      </View>
      <Text
        className="text-destructive text-meta font-semibold mt-1"
        style={{ marginRight: onRetry ? RETRY + GAP : 4 }}
      >
        {words}
      </Text>
    </View>
  );
}
