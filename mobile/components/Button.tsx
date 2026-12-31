import { ActivityIndicator, Pressable, Text, View, type Insets } from 'react-native';
import { Trash2Icon, type LucideIcon } from 'lucide-react-native';
import { useTheme } from '@/src/hooks';
import { INK_ROOM } from '@/src/lib/ink-room';
import { PALETTES, type Palette } from '@/theme';

/**
 * The app's buttons: one look for each job.
 *
 * There were 112 filled buttons in 31 mixes of height, corner and text, most of
 * them drawn where they stood. These are the ones there are:
 *
 *   Button       a filled button: main, quiet or danger, in three sizes
 *   TextButton   words alone: "See all", "Forgot password?", "Delete album"
 *   IconButton   an icon alone, 44 by 44
 *
 * Two side by side: the quiet one on the left, the main one on the right.
 */

export type ButtonTone = 'main' | 'quiet' | 'danger';
export type ButtonSize = 'lg' | 'md' | 'sm';

function usePalette(): Palette {
  const { isDark } = useTheme();
  return isDark ? PALETTES.dark : PALETTES.light;
}

/** `lg` is the action of a screen or form, `md` one inside a page or card, `sm` one on a row. */
const SHAPE: Record<ButtonSize, string> = {
  lg: 'min-h-[52px] px-2.5 rounded-[14px]',
  md: 'min-h-[44px] px-2.5 rounded-[14px]',
  sm: 'min-h-[36px] px-2 rounded-full',
};
/**
 * The other half of the space at the sides, which the spinner takes while it
 * works: "Cancelling…" was cut in half a small phone's width. Inside, so that
 * two buttons sharing a row stay the same width.
 */
const INSET: Record<ButtonSize, string> = { lg: 'px-2.5', md: 'px-2.5', sm: 'px-2' };
const WORDS: Record<ButtonSize, string> = { lg: 'text-control', md: 'text-body', sm: 'text-meta' };
const ICON: Record<ButtonSize, number> = { lg: 18, md: 17, sm: 15 };

/** A small button is 36 to look at and 44 to touch. */
const SMALL_REACH: Insets = { top: 4, bottom: 4, left: 4, right: 4 };

function looks(tone: ButtonTone, size: ButtonSize, palette: Palette): { fill: string; words: string; ink: string } {
  if (tone === 'quiet') return { fill: 'bg-muted', words: 'text-foreground', ink: palette.foreground };
  if (tone === 'danger') {
    return size === 'sm'
      ? { fill: 'bg-muted', words: 'text-destructive', ink: palette.destructive }
      : { fill: 'bg-destructive-solid', words: 'text-destructive-foreground', ink: palette.destructiveForeground };
  }
  return size === 'sm'
    ? { fill: 'bg-action-soft', words: 'text-action-soft-foreground', ink: palette.actionSoftForeground }
    : { fill: 'bg-action', words: 'text-action-foreground', ink: palette.actionForeground };
}

/** Light ink for a dark room, whatever the theme: see `onDark`. */
const ON_DARK = { fill: 'bg-white/15', words: 'text-white', ink: '#FFFFFF' };
const ON_DARK_OFF = { fill: 'bg-white/10', words: 'text-white/65', ink: 'rgba(255, 255, 255, 0.65)' };

export function Button({
  label,
  onPress,
  onLongPress,
  tone = 'main',
  size = 'md',
  icon: Icon,
  busy,
  disabled,
  onDark,
  className = '',
  accessibilityLabel,
  accessibilityHint,
  testID,
}: {
  label: string;
  onPress: () => void;
  /** On a chat card, where holding anywhere opens the message's menu. */
  onLongPress?: () => void;
  tone?: ButtonTone;
  size?: ButtonSize;
  icon?: LucideIcon;
  /** What it says while it works: "Saving…". It keeps its colour and shows a spinner. */
  busy?: string | false | null;
  /** Cannot be pressed yet: solid grey, never a faded terracotta. */
  disabled?: boolean;
  /**
   * On a screen that is dark in both themes: the viewer, the films, a player.
   * For the quiet tone and the disabled look, whose fill and words are the
   * theme's own; the filled ones read the same there.
   */
  onDark?: boolean;
  /** Where it sits: `flex-1`, `self-start`, a margin. Never how it looks. */
  className?: string;
  /** When the words alone say too little: "Accept Ana's request". */
  accessibilityLabel?: string;
  accessibilityHint?: string;
  testID?: string;
}) {
  const palette = usePalette();
  const off = !!disabled && !busy;
  const { fill, words, ink } = off
    ? onDark
      ? ON_DARK_OFF
      : { fill: 'bg-muted', words: 'text-muted-foreground', ink: palette.mutedForeground }
    : onDark && tone === 'quiet'
      ? ON_DARK
      : looks(tone, size, palette);
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      delayLongPress={300}
      disabled={off || !!busy}
      hitSlop={size === 'sm' ? SMALL_REACH : undefined}
      accessibilityRole="button"
      accessibilityLabel={busy || accessibilityLabel || label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: off || !!busy, busy: !!busy }}
      testID={testID}
      className={`${SHAPE[size]} ${fill} flex-row items-center justify-center active:opacity-60 ${className}`}
    >
      <View className={`flex-row items-center justify-center gap-2 shrink ${busy ? '' : INSET[size]}`}>
        {busy ? <ActivityIndicator size="small" color={ink} /> : Icon ? <Icon size={ICON[size]} color={ink} /> : null}
        <Text
          numberOfLines={1}
          maxFontSizeMultiplier={1.6}
          textBreakStrategy="simple"
          className={`${WORDS[size]} ${words} font-semibold text-center shrink`}
        >
          {busy || label}
          {INK_ROOM}
        </Text>
      </View>
    </Pressable>
  );
}

/**
 * Words that do something, with no fill: "See all", "Send a new code". 44 to
 * the finger. In red, with a bin, it is the "Delete…" at the end of a page.
 */
export function TextButton({
  label,
  onPress,
  tone = 'link',
  small,
  icon,
  busy,
  disabled,
  className = '',
  accessibilityLabel,
  accessibilityHint,
}: {
  label: string;
  onPress: () => void;
  /** `quiet` is for a second way out: "Not now". */
  tone?: 'link' | 'quiet' | 'danger';
  /** Beside a line of supporting text rather than on its own. */
  small?: boolean;
  /** A bin by default when it is `danger`; `null` for none. */
  icon?: LucideIcon | null;
  busy?: string | false | null;
  disabled?: boolean;
  className?: string;
  accessibilityLabel?: string;
  accessibilityHint?: string;
}) {
  const palette = usePalette();
  const off = !!disabled || !!busy;
  const Icon = icon === undefined && tone === 'danger' ? Trash2Icon : icon;
  const [words, ink] = disabled
    ? ['text-muted-foreground', palette.mutedForeground]
    : tone === 'danger'
      ? ['text-destructive', palette.destructive]
      : tone === 'quiet'
        ? ['text-muted-foreground', palette.mutedForeground]
        : ['text-primary', palette.primary];
  return (
    <Pressable
      onPress={onPress}
      disabled={off}
      accessibilityRole="button"
      accessibilityLabel={busy || accessibilityLabel || label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: off, busy: !!busy }}
      className={`min-h-[44px] flex-row items-center justify-center gap-2 active:opacity-60 ${className}`}
    >
      {busy ? <ActivityIndicator size="small" color={ink} /> : Icon ? <Icon size={small ? 15 : 17} color={ink} /> : null}
      <Text textBreakStrategy="simple" className={`${small ? 'text-meta' : 'text-body'} ${words} font-semibold shrink`}>
        {busy || label}
        {INK_ROOM}
      </Text>
    </Pressable>
  );
}

/** An icon alone: 44 by 44, a 20-point icon, and a name for a screen reader. */
export function IconButton({
  icon: Icon,
  label,
  onPress,
  tone = 'plain',
  filled,
  disabled,
  busy,
  color,
  selected,
  badge,
  className = '',
  accessibilityHint,
}: {
  icon: LucideIcon;
  /** What it does, read out: there are no words on it. */
  label: string;
  onPress: () => void;
  tone?: 'plain' | 'muted' | 'danger';
  /** On a quiet square: a back button, or one that stands beside a field. The square goes while it is off. */
  filled?: boolean;
  disabled?: boolean;
  busy?: boolean;
  /** Over a photo or on the dark editor, where the theme's ink is wrong. */
  color?: string;
  /** For one that stays on: a filter, a mute. */
  selected?: boolean;
  /** Something to look at behind it. */
  badge?: boolean;
  className?: string;
  accessibilityHint?: string;
}) {
  const palette = usePalette();
  const ink =
    color ?? (disabled || tone === 'muted' ? palette.mutedForeground : tone === 'danger' ? palette.destructive : palette.foreground);
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || busy}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: !!disabled, busy: !!busy, ...(selected === undefined ? {} : { selected }) }}
      className={`w-[44px] h-[44px] rounded-[14px] items-center justify-center active:opacity-60 ${filled && !disabled ? 'bg-muted' : ''} ${className}`}
    >
      {busy ? <ActivityIndicator size="small" color={ink} /> : <Icon size={20} color={ink} />}
      {badge ? <View className="absolute top-2 right-2 w-2 h-2 rounded-full bg-action" /> : null}
    </Pressable>
  );
}
