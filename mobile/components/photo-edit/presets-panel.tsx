/**
 * Presets, where Edit opens (board 186): the groups as chips, the looks as
 * tiles drawn from this photo, and Amount for the one picked.
 */
import { useEffect, useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Canvas, Group, Picture, type SkPicture } from '@shopify/react-native-skia';
import { PlusIcon } from 'lucide-react-native';
import type { Preset } from '@/src/lib/photo-edit/presets';
import { EditSlider } from './EditSlider';
import { Chip, ChipRow, PanelHead, SmallButton } from './bits';
import { EDITOR } from './theme';

export const RECENT = 'Recent';

/** A preset's look on this photo, sized to cover a tile. */
export interface Thumb {
  picture: SkPicture;
  width: number;
  height: number;
}

const GAP_X = 10;
const TILE_HEIGHT = 70;

export function PresetsPanel({
  presets,
  recent,
  selectedId,
  amount,
  onApply,
  onAmountDraft,
  onAmountCommit,
  onSaveAsPreset,
  thumb,
  loading,
}: {
  presets: readonly Preset[];
  recent: readonly string[];
  selectedId: string | null;
  amount: number;
  onApply: (preset: Preset) => void;
  onAmountDraft: (amount: number) => void;
  onAmountCommit: () => void;
  onSaveAsPreset: () => void;
  thumb: (preset: Preset, width: number, height: number) => Thumb | null;
  loading: boolean;
}) {
  const groups = useMemo(() => {
    const seen: string[] = [];
    // The person's own first, then Virgo's.
    for (const preset of [...presets].sort((a, b) => Number(a.builtIn) - Number(b.builtIn))) {
      if (!seen.includes(preset.group)) seen.push(preset.group);
    }
    if (recent.length) seen.push(RECENT);
    return seen;
  }, [presets, recent.length]);

  const [group, setGroup] = useState<string | null>(null);
  const selected = presets.find((preset) => preset.id === selectedId) ?? null;
  // Opens on the group of the preset already picked, else the first.
  useEffect(() => {
    if (group && groups.includes(group)) return;
    setGroup(selected && groups.includes(selected.group) ? selected.group : (groups[0] ?? null));
  }, [group, groups, selected]);

  const shown = useMemo(() => {
    if (group === RECENT) return recent.map((id) => presets.find((preset) => preset.id === id)).filter((preset): preset is Preset => !!preset);
    return presets.filter((preset) => preset.group === group);
  }, [group, presets, recent]);

  const [gridWidth, setGridWidth] = useState(0);
  const tileWidth = gridWidth > 0 ? Math.floor((gridWidth - GAP_X * 2) / 3) : 0;

  return (
    <View>
      <PanelHead title="Presets">
        <SmallButton label="Save as preset" icon={PlusIcon} onPress={onSaveAsPreset} accessibilityLabel="Save these edits as a preset" />
      </PanelHead>
      <ChipRow>
        {groups.map((name) => {
          const count = name === RECENT ? 0 : presets.filter((preset) => preset.group === name).length;
          return <Chip key={name} label={count ? `${name} · ${count}` : name} on={name === group} onPress={() => setGroup(name)} />;
        })}
      </ChipRow>
      <View onLayout={(event) => setGridWidth(event.nativeEvent.layout.width)} style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: GAP_X, rowGap: 12 }}>
        {tileWidth > 0 &&
          shown.map((preset) => (
            <PresetTile key={preset.id} preset={preset} on={preset.id === selectedId} width={tileWidth} thumb={thumb} onPress={() => onApply(preset)} />
          ))}
        {!loading && shown.length === 0 && (
          <Text style={{ color: EDITOR.muted, fontSize: 13, lineHeight: 18, paddingVertical: 12 }}>No presets here yet.</Text>
        )}
      </View>
      {selected && (
        <View style={{ paddingTop: 8 }}>
          <EditSlider
            label={`Amount · ${selected.name}`}
            value={amount}
            min={0}
            max={200}
            step={1}
            start={100}
            format={(value) => `${Math.round(value)}%`}
            onDraft={onAmountDraft}
            onCommit={onAmountCommit}
          />
        </View>
      )}
    </View>
  );
}

function PresetTile({
  preset,
  on,
  width,
  thumb,
  onPress,
}: {
  preset: Preset;
  on: boolean;
  width: number;
  thumb: (preset: Preset, width: number, height: number) => Thumb | null;
  onPress: () => void;
}) {
  const drawn = useMemo(() => thumb(preset, width, TILE_HEIGHT), [preset, thumb, width]);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={preset.name}
      accessibilityState={{ selected: on }}
      style={({ pressed }) => ({ width, gap: 5, opacity: pressed ? 0.75 : 1 })}
    >
      <View
        style={{
          width,
          height: TILE_HEIGHT,
          borderRadius: 10,
          overflow: 'hidden',
          backgroundColor: EDITOR.raised,
          borderWidth: on ? 2 : 0,
          borderColor: EDITOR.text,
        }}
      >
        {drawn && (
          <Canvas style={{ width, height: TILE_HEIGHT }} pointerEvents="none">
            <Group transform={[{ translateX: (width - drawn.width) / 2 }, { translateY: (TILE_HEIGHT - drawn.height) / 2 }]}>
              <Picture picture={drawn.picture} />
            </Group>
          </Canvas>
        )}
      </View>
      <Text numberOfLines={1} style={{ color: on ? EDITOR.text : EDITOR.soft, fontSize: 12, fontWeight: on ? '700' : '500' }}>
        {preset.name}
      </Text>
    </Pressable>
  );
}
