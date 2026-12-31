/**
 * Presets as Lightroom has them on phones (board 214): one group at a time,
 * its name opening the list of groups; a row of tiles drawn from this photo;
 * a tap tries one on the photo, ✓ below keeps it and ✕ puts the photo back.
 * Holding a tile offers Update, Rename, Move and Delete (board 216).
 */
import { useMemo } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { Pressable } from '@/components/pressable';
import { Canvas, Group, Picture, type SkPicture } from '@shopify/react-native-skia';
import { ChevronDownIcon, PlusIcon, RotateCwIcon } from 'lucide-react-native';
import type { Preset } from '@/src/lib/photo-edit/presets';
import { EditSlider } from './EditSlider';
import { SmallButton } from './bits';
import { EDITOR } from './theme';

/** A preset's look on this photo, sized to cover a tile. */
export interface Thumb {
  picture: SkPicture;
  width: number;
  height: number;
}

export const PRESETS_PANEL_HEIGHT = 232;
const TILE = 76;

export function PresetsPanel({
  group,
  presets,
  tryingId,
  amount,
  loading,
  failed,
  onRetry,
  onGroups,
  onNew,
  onTry,
  onHold,
  onAmountDraft,
  onAmountCommit,
  thumb,
}: {
  /** The group shown, or null while there is none. */
  group: string | null;
  /** That group's presets. */
  presets: readonly Preset[];
  tryingId: string | null;
  amount: number;
  loading: boolean;
  failed: boolean;
  onRetry: () => void;
  onGroups: () => void;
  onNew: () => void;
  onTry: (preset: Preset) => void;
  onHold: (preset: Preset) => void;
  onAmountDraft: (amount: number) => void;
  onAmountCommit: () => void;
  thumb: (preset: Preset, width: number, height: number) => Thumb | null;
}) {
  const trying = presets.find((preset) => preset.id === tryingId) ?? null;
  return (
    <View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48 }}>
        <Pressable
          onPress={onGroups}
          accessibilityRole="button"
          accessibilityLabel={`Preset group: ${group ?? 'none'}. Choose another`}
          hitSlop={5}
          style={({ pressed }) => ({
            height: 34,
            maxWidth: '80%',
            paddingLeft: 12,
            paddingRight: 10,
            borderRadius: 999,
            backgroundColor: EDITOR.raised,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            opacity: pressed ? 0.6 : 1,
          })}
        >
          <Text numberOfLines={1} style={{ flexShrink: 1, color: EDITOR.text, fontSize: 15, fontWeight: '700' }}>
            {group ?? 'Presets'}
          </Text>
          <ChevronDownIcon size={16} color="#FFFFFF" />
        </Pressable>
        <View style={{ flex: 1 }} />
        <Pressable
          onPress={onNew}
          accessibilityRole="button"
          accessibilityLabel="Save these edits as a new preset"
          hitSlop={5}
          style={({ pressed }) => ({
            width: 34,
            height: 34,
            borderRadius: 999,
            backgroundColor: EDITOR.raised,
            alignItems: 'center',
            justifyContent: 'center',
            opacity: pressed ? 0.6 : 1,
          })}
        >
          <PlusIcon size={18} color="#FFFFFF" />
        </Pressable>
      </View>
      <View style={{ minHeight: 58, paddingBottom: 6, justifyContent: 'center' }}>
        {trying ? (
          <EditSlider
            label="Amount"
            // No tip: the panel has a fixed height, and a tip would push the tiles under the bar.
            tip={null}
            value={amount}
            min={0}
            max={200}
            step={1}
            start={100}
            format={(value) => `${Math.round(value)}%`}
            onDraft={onAmountDraft}
            onCommit={onAmountCommit}
          />
        ) : failed ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <Text style={{ flex: 1, color: EDITOR.muted, fontSize: 13, lineHeight: 18 }}>Your presets didn’t load. Virgo’s own are here.</Text>
            <SmallButton label="Try again" icon={RotateCwIcon} onPress={onRetry} accessibilityLabel="Load your presets again" />
          </View>
        ) : (
          <Text style={{ color: EDITOR.muted, fontSize: 13, lineHeight: 18 }}>Tap one to try it on the photo. Hold one for more.</Text>
        )}
      </View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={{ marginHorizontal: -20, flexGrow: 0 }}
        contentContainerStyle={{ gap: 10, paddingHorizontal: 20 }}
      >
        {presets.map((preset) => (
          <PresetTile key={preset.id} preset={preset} on={preset.id === tryingId} thumb={thumb} onPress={() => onTry(preset)} onLongPress={() => onHold(preset)} />
        ))}
        {!loading && presets.length === 0 && (
          <Text style={{ color: EDITOR.muted, fontSize: 13, lineHeight: 18, paddingVertical: 24 }}>No presets in this group.</Text>
        )}
      </ScrollView>
    </View>
  );
}

function PresetTile({
  preset,
  on,
  thumb,
  onPress,
  onLongPress,
}: {
  preset: Preset;
  on: boolean;
  thumb: (preset: Preset, width: number, height: number) => Thumb | null;
  onPress: () => void;
  onLongPress: () => void;
}) {
  const drawn = useMemo(() => thumb(preset, TILE, TILE), [preset, thumb]);
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      delayLongPress={350}
      accessibilityRole="button"
      accessibilityLabel={preset.name}
      accessibilityHint="Tries it on the photo. Hold for more."
      accessibilityState={{ selected: on }}
      style={({ pressed }) => ({ width: TILE, gap: 5, opacity: pressed ? 0.6 : 1 })}
    >
      <View
        style={{
          width: TILE,
          height: TILE,
          borderRadius: 12,
          overflow: 'hidden',
          backgroundColor: EDITOR.raised,
          borderWidth: on ? 2 : 0,
          borderColor: EDITOR.text,
        }}
      >
        {drawn && (
          <Canvas style={{ width: TILE, height: TILE }} pointerEvents="none">
            <Group transform={[{ translateX: (TILE - drawn.width) / 2 }, { translateY: (TILE - drawn.height) / 2 }]}>
              <Picture picture={drawn.picture} />
            </Group>
          </Canvas>
        )}
      </View>
      <Text numberOfLines={1} style={{ color: on ? EDITOR.text : EDITOR.soft, fontSize: 13, fontWeight: on ? '700' : '500' }}>
        {preset.name}
      </Text>
    </Pressable>
  );
}
