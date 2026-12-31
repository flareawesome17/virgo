import { useRef, type ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { RotateCcwIcon, type LucideIcon } from 'lucide-react-native';
import { BottomSheet } from '@/components/BottomSheet';
import { TextButton } from '@/components/Button';
import { ListRow } from '@/components/ListRow';
import { SheetHeader } from '@/components/SheetHeader';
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

/** What can be done with one message, and what each does to it. */
export interface MessageQuestion {
  title: string;
  /** The message's own words, or what each choice does. */
  note: string;
  actions: { icon: LucideIcon; label: string; danger?: boolean; onPress: () => void }[];
  /** The way out: "Close" where "Cancel" could be read as stopping the send. */
  leave?: string;
}

/** As much of a message as tells you which one it is. */
export function firstWords(body: string): string {
  return body.length > 160 ? `${body.slice(0, 160).trimEnd()}…` : body;
}

/**
 * The choices for one message, in a sheet: retry, copy or discard one that
 * did not go, or delete a sent one for you or for everyone. They were alerts
 * with three buttons, which Android stacks in its own order.
 *
 * What was picked runs once the sheet has gone, as in every menu.
 */
export function MessageChoices({ question, onClose }: { question: MessageQuestion | null; onClose: () => void }) {
  const chosen = useRef<(() => void) | null>(null);
  const runChosen = () => {
    const run = chosen.current;
    chosen.current = null;
    run?.();
  };
  return (
    <BottomSheet visible={!!question} onClose={onClose} onClosed={runChosen}>
      {question ? (
        <>
          <SheetHeader title={question.title} note={question.note} />
          {question.actions.map((action) => (
            <ListRow
              key={action.label}
              sheet
              icon={action.icon}
              title={action.label}
              danger={action.danger}
              onPress={() => {
                chosen.current = action.onPress;
                onClose();
              }}
            />
          ))}
          <TextButton tone="quiet" label={question.leave ?? 'Cancel'} onPress={onClose} className="mx-5" />
        </>
      ) : null}
    </BottomSheet>
  );
}
