import { useEffect, useRef, type ReactNode } from 'react';
import { ScrollView, View, useWindowDimensions } from 'react-native';
import { router } from 'expo-router';
import { BookmarkIcon, GlobeIcon, MapPinIcon, UsersIcon, type LucideIcon } from 'lucide-react-native';
import { FilterChip } from '@/components/FilterChip';
import { FEED_KINDS, type FeedKind, type FeedScope } from '@/src/api';
import { PAGE_MARGIN } from '@/src/lib/layout';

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

  /** Remembers where in the row it landed, for the scroll above. */
  const placed = (key: string, chip: ReactNode) => (
    <View
      key={key}
      onLayout={({ nativeEvent: { layout } }) =>
        places.current.set(key, { x: layout.x, width: layout.width })
      }
    >
      {chip}
    </View>
  );

  return (
    <View className="bg-background">
      <ScrollView
        ref={row}
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingHorizontal: PAGE_MARGIN, paddingTop: 4, paddingBottom: 7, gap: 8 }}
      >
        {SCOPES.map(({ value, label, icon }) =>
          placed(
            value,
            <FilterChip
              label={label}
              icon={icon}
              on={active && shown.scope === value}
              count={value === 'connections' ? unseen : 0}
              onPress={() => onChange({ ...shown, scope: value })}
            />,
          ),
        )}
        <FilterChip label="Kept" icon={BookmarkIcon} onPress={() => router.push('/shelf/all')} />
        <View className="w-px my-[5px] mx-0.5 bg-border" />
        {FEED_KINDS.map(({ value, label }) => {
          const on = active && shown.kind === value;
          return placed(
            value,
            <FilterChip
              label={label}
              on={on}
              onPress={() => onChange({ ...shown, kind: on ? undefined : value })}
            />,
          );
        })}
      </ScrollView>
    </View>
  );
}
