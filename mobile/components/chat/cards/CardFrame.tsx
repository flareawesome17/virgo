import type { ReactNode, Ref } from 'react';
import { Pressable, Text, View, useWindowDimensions, type AccessibilityActionEvent } from 'react-native';
import type { LucideIcon } from 'lucide-react-native';
import { Button } from '@/components/Button';
import { PAGE_MARGIN } from '@/src/lib/layout';
import { BUBBLE_SHARE } from '../LinkPreviewCard';

/** How wide a card on someone's side is, as on the boards; never past BUBBLE_SHARE of the thread. */
export const CARD_WIDTH = 280;

/**
 * The thread's own long-press, offered to a screen reader on whatever part
 * of a card reads it out.
 */
export function holdActions(onHold: () => void) {
  return {
    accessibilityActions: [{ name: 'longpress', label: 'Message actions' }],
    onAccessibilityAction: (e: AccessibilityActionEvent) => {
      if (e.nativeEvent.actionName === 'longpress') onHold();
    },
  };
}

/**
 * The outside of a card on someone's side: its corners, and the accent's edge
 * on yours or a hairline on theirs. The card shown while one is on its way
 * wears it too, so it does not change shape when it is sent.
 */
export function cardEdge(mine: boolean) {
  return {
    className: mine ? 'border-[1.5px] border-action' : 'border border-border/40',
    style: {
      borderRadius: 20,
      borderBottomRightRadius: mine ? 6 : 20,
      borderBottomLeftRadius: mine ? 20 : 6,
    },
  };
}

/** As wide as asked, and never past BUBBLE_SHARE of the thread. */
export function useCardWidth(width: number): number {
  const { width: windowWidth } = useWindowDimensions();
  return Math.min(width, Math.floor((windowWidth - PAGE_MARGIN * 2) * BUBBLE_SHARE));
}

/**
 * Where a shared card sits: on its sender's side like their own line, with
 * the sender's name over it in a group, its reactions under it, and when it
 * was sent. Yours has the accent's edge, as a pay card does; theirs a
 * hairline, like their bubbles. A centred card (a booking) is nobody's side
 * and fills the width, as the job-accepted card does.
 *
 * With `onPress` the whole card is the button and reads as one thing. Without
 * it, the card's own buttons are reachable one by one, and the card's words
 * go on whatever the card marks with `holdActions`.
 */
export function CardFrame({
  ref,
  mine,
  centred = false,
  senderName,
  meta,
  width = CARD_WIDTH,
  padded = true,
  onPress,
  onHold,
  label,
  hint,
  pills,
  children,
}: {
  /** What the thread measures to lift it in place. */
  ref?: Ref<View>;
  mine: boolean;
  centred?: boolean;
  /** Over the card, in a group, for the first of a run from one person. */
  senderName?: string | null;
  /** Under it: when, and for yours how far it has got. */
  meta: string;
  width?: number;
  /** False for a card whose pictures run to its edges. */
  padded?: boolean;
  onPress?: () => void;
  onHold: () => void;
  /** With `onPress`: what a screen reader says for the whole card. */
  label?: string;
  hint?: string;
  pills: ReactNode;
  children: ReactNode;
}) {
  const side = useCardWidth(width);
  const edge = cardEdge(mine);
  const whole = !!onPress;

  return (
    <View className={centred ? 'items-stretch' : mine ? 'items-end' : 'items-start'}>
      {senderName && !centred ? (
        <Text className="text-muted-foreground text-meta mb-0.5 ml-1" numberOfLines={1}>
          {senderName}
        </Text>
      ) : null}
      <Pressable
        ref={ref}
        onPress={onPress}
        onLongPress={onHold}
        delayLongPress={300}
        accessible={whole}
        accessibilityRole={whole ? 'button' : undefined}
        accessibilityLabel={whole ? `${label ?? ''}, ${meta}` : undefined}
        accessibilityHint={whole ? hint : undefined}
        {...(whole ? holdActions(onHold) : {})}
        className={`bg-card overflow-hidden ${whole ? 'active:opacity-60' : ''} ${
          centred ? 'my-1.5 border border-border/40' : edge.className
        } ${padded ? 'p-4' : ''}`}
        style={centred ? { borderRadius: 20 } : { width: side, ...edge.style }}
      >
        {children}
      </Pressable>
      {pills}
      <Text
        className={`text-muted-foreground text-meta mt-1 mx-1 ${centred ? 'text-center' : ''}`}
        importantForAccessibility="no"
        accessibilityElementsHidden
      >
        {meta}
      </Text>
    </View>
  );
}

/** The small grey line that says what kind of card it is: an icon and a word. */
export function CardKindLabel({
  icon: Icon,
  label,
  right,
}: {
  /** Registered with cssInterop by CARD_ICON. */
  icon: LucideIcon;
  label: string;
  /** On the right: a status word. */
  right?: ReactNode;
}) {
  return (
    <View className="flex-row items-center gap-1.5">
      <Icon size={14} className="text-muted-foreground" />
      <Text className="flex-1 text-muted-foreground text-meta font-bold" numberOfLines={1}>
        {label}
      </Text>
      {right}
    </View>
  );
}

/** A quiet button across a card: "View job", "Open booking". */
export function CardButton({
  label,
  onPress,
  onHold,
  disabled,
  accessibilityLabel,
}: {
  label: string;
  onPress: () => void;
  onHold: () => void;
  disabled?: boolean;
  accessibilityLabel?: string;
}) {
  return (
    <Button
      tone="quiet"
      label={label}
      onPress={onPress}
      onLongPress={onHold}
      disabled={disabled}
      accessibilityLabel={accessibilityLabel}
      className="mt-3"
    />
  );
}

/** What a card says when the thing it shows is gone, or no longer its sender's to show. */
export function CardGone({ words }: { words: string }) {
  return <Text className="text-muted-foreground text-meta italic">{words}</Text>;
}
