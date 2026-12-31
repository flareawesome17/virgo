/**
 * Profile, at the top of Light: the look a photo starts from (looks.ts), as
 * tiles drawn from this photo, and how strongly. The phone edits JPEGs, whose
 * camera already gave them a look, so "None" is the default and a profile is
 * applied gently, as the computer applies one to a JPEG.
 *
 * Folded to one line under Light's head (board 212), "Profile  None ▾", so
 * the sliders stay in view; a tap opens the tiles.
 */
import { useMemo, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { Pressable } from '@/components/pressable';
import { Canvas, Group, Picture } from '@shopify/react-native-skia';
import { ChevronDownIcon, ChevronUpIcon, InfoIcon } from 'lucide-react-native';
import { LOOKS, chosenLook, lookAmount, nearestLook, type LookSpec } from '@/src/lib/photo-edit/looks';
import { EditSlider } from './EditSlider';
import { Note } from './bits';
import type { EditApi } from './edit-api';
import type { Thumb } from './presets-panel';
import { EDITOR } from './theme';

const TILE_WIDTH = 76;
const TILE_HEIGHT = 56;
/** None first: a JPEG starts there. */
const ROW = [...LOOKS.filter((look) => look.id === 'plain'), ...LOOKS.filter((look) => look.id !== 'plain' && look.id !== 'camera')];

/** A look's name on a JPEG: Plain is "None", and Flat only quietens colour. */
export function phoneLabel(look: LookSpec): string {
  return look.id === 'plain' ? 'None' : look.label;
}

export function ProfileRow({
  edit,
  thumb,
  onChoose,
}: {
  edit: EditApi;
  /** The photo drawn with a look, sized to cover a tile; a new function when the edit changes. */
  thumb: (look: LookSpec, width: number, height: number) => Thumb | null;
  onChoose: (look: LookSpec) => void;
}) {
  const crs = edit.recipe.crs;
  const chosen = chosenLook(crs, false) ?? LOOKS.find((look) => look.id === 'plain')!;
  const amount = Math.round(lookAmount(crs) * 100);
  const named = typeof crs.CameraProfile === 'string' && crs.CameraProfile ? crs.CameraProfile : typeof crs.LookName === 'string' && crs.LookName ? crs.LookName : null;
  // A profile only the desktop app has (Camera Matching, or one someone brought there).
  const elsewhere = named && (chosen.id === 'camera' || !nearestLook(named).known) ? named : null;
  const [open, setOpen] = useState(false);
  const Chevron = open ? ChevronUpIcon : ChevronDownIcon;

  return (
    <View style={{ paddingBottom: 6 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 36 }}>
        <Text style={{ color: EDITOR.muted, fontSize: 13 }}>Profile</Text>
        <Pressable
          onPress={() => setOpen((now) => !now)}
          accessibilityRole="button"
          accessibilityLabel={`Profile: ${elsewhere ?? phoneLabel(chosen)}. ${open ? 'Hide' : 'Show'} the profiles`}
          accessibilityState={{ expanded: open }}
          hitSlop={8}
          style={({ pressed }) => ({
            height: 28,
            maxWidth: '75%',
            paddingLeft: 10,
            paddingRight: 8,
            borderRadius: 999,
            backgroundColor: EDITOR.raised,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 4,
            opacity: pressed ? 0.6 : 1,
          })}
        >
          <Text numberOfLines={1} style={{ flexShrink: 1, color: EDITOR.text, fontSize: 13, fontWeight: '600' }}>
            {elsewhere ?? phoneLabel(chosen)}
            {chosen.id !== 'plain' && chosen.id !== 'camera' && amount !== 100 ? ` · ${amount}` : ''}
          </Text>
          <Chevron size={14} color="#FFFFFF" />
        </Pressable>
      </View>
      {open && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10, paddingVertical: 4 }}>
          {ROW.map((look) => (
            <ProfileTile key={look.id} look={look} on={!elsewhere && look.id === chosen.id} thumb={thumb} onPress={() => onChoose(look)} />
          ))}
        </ScrollView>
      )}
      {elsewhere && (
        <Note icon={InfoIcon}>
          {chosen.id === 'camera'
            ? `${elsewhere} is drawn by the desktop app for RAWs. Here the photo shows without it.`
            : `${elsewhere} is a profile on the desktop app. This phone draws Standard in its place.`}
        </Note>
      )}
      {open && chosen.id !== 'plain' && chosen.id !== 'camera' && (
        <EditSlider
          label="Amount"
          value={amount}
          min={0}
          max={200}
          step={1}
          start={100}
          format={(value) => `${Math.round(value)}`}
          onDraft={(value) => edit.patchCrs({ LookAmount: value === 100 ? undefined : value / 100 })}
          onCommit={() => edit.commit()}
        />
      )}
    </View>
  );
}

function ProfileTile({
  look,
  on,
  thumb,
  onPress,
}: {
  look: LookSpec;
  on: boolean;
  thumb: (look: LookSpec, width: number, height: number) => Thumb | null;
  onPress: () => void;
}) {
  const drawn = useMemo(() => thumb(look, TILE_WIDTH, TILE_HEIGHT), [look, thumb]);
  const label = phoneLabel(look);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`Profile ${label}`}
      accessibilityHint={look.description}
      accessibilityState={{ selected: on }}
      style={({ pressed }) => ({ width: TILE_WIDTH, gap: 5, opacity: pressed ? 0.6 : 1 })}
    >
      <View
        style={{
          width: TILE_WIDTH,
          height: TILE_HEIGHT,
          borderRadius: 10,
          overflow: 'hidden',
          backgroundColor: EDITOR.raised,
          borderWidth: on ? 2 : 0,
          borderColor: EDITOR.text,
        }}
      >
        {drawn && (
          <Canvas style={{ width: TILE_WIDTH, height: TILE_HEIGHT }} pointerEvents="none">
            <Group transform={[{ translateX: (TILE_WIDTH - drawn.width) / 2 }, { translateY: (TILE_HEIGHT - drawn.height) / 2 }]}>
              <Picture picture={drawn.picture} />
            </Group>
          </Canvas>
        )}
      </View>
      <Text numberOfLines={1} style={{ color: on ? EDITOR.text : EDITOR.soft, fontSize: 13, fontWeight: on ? '700' : '500' }}>
        {label}
      </Text>
    </Pressable>
  );
}
