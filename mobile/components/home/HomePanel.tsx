import type { ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { UsersIcon, type LucideIcon } from 'lucide-react-native';
import { TextButton } from '@/components/Button';
import { LoadFailed } from '@/components/LoadFailed';
import { PersonFace } from '@/components/PersonFace';
import { useTheme } from '@/src/hooks';
import { CARD_PADDING } from '@/src/lib/layout';
import { PALETTES } from '@/theme';

/**
 * What Home is built from: panels the width of the screen with a strip of the
 * page between them, and rows that lead with a face.
 *
 * Panels rather than cards, as on the Feed: a day reads downwards, and a
 * border around each part of it made the screen a wall of boxes.
 *
 * Everything in one starts at the page's margin (`px-5`), in line with the
 * cover's words. The title is a SectionHeading with `px-5`.
 */
export function Panel({ children, className = 'pt-4 pb-1.5' }: { children: ReactNode; className?: string }) {
  return <View className={`mt-2 bg-card ${className}`}>{children}</View>;
}

/**
 * One line: who or what it is about, two lines of words, and the one button
 * that deals with it. The row opens the thing; the button does the thing, so
 * they sit side by side: a button inside a button cannot be reached by
 * VoiceOver.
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
    <View className={`mx-5 min-h-[68px] flex-row items-center gap-3 ${divided ? 'border-t border-border/40' : ''}`}>
      <Pressable
        onPress={onPress}
        disabled={!onPress}
        accessibilityRole={onPress ? 'button' : undefined}
        accessibilityLabel={accessibilityLabel ?? [title, sub].filter(Boolean).join('. ')}
        className="flex-1 min-h-[68px] flex-row items-center gap-3 py-2.5 active:opacity-60"
      >
        {lead}
        <View className="flex-1 min-w-0">
          <Text numberOfLines={2} className="text-foreground text-body font-semibold">
            {title}
          </Text>
          {sub ? (
            <Text numberOfLines={2} className="text-muted-foreground text-meta">
              {sub}
            </Text>
          ) : null}
        </View>
      </Pressable>
      {end}
    </View>
  );
}

/** The rest of a panel's rows, in words across its foot: "Show 5 more". */
export function PanelMore({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <View className="mx-5 border-t border-border/40">
      <TextButton label={label} onPress={onPress} />
    </View>
  );
}

/** What a panel could not load, in one row, with the way to ask again. */
export function PanelFailed({ what, onRetry, divided = false }: { what: string; onRetry: () => void; divided?: boolean }) {
  return (
    <View className={`mx-5 ${divided ? 'border-t border-border/40' : ''}`}>
      {/* LoadFailed brings a card's margin; a panel has the page's already. */}
      <View style={{ marginHorizontal: -CARD_PADDING }}>
        <LoadFailed what={what} onRetry={onRetry} inline />
      </View>
    </View>
  );
}

const LEAD_TILE = {
  plain: 'bg-muted',
  destructive: 'bg-destructive/10',
  done: 'bg-success/10',
} as const;

/** A thing rather than a person, at the front of a row. */
export function LeadTile({ icon: Icon, tone = 'plain' }: { icon: LucideIcon; tone?: keyof typeof LEAD_TILE }) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const color = { plain: palette.secondaryForeground, destructive: palette.destructive, done: palette.success }[tone];
  return (
    <View className={`w-[46px] h-[46px] rounded-[14px] items-center justify-center ${LEAD_TILE[tone]}`}>
      <Icon size={20} color={color} />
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
