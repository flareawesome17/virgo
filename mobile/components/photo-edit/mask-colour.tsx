/**
 * A mask's colour on the phone: the Colour swatch (a tint over the whole
 * mask), its grading wheels, one wheel at a time, and its own colour mixer.
 * The settings are the photo's own names kept on the mask (masks.ts
 * MaskColour and `crs`), so the computer's Masks panel draws the same.
 */
import { useRef, useState } from 'react';
import { Pressable, Text, View, type GestureResponderEvent } from 'react-native';
import { Canvas, Circle, RadialGradient, SweepGradient, vec } from '@shopify/react-native-skia';
import { MIXER_COLOURS, MIXER_SWATCH, crsNumber, crsSpec, formatCrs, type MixerColour } from '@/src/lib/photo-edit/crs';
import { wheelPoint, wheelValue } from '@/src/lib/photo-edit/develop';
import { MASK_ZONES, hueRgb, maskColourValue, patchMaskColour, patchMaskCrs, withoutColour, type Mask, type MaskZone } from '@/src/lib/photo-edit/masks';
import { EditSlider } from './EditSlider';
import { Chip, ChipRow } from './bits';
import { MIXER_TRACKS } from './panels';
import { EDITOR } from './theme';

const HUES = ['#E0503A', '#D84AC0', '#4A62E0', '#3AB8C8', '#5ABF4A', '#E0C23A', '#E0503A'];
const HUE_TRACK = ['#E0503A', '#E0C23A', '#5ABF4A', '#3AB8C8', '#4A62E0', '#C44AE0', '#E0503A'] as const;
const ZONE_NAMES: Record<MaskZone, string> = { Shadow: 'Shadows', Midtone: 'Midtones', Highlight: 'Highlights', Global: 'Overall' };

interface MaskColourProps {
  mask: Mask;
  /** The mask, changed while a control moves. */
  onDraft: (mask: Mask) => void;
  onCommit: (label?: string) => void;
}

function draft(mask: Mask, patch: Record<string, number | undefined>): Mask {
  const colour = patchMaskColour(mask.colour, patch);
  return colour ? { ...mask, colour } : withoutColour(mask);
}

/** The Colour swatch: one colour over the whole mask, and how strongly. */
export function MaskSwatch({ mask, onDraft, onCommit }: MaskColourProps) {
  const hue = maskColourValue(mask.colour, 'SwatchHue');
  const sat = maskColourValue(mask.colour, 'SwatchSat');
  const [r, g, b] = hueRgb(hue).map((v) => Math.round((0.55 + (v - 0.55) * Math.max(0.35, sat / 100)) * 255));
  return (
    <View style={{ marginTop: 4 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 2 }}>
        <Text style={{ color: EDITOR.soft, fontSize: 12, fontWeight: '600' }}>Colour</Text>
        <View
          accessibilityElementsHidden
          importantForAccessibility="no"
          style={{ width: 16, height: 16, borderRadius: 4, borderWidth: 1, borderColor: 'rgba(255,255,255,0.3)', backgroundColor: sat ? `rgb(${r}, ${g}, ${b})` : 'transparent' }}
        />
      </View>
      <EditSlider
        label="Hue"
        value={hue}
        min={0}
        max={359}
        step={1}
        format={(v) => `${Math.round(v)}°`}
        track={HUE_TRACK}
        onDraft={(v) => onDraft(draft(mask, { SwatchHue: Math.round(v), SwatchSat: sat || 25 }))}
        onCommit={() => onCommit(`${mask.name} colour`)}
      />
      <EditSlider
        label="Strength"
        value={sat}
        min={0}
        max={100}
        step={1}
        format={(v) => String(Math.round(v))}
        onDraft={(v) => onDraft(draft(mask, { SwatchHue: hue, SwatchSat: Math.round(v) }))}
        onCommit={() => onCommit(`${mask.name} colour`)}
      />
    </View>
  );
}

/** One grading wheel: drag anywhere in it to set hue and saturation; double-tap clears it. */
function Wheel({ zone, mask, size, onDraft, onCommit }: MaskColourProps & { zone: MaskZone; size: number }) {
  const hueKey = `ColorGrade${zone}Hue` as const;
  const satKey = `ColorGrade${zone}Sat` as const;
  const hue = maskColourValue(mask.colour, hueKey);
  const sat = maskColourValue(mask.colour, satKey);
  const [px, py] = wheelPoint(hue, sat);
  const radius = size / 2;
  const lastTap = useRef(0);
  // The mask as the drag goes, so each move patches the latest one.
  const current = useRef(mask);
  current.current = mask;

  const set = (event: GestureResponderEvent) => {
    const { locationX, locationY } = event.nativeEvent;
    const value = wheelValue((locationX - radius) / radius, -(locationY - radius) / radius);
    onDraft(draft(current.current, { [hueKey]: value.hue, [satKey]: value.saturation }));
  };

  return (
    <View
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={`${ZONE_NAMES[zone]} wheel`}
      accessibilityValue={{ text: sat ? `Hue ${hue} degrees, saturation ${sat}` : 'No colour' }}
      onStartShouldSetResponder={() => true}
      onMoveShouldSetResponder={() => true}
      onResponderTerminationRequest={() => false}
      onResponderGrant={(event) => {
        const now = Date.now();
        if (now - lastTap.current < 300) {
          lastTap.current = 0;
          onDraft(draft(current.current, { [hueKey]: undefined, [satKey]: undefined }));
          return;
        }
        lastTap.current = now;
        set(event);
      }}
      onResponderMove={set}
      onResponderRelease={() => onCommit(`${mask.name} colour grading`)}
      style={{ width: size, height: size, alignSelf: 'center', marginVertical: 8 }}
    >
      <Canvas style={{ width: size, height: size }} pointerEvents="none">
        <Circle cx={radius} cy={radius} r={radius}>
          <SweepGradient c={vec(radius, radius)} colors={HUES} />
        </Circle>
        <Circle cx={radius} cy={radius} r={radius}>
          <RadialGradient c={vec(radius, radius)} r={radius} colors={['#8C8C8C', 'rgba(140,140,140,0)']} />
        </Circle>
        <Circle cx={radius + px * radius} cy={radius - py * radius} r={7} color="rgba(0,0,0,0.5)" />
        <Circle cx={radius + px * radius} cy={radius - py * radius} r={6} color="#FFFFFF" style="stroke" strokeWidth={2} />
      </Canvas>
    </View>
  );
}

/** The mask's own colour mixer, one colour at a time, laid out as the photo's Mixer is. */
export function MaskMixer({ mask, onDraft, onCommit }: MaskColourProps) {
  const [colour, setColour] = useState<MixerColour>('Orange');
  const slider = (prefix: string, label: string, track: readonly string[]) => {
    const name = `${prefix}${colour}`;
    const spec = crsSpec(name)!;
    return (
      <EditSlider
        key={name}
        label={label}
        value={crsNumber(mask.crs ?? {}, name)}
        min={spec.min}
        max={spec.max}
        step={spec.step}
        format={(v) => formatCrs(spec, v)}
        track={track}
        onDraft={(v) => onDraft(patchMaskCrs(mask, { [name]: v }))}
        onCommit={() => onCommit(`${mask.name} ${colour.toLowerCase()} ${label.toLowerCase()}`)}
      />
    );
  };
  return (
    <View>
      <View accessibilityRole="radiogroup" accessibilityLabel="Colour" style={{ flexDirection: 'row', justifyContent: 'space-between', paddingTop: 6, paddingBottom: 10, paddingHorizontal: 2 }}>
        {MIXER_COLOURS.map((c) => {
          const on = c === colour;
          return (
            <Pressable
              key={c}
              onPress={() => setColour(c)}
              accessibilityRole="radio"
              accessibilityLabel={c}
              accessibilityState={{ checked: on }}
              hitSlop={4}
              style={{
                width: 30,
                height: 30,
                borderRadius: 15,
                backgroundColor: MIXER_SWATCH[c],
                borderWidth: on ? 3 : 0,
                borderColor: EDITOR.panel,
                outlineColor: '#FFFFFF',
                outlineWidth: on ? 2 : 0,
                outlineStyle: 'solid',
              }}
            />
          );
        })}
      </View>
      {slider('HueAdjustment', 'Hue', MIXER_TRACKS.hue(colour))}
      {slider('SaturationAdjustment', 'Saturation', MIXER_TRACKS.sat(colour))}
      {slider('LuminanceAdjustment', 'Luminance', MIXER_TRACKS.lum(colour))}
      <Text style={{ color: EDITOR.muted, fontSize: 12, lineHeight: 17, marginTop: 6 }}>
        Moves each colour only where the mask is. A black and white photo leaves it out.
      </Text>
    </View>
  );
}

/** The grading wheels, one at a time, with Luminance under it and Blending and Balance between them. */
export function MaskGrading(props: MaskColourProps) {
  const { mask, onDraft, onCommit } = props;
  const [zone, setZone] = useState<MaskZone>('Midtone');
  const value = (key: Parameters<typeof maskColourValue>[1]) => maskColourValue(mask.colour, key);
  const commit = () => onCommit(`${mask.name} colour grading`);
  return (
    <View>
      <ChipRow>
        {MASK_ZONES.map((z) => (
          <Chip key={z} label={ZONE_NAMES[z]} on={z === zone} onPress={() => setZone(z)} />
        ))}
      </ChipRow>
      <Wheel {...props} zone={zone} size={168} />
      <EditSlider
        label="Luminance"
        value={value(`ColorGrade${zone}Lum`)}
        min={-100}
        max={100}
        step={1}
        format={(v) => String(Math.round(v))}
        onDraft={(v) => onDraft(draft(mask, { [`ColorGrade${zone}Lum`]: Math.round(v) }))}
        onCommit={commit}
      />
      <EditSlider
        label="Blending"
        value={value('ColorGradeBlending')}
        min={0}
        max={100}
        step={1}
        start={50}
        format={(v) => String(Math.round(v))}
        onDraft={(v) => onDraft(draft(mask, { ColorGradeBlending: Math.round(v) }))}
        onCommit={commit}
      />
      <EditSlider
        label="Balance"
        value={value('ColorGradeBalance')}
        min={-100}
        max={100}
        step={1}
        format={(v) => String(Math.round(v))}
        onDraft={(v) => onDraft(draft(mask, { ColorGradeBalance: Math.round(v) }))}
        onCommit={commit}
      />
      <Text style={{ color: EDITOR.soft, fontSize: 12, lineHeight: 17, marginTop: 6 }}>
        Drag in the wheel to tint that part of the mask. Double-tap it to clear.
      </Text>
    </View>
  );
}
