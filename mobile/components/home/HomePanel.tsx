import type { ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { UsersIcon, type LucideIcon } from 'lucide-react-native';
import { PersonFace } from '@/components/PersonFace';
import { useTheme } from '@/src/hooks';
import { PALETTES } from '@/theme';

/**
 * What Home is built from: panels the width of the screen with a strip of the
 * page between them, and rows that lead with a face.
 *
 * Panels rather than cards, as on the Feed: a day reads downwards, and a
 * border around each part of it made the screen a wall of boxes.
 */
export function Panel({ children, className = 'pt-4 pb-1.5' }: { children: ReactNode; className?: string }) {
  return <View className={`mt-2 bg-card ${className}`}>{children}</View>;
}

/** A panel's title, how many things are in it, and where the rest are. */
export function PanelTitle({
  title,
  count,
  link,
}: {
  title: string;
  count?: number;
  link?: { label: string; onPress: () => void };
}) {
  return (
    <View className="min-h-[22px] flex-row items-center gap-2 px-4">
      <Text
        accessibilityRole="header"
        accessibilityLabel={count ? `${title}, ${count}` : title}
        className="shrink text-foreground text-heading font-bold tracking-tight"
      >
        {title}
      </Text>
      {count ? (
        <View
          className="min-w-[20px] min-h-[20px] px-1.5 rounded-full bg-action items-center justify-center"
          importantForAccessibility="no-hide-descendants"
          accessibilityElementsHidden
        >
          <Text maxFontSizeMultiplier={1.3} className="text-action-foreground text-eyebrow font-bold">
            {count}
          </Text>
        </View>
      ) : null}
      <View className="flex-1" />
      {link ? (
        <Pressable
          onPress={link.onPress}
          accessibilityRole="button"
          hitSlop={{ top: 12, bottom: 12, left: 16, right: 16 }}
          className="active:opacity-60"
        >
          <Text className="text-primary text-body font-semibold">{link.label}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/**
 * One line: who or what it is about, two lines of words, and the one button
 * that deals with it. The row opens the thing; the button does the thing.
 */
export function HomeRow({
  lead,
  title,
  sub,
  end,
  onPress,
  divided = false,
  accessibilityLabel,
}: {
  lead: ReactNode;
  title: string;
  sub?: string | null;
  end?: ReactNode;
  onPress?: () => void;
  divided?: boolean;
  accessibilityLabel?: string;
}) {
  return (
    <View className={`mx-4 min-h-[68px] flex-row items-center gap-3 ${divided ? 'border-t border-border/40' : ''}`}>
      <Pressable
        onPress={onPress}
        disabled={!onPress}
        accessibilityRole={onPress ? 'button' : undefined}
        accessibilityLabel={accessibilityLabel ?? [title, sub].filter(Boolean).join('. ')}
        className="flex-1 min-h-[68px] flex-row items-center gap-3 py-2.5 active:opacity-60"
      >
        {lead}
        <View className="flex-1 min-w-0">
          <Text numberOfLines={2} className="text-foreground text-body leading-5 font-semibold">
            {title}
          </Text>
          {sub ? (
            <Text numberOfLines={1} className="text-muted-foreground text-meta">
              {sub}
            </Text>
          ) : null}
        </View>
      </Pressable>
      {end}
    </View>
  );
}

/** The row's one button. 36 tall as drawn, 44 to the finger. */
export function RowButton({
  label,
  accessibilityLabel,
  onPress,
  disabled,
}: {
  label: string;
  /** With whom or what: five buttons called Reply are one button to VoiceOver. */
  accessibilityLabel: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      hitSlop={{ top: 6, bottom: 6, left: 4, right: 8 }}
      className={`min-h-9 px-[15px] rounded-full bg-action-soft items-center justify-center active:opacity-60 ${
        disabled ? 'opacity-50' : ''
      }`}
    >
      <Text maxFontSizeMultiplier={1.4} className="text-action-soft-foreground text-body font-semibold">
        {label}
      </Text>
    </Pressable>
  );
}

const LEAD_TILE = {
  plain: 'bg-muted',
  destructive: 'bg-destructive/10',
  done: 'bg-success/15',
} as const;

/** A thing rather than a person, at the front of a row. */
export function LeadTile({ icon: Icon, tone = 'plain' }: { icon: LucideIcon; tone?: keyof typeof LEAD_TILE }) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const color = { plain: palette.secondaryForeground, destructive: palette.destructive, done: palette.success }[tone];
  return (
    <View className={`w-[46px] h-[46px] rounded-[14px] items-center justify-center ${LEAD_TILE[tone]}`}>
      <Icon size={21} color={color} />
    </View>
  );
}

/** Two people, one behind the other, in the space one takes. */
export function LeadFaces({ people }: { people: { name: string; url: string | null }[] }) {
  // Who they are is still being asked, or could not be.
  if (people.length === 0) return <LeadTile icon={UsersIcon} />;
  if (people.length === 1) return <PersonFace name={people[0].name} url={people[0].url} size={46} />;
  return (
    <View style={{ width: 46, height: 46 }}>
      <PersonFace name={people[0].name} url={people[0].url} size={32} />
      <View className="absolute right-0 bottom-0 rounded-full border-2 border-card">
        <PersonFace name={people[1].name} url={people[1].url} size={32} />
      </View>
    </View>
  );
}
