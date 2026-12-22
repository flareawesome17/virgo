/**
 * One photo of a shoot from the computer (board 222, with board 224's view):
 * cull it (pick, reject, stars), swipe for the next, then Edit. The picks and
 * stars go back to the computer; so does the edit.
 */
import { useMemo, useRef, useState } from 'react';
import { FlatList, Text, View, useWindowDimensions, type ViewToken } from 'react-native';
import { Pressable } from '@/components/pressable';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { Image } from 'expo-image';
import * as Haptics from 'expo-haptics';
import { ChevronLeftIcon, CheckIcon, MonitorIcon, SlidersHorizontalIcon, StarIcon, XIcon } from 'lucide-react-native';
import { EDITOR } from '@/components/photo-edit/theme';
import type { ShootFlag, ShootItem } from '@/src/api/endpoints/shoots';
import { handToEditor } from '@/src/lib/photo-edit/editor-handoff';
import { markShootPhoto, markedItem, shootCopy, shootFile, shootLoupe, useComputerShoot } from '@/src/lib/photo-edit/offline/computer-shoots';

const GOLD = '#E8C36A';

function when(taken: string | null): string | null {
  if (!taken) return null;
  // The camera's wall clock, no zone: shown as written.
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(taken);
  if (!match) return null;
  const [, y, m, d, h, min] = match;
  const date = new Date(Number(y), Number(m) - 1, Number(d), Number(h), Number(min));
  return `${date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}, ${date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`;
}

export default function ShootLoupe() {
  const { share, index: start } = useLocalSearchParams<{ share: string; index: string }>();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const status = useComputerShoot(share);
  const [order] = useState<number[]>(() => shootLoupe());
  const list = useMemo(() => {
    if (!status) return [];
    const byId = new Map(status.shoot.items.map((item) => [item.localId, markedItem(status.shoot, item)]));
    return order.map((id) => byId.get(id)).filter((item): item is ShootItem => !!item);
  }, [status, order]);
  const [index, setIndex] = useState(() => Math.max(0, Math.min(order.length - 1, Number(start) || 0)));
  const item = list[Math.min(index, list.length - 1)];
  const pageHeight = height - insets.top - 56 - 138 - 82 - insets.bottom;

  const onViewable = useRef(({ viewableItems }: { viewableItems: ViewToken[] }) => {
    const first = viewableItems[0];
    if (first?.index != null) setIndex(first.index);
  }).current;

  if (!status || !item) {
    return (
      <View style={{ flex: 1, backgroundColor: EDITOR.background, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32, gap: 16 }}>
        <Text style={{ color: EDITOR.muted, textAlign: 'center' }}>This photo isn’t on the phone any more. The computer may have stopped sending its shoot.</Text>
        <Pressable className="active:opacity-60" onPress={() => router.back()} accessibilityRole="button">
          <Text style={{ color: EDITOR.accent, fontWeight: '700' }}>Back</Text>
        </Pressable>
      </View>
    );
  }

  const flag = (value: ShootFlag) => {
    void Haptics.selectionAsync();
    markShootPhoto(status.shoot.share.id, item.localId, { flag: item.flag === value ? 0 : value });
  };
  const rate = (stars: number) => {
    void Haptics.selectionAsync();
    markShootPhoto(status.shoot.share.id, item.localId, { rating: item.rating === stars ? 0 : stars });
  };
  const edit = () => {
    const file = shootFile(status.shoot, item);
    handToEditor({ file, albumId: '', albumName: null });
    router.push(`/photo-editor/edit?key=${encodeURIComponent(file.key)}`);
  };
  const taken = when(item.taken);

  return (
    <View style={{ flex: 1, backgroundColor: EDITOR.background, paddingTop: insets.top }}>
      <StatusBar style="light" />
      <View style={{ height: 56, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8 }}>
        <Pressable className="active:opacity-60" onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Back to the shoot" style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
          <ChevronLeftIcon size={26} color={EDITOR.text} />
        </Pressable>
        <View style={{ flex: 1, alignItems: 'center' }}>
          <Text numberOfLines={1} style={{ color: EDITOR.text, fontSize: 15, fontWeight: '600' }}>
            {item.name}
          </Text>
          <Text numberOfLines={1} style={{ color: EDITOR.muted, fontSize: 12 }}>
            {taken ? `${taken} · ` : ''}
            {(index + 1).toLocaleString('en-US')} of {list.length.toLocaleString('en-US')}
          </Text>
        </View>
        <View style={{ width: 44 }} />
      </View>

      <FlatList
        data={list}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        initialScrollIndex={Math.min(index, list.length - 1)}
        getItemLayout={(_, i) => ({ length: width, offset: width * i, index: i })}
        keyExtractor={(entry) => entry.key}
        onViewableItemsChanged={onViewable}
        viewabilityConfig={{ itemVisiblePercentThreshold: 60 }}
        windowSize={3}
        style={{ flexGrow: 0, height: pageHeight }}
        renderItem={({ item: entry }) => {
          const uri = shootCopy(entry.key) ?? entry.url;
          return (
            <View style={{ width, height: pageHeight, alignItems: 'center', justifyContent: 'center' }}>
              {uri ? (
                <Image source={{ uri }} contentFit="contain" recyclingKey={entry.key} style={{ width: '100%', height: '100%', opacity: entry.flag === -1 ? 0.45 : 1 }} accessibilityLabel={entry.name} />
              ) : (
                <Text style={{ color: EDITOR.muted }}>Still coming down from the computer.</Text>
              )}
            </View>
          );
        }}
      />

      <View style={{ height: 138, alignItems: 'center', gap: 14, paddingTop: 14 }}>
        <View accessibilityRole="radiogroup" accessibilityLabel="Flag" style={{ flexDirection: 'row', gap: 10 }}>
          {(
            [
              [1, 'Picked', 'Pick', CheckIcon],
              [-1, 'Rejected', 'Reject', XIcon],
            ] as const
          ).map(([value, onLabel, offLabel, Icon]) => {
            const on = item.flag === value;
            return (
              <Pressable className="active:opacity-60"
                key={value}
                onPress={() => flag(value)}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                style={{ height: 40, paddingLeft: 12, paddingRight: 16, borderRadius: 999, flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: on ? '#FFFFFF' : EDITOR.raised }}
              >
                <Icon size={16} color={on ? '#141210' : '#FFFFFF'} strokeWidth={on ? 3 : 2.6} />
                <Text style={{ color: on ? '#141210' : '#FFFFFF', fontSize: 14, fontWeight: on ? '700' : '600' }}>{on ? onLabel : offLabel}</Text>
              </Pressable>
            );
          })}
        </View>
        <View accessibilityRole="radiogroup" accessibilityLabel="Stars" style={{ flexDirection: 'row', gap: 10 }}>
          {[1, 2, 3, 4, 5].map((n) => {
            const on = n <= item.rating;
            return (
              <Pressable className="active:opacity-60"
                key={n}
                onPress={() => rate(n)}
                accessibilityRole="radio"
                accessibilityState={{ checked: item.rating === n }}
                accessibilityLabel={`${n} star${n > 1 ? 's' : ''}`}
                hitSlop={4}
                style={{ width: 32, height: 32, alignItems: 'center', justifyContent: 'center' }}
              >
                <StarIcon size={22} color={on ? GOLD : 'rgba(255,255,255,0.45)'} fill={on ? GOLD : 'none'} />
              </Pressable>
            );
          })}
        </View>
      </View>

      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingBottom: Math.max(insets.bottom, 12), height: 70 + Math.max(insets.bottom, 12) }}>
        <MonitorIcon size={16} color={EDITOR.muted} />
        <Text style={{ flex: 1, color: EDITOR.muted, fontSize: 12, lineHeight: 16 }}>
          Picks, stars and edits go back to {status.shoot.share.computer ?? 'the computer'}.
        </Text>
        <Pressable
          onPress={edit}
          accessibilityRole="button"
          style={({ pressed }) => ({ height: 44, paddingHorizontal: 20, borderRadius: 999, backgroundColor: EDITOR.fill, flexDirection: 'row', alignItems: 'center', gap: 8, opacity: pressed ? 0.8 : 1 })}
        >
          <SlidersHorizontalIcon size={18} color="#FFFFFF" />
          <Text style={{ color: '#FFFFFF', fontSize: 15, fontWeight: '700' }}>Edit</Text>
        </Pressable>
      </View>
    </View>
  );
}
