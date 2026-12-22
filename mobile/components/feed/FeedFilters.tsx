import { useEffect, useRef } from 'react';
import { ScrollView, Text, View, useWindowDimensions } from 'react-native';
import { router } from 'expo-router';
import { BookmarkIcon, GlobeIcon, MapPinIcon, UsersIcon, type LucideIcon } from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { PressableScale } from '@/components/PressableScale';
import { FEED_KINDS, type FeedKind, type FeedScope } from '@/src/api';

for (const Icon of [BookmarkIcon, GlobeIcon, MapPinIcon, UsersIcon]) {
  cssInterop(Icon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
}

/** What the feed is narrowed to. */
export interface ShownFeed {
  scope: FeedScope;
  kind: FeedKind | undefined;
}

export const WHOLE_FEED: ShownFeed = { scope: 'everyone', kind: undefined };

/** Whose work, in the order it is offered. "Kept" is a screen of its own after them. */
const SCOPES: { value: FeedScope; label: string; icon: LucideIcon }[] = [
  { value: 'everyone', label: 'For everyone', icon: GlobeIcon },
  { value: 'connections', label: 'Connections', icon: UsersIcon },
  { value: 'near', label: 'Near you', icon: MapPinIcon },
];

/**
 * What to show, as one line of chips under the bar: whose work, what you have
 * kept, then the kinds of work. A scope and a kind can be on together
 * ("weddings near you"); a second tap on a kind lets go of it.
 */
export function FeedFilters({
  shown,
  active,
  unseen,
  onChange,
}: {
  shown: ShownFeed;
  /** False while one person's posts are on screen, when no filter is what is showing. */
  active: boolean;
  /** How many posts of your connections you have not seen. */
  unseen: number;
  onChange: (next: ShownFeed) => void;
}) {
  const row = useRef<ScrollView>(null);
  const { width } = useWindowDimensions();
  const places = useRef(new Map<string, { x: number; width: number }>());

  // The one chosen is brought to the middle of the row, so "Near you" is not
  // left half off its end with nothing to say what comes after it.
  const chosen = shown.kind ?? shown.scope;
  useEffect(() => {
    if (!active) return;
    const place = places.current.get(chosen);
    if (!place) return;
    row.current?.scrollTo({ x: Math.max(0, place.x + place.width / 2 - width / 2), animated: true });
  }, [active, chosen, width]);

  const chip = (key: string, props: Omit<ChipProps, 'onPlace'>) => (
    <Chip key={key} {...props} onPlace={(x, w) => places.current.set(key, { x, width: w })} />
  );

  return (
    <View className="bg-background">
      <ScrollView
        ref={row}
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 3, paddingBottom: 7, gap: 8 }}
      >
        {SCOPES.map(({ value, label, icon }) =>
          chip(value, {
            label,
            icon,
            on: active && shown.scope === value,
            count: value === 'connections' ? unseen : 0,
            onPress: () => onChange({ ...shown, scope: value }),
          }),
        )}
        {chip('kept', { label: 'Kept', icon: BookmarkIcon, onPress: () => router.push('/shelf/all') })}
        <View className="w-px my-[5px] mx-0.5 bg-border" />
        {FEED_KINDS.map(({ value, label }) => {
          const on = active && shown.kind === value;
          return chip(value, {
            label,
            on,
            onPress: () => onChange({ ...shown, kind: on ? undefined : value }),
          });
        })}
      </ScrollView>
    </View>
  );
}

interface ChipProps {
  label: string;
  icon?: LucideIcon;
  /** Left out for one that opens a screen rather than narrowing this one. */
  on?: boolean;
  /** New things behind it. Nothing is drawn for none. */
  count?: number;
  onPress: () => void;
  onPlace: (x: number, width: number) => void;
}

function Chip({ label, icon: Icon, on, count = 0, onPress, onPlace }: ChipProps) {
  const text = on ? 'text-background' : 'text-foreground';
  return (
    <PressableScale
      onPress={onPress}
      onLayout={(e) => onPlace(e.nativeEvent.layout.x, e.nativeEvent.layout.width)}
      scaleTo={0.95}
      // 34pt to look at, 44pt to touch.
      hitSlop={{ top: 5, bottom: 5 }}
      accessibilityRole="button"
      accessibilityState={on === undefined ? undefined : { selected: on }}
      accessibilityLabel={count > 0 ? `${label}, ${count} new` : label}
      className={`min-h-[34px] rounded-full px-[13px] flex-row items-center gap-1.5 ${on ? 'bg-foreground' : 'bg-muted'}`}
    >
      {Icon ? (
        <Icon size={15} className={on ? 'text-background' : 'text-secondary-foreground'} />
      ) : null}
      <Text className={`text-[14px] leading-5 font-semibold ${text}`}>{label}</Text>
      {count > 0 ? (
        <Text
          className={`text-[14px] leading-5 font-semibold ${on ? 'text-background' : 'text-action-soft-foreground'}`}
        >
          {count > 99 ? '99+' : count}
        </Text>
      ) : null}
    </PressableScale>
  );
}
