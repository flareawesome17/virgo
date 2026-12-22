/**
 * A mask's colour on the phone: the Colour swatch (a tint over the whole
 * mask), its grading wheels, one wheel at a time, and its own colour mixer.
 * The settings are the photo's own names kept on the mask (masks.ts
 * MaskColour and `crs`), so the computer's Masks panel draws the same.
 */
import { useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { MIXER_COLOURS, MIXER_SWATCH, crsNumber, crsSpec, formatCrs, type MixerColour } from '@/src/lib/photo-edit/crs';
import { MASK_ZONES, hueRgb, maskColourValue, patchMaskColour, patchMaskCrs, withoutColour, type Mask, type MaskZone } from '@/src/lib/photo-edit/masks';
import { EditSlider } from './EditSlider';
import { OTHER_TIPS, gradingTip } from './slider-tips';
import { Chip, ChipRow } from './bits';
import { GradingWheel } from './grading-wheel';
import { MIXER_TRACKS } from './panels';
import { EDITOR } from './theme';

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
        tip={OTHER_TIPS.swatchHue}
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

/** One grading wheel of the mask (grading-wheel.tsx). */
function Wheel({ zone, mask, size, onDraft, onCommit }: MaskColourProps & { zone: MaskZone; size: number }) {
  const hueKey = `ColorGrade${zone}Hue` as const;
  const satKey = `ColorGrade${zone}Sat` as const;
  // The mask as the drag goes, so each move patches the latest one.
  const current = useRef(mask);
  current.current = mask;
  return (
    <View style={{ alignSelf: 'center', marginVertical: 8 }}>
      <GradingWheel
        hue={maskColourValue(mask.colour, hueKey)}
        saturation={maskColourValue(mask.colour, satKey)}
        size={size}
        label={`${ZONE_NAMES[zone]} wheel`}
        onDraft={(hue, saturation) => onDraft(draft(current.current, { [hueKey]: hue, [satKey]: saturation }))}
        onCommit={() => onCommit(`${mask.name} colour grading`)}
      />
    </View>
  );
}

/** The mask's own colour mixer, one colour at a time, laid out as the photo's Mixer is. */
export function MaskMixer({ mask, onDraft, onCommit }: MaskColourProps) {
  const [colour, setColour] = useState<MixerColour>('Orange');
  const slider = (prefix: string, label: string, track: readonly string[], tip: string) => {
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
        tip={tip}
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
            <Pressable className="active:opacity-60"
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
      {slider('HueAdjustment', 'Hue', MIXER_TRACKS.hue(colour), OTHER_TIPS.mixerHue)}
      {slider('SaturationAdjustment', 'Saturation', MIXER_TRACKS.sat(colour), OTHER_TIPS.mixerSaturation)}
      {slider('LuminanceAdjustment', 'Luminance', MIXER_TRACKS.lum(colour), OTHER_TIPS.mixerLuminance)}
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
        tip={gradingTip('luminance', 'mask')}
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
        tip={gradingTip('blending', 'mask')}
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
        tip={gradingTip('balance', 'mask')}
        onDraft={(v) => onDraft(draft(mask, { ColorGradeBalance: Math.round(v) }))}
        onCommit={commit}
      />
      <Text style={{ color: EDITOR.soft, fontSize: 12, lineHeight: 17, marginTop: 6 }}>
        Drag in the wheel to tint that part of the mask. Double-tap it to clear.
      </Text>
    </View>
  );
}
