/** Light, Colour and Effects: the editor's slider panels (boards 187–190). */
import { useRef, useState, type ReactNode } from 'react';
import { Pressable, Switch, Text, View } from 'react-native';
import { ApertureIcon, MonitorIcon, PipetteIcon, WandSparklesIcon } from 'lucide-react-native';
import { cameraName, isZoom, lensName, type LensLookup } from '@/src/lib/photo-edit/lens';
import { COLOUR_SLIDERS, LIGHT_SLIDERS, formatSliderValue, type Recipe, type SliderKey, type SliderSpec } from '@/src/lib/photo-edit/recipe';
import { MIXER_COLOURS, MIXER_SWATCH, crsNumber, crsSpec, formatCrs, type MixerColour } from '@/src/lib/photo-edit/crs';
import { changedGroups, crsGroup } from '@/src/lib/photo-edit/presets';
import { EditSlider } from './EditSlider';
import { crsTip, recipeTip } from './slider-tips';
import { Chip, ChipRow, Note, PanelHead, Segments, SmallButton } from './bits';
import type { EditApi } from './edit-api';
import { GradingWheel } from './grading-wheel';
import { TipsButton } from './tips-context';
import { CurveSection } from './curve-editor';
import { EDITOR, TRACKS } from './theme';

function RecipeSlider({ spec, edit, track }: { spec: SliderSpec; edit: EditApi; track?: readonly string[] }) {
  return (
    <EditSlider
      label={spec.label}
      value={edit.recipe[spec.key] as number}
      min={spec.min}
      max={spec.max}
      step={spec.step}
      format={(value) => formatSliderValue(spec, value)}
      track={track}
      tip={recipeTip(spec.key)}
      onDraft={(value) => edit.patch({ [spec.key]: value } as Partial<Recipe>)}
      onCommit={() => edit.commit()}
    />
  );
}

export function CrsSlider({ name, edit, label, track }: { name: string; edit: EditApi; label?: string; track?: readonly string[] }) {
  const spec = crsSpec(name);
  if (!spec) return null;
  return (
    <EditSlider
      label={label ?? spec.label}
      value={crsNumber(edit.recipe.crs, name)}
      min={spec.min}
      max={spec.max}
      step={spec.step}
      start={spec.start}
      format={(value) => formatCrs(spec, value)}
      track={track}
      tip={crsTip(name)}
      onDraft={(value) => edit.patchCrs({ [name]: value })}
      onCommit={() => edit.commit()}
    />
  );
}

const LIGHT_KEYS = LIGHT_SLIDERS.map((spec) => spec.key);

function resetKeys(edit: EditApi, keys: readonly SliderKey[], label: string) {
  const next = { ...edit.recipe };
  for (const key of keys) (next as Record<SliderKey, number>)[key] = 0;
  edit.change(next, label);
}

/**
 * `children` sit under the head: the Profile row (board 212). Basic is the
 * sliders; Curve is the tone curve (board 249).
 */
let lightMode: 'basic' | 'curve' = 'basic';

export function LightPanel({ edit, onAuto, children }: { edit: EditApi; onAuto: () => void; children?: ReactNode }) {
  // Kept while the editor is open, so putting the panel down and up again stays on Curve.
  const [mode, setModeState] = useState<'basic' | 'curve'>(lightMode);
  const setMode = (next: 'basic' | 'curve') => {
    lightMode = next;
    setModeState(next);
  };
  const untouched = LIGHT_KEYS.every((key) => edit.recipe[key] === 0);
  const curved = changedGroups(edit.recipe).includes('curve');
  return (
    <View>
      <PanelHead title="Light">
        <Segments
          value={mode}
          options={[
            ['basic', 'Basic'],
            ['curve', curved ? 'Curve •' : 'Curve'],
          ]}
          onChange={(value) => setMode(value === 'curve' ? 'curve' : 'basic')}
        />
        {mode === 'basic' && <SmallButton label="Auto" icon={WandSparklesIcon} onPress={onAuto} accessibilityLabel="Auto: set the light for this photo" />}
        {mode === 'basic' ? (
          <SmallButton label="Reset" onPress={() => resetKeys(edit, LIGHT_KEYS, 'Reset light')} disabled={untouched} accessibilityLabel="Reset the light" />
        ) : (
          <SmallButton
            label="Reset"
            disabled={!curved}
            accessibilityLabel="Reset the curve"
            onPress={() => {
              const crs = { ...edit.recipe.crs };
              for (const name of Object.keys(crs)) if (crsGroup(name) === 'curve') delete crs[name];
              edit.change({ ...edit.recipe, crs }, 'Reset curve');
            }}
          />
        )}
        {mode === 'basic' && <TipsButton />}
      </PanelHead>
      {mode === 'curve' ? (
        <CurveSection edit={edit} />
      ) : (
        <>
          {children}
          {LIGHT_SLIDERS.map((spec) => (
            <RecipeSlider key={spec.key} spec={spec} edit={edit} />
          ))}
        </>
      )}
    </View>
  );
}

// ---------------------------------------------------------------- colour

export type ColourMode = 'balance' | 'mixer' | 'grading';

/** The grading wheels, one at a time, as on the computer: Shadows, Midtones, Highlights, then all of the photo. */
const GRADE_ZONES = [
  ['Shadow', 'Shadows'],
  ['Midtone', 'Midtones'],
  ['Highlight', 'Highlights'],
  ['Global', 'All'],
] as const;
type GradeZone = (typeof GRADE_ZONES)[number][0];

/**
 * Grading (boards 236–237): one wheel with its hue and saturation beside it,
 * then its Luminance, and Blending and Balance for the whole grade. The
 * numbers also show on the photo while a finger is on the wheel.
 */
function GradingSection({ edit, onHint }: { edit: EditApi; onHint?: (text: string) => void }) {
  const [zone, setZone] = useState<GradeZone>('Shadow');
  const [fine, setFine] = useState(false);
  const name = GRADE_ZONES.find(([key]) => key === zone)![1];
  const hueKey = `ColorGrade${zone}Hue`;
  const satKey = `ColorGrade${zone}Sat`;
  const hue = crsNumber(edit.recipe.crs, hueKey);
  const saturation = crsNumber(edit.recipe.crs, satKey);
  const latest = useRef({ edit, onHint, name });
  latest.current = { edit, onHint, name };
  return (
    <>
      <ChipRow>
        {GRADE_ZONES.map(([key, label]) => (
          <Chip key={key} label={label} on={key === zone} onPress={() => setZone(key)} />
        ))}
      </ChipRow>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 18, paddingVertical: 4 }}>
        <GradingWheel
          hue={hue}
          saturation={saturation}
          size={156}
          label={`${name} wheel`}
          onDraft={(nextHue, nextSaturation) => {
            latest.current.edit.patchCrs({ [hueKey]: nextHue, [satKey]: nextSaturation });
            latest.current.onHint?.(
              nextSaturation ? `${latest.current.name} · hue ${nextHue}° · saturation ${nextSaturation}` : `${latest.current.name}: no colour`,
            );
          }}
          onCommit={() => latest.current.edit.commit(`${latest.current.name} grading`)}
          onFine={setFine}
        />
        <View style={{ flex: 1, gap: 8 }}>
          <View>
            <Text style={{ color: EDITOR.muted, fontSize: 12 }}>Hue</Text>
            <Text style={{ color: EDITOR.text, fontSize: 17, fontWeight: '700', fontVariant: ['tabular-nums'] }}>{saturation ? `${hue}°` : '–'}</Text>
          </View>
          <View>
            <Text style={{ color: EDITOR.muted, fontSize: 12 }}>Saturation</Text>
            <Text style={{ color: EDITOR.text, fontSize: 17, fontWeight: '700', fontVariant: ['tabular-nums'] }}>{saturation}</Text>
          </View>
          <Text style={{ color: fine ? EDITOR.accent : EDITOR.muted, fontSize: 12, lineHeight: 16 }}>
            {fine ? 'Fine steps: move slowly.' : `Drag in the wheel to tint the ${zone === 'Global' ? 'whole photo' : name.toLowerCase()}. Hold still for fine steps. Double-tap clears it.`}
          </Text>
        </View>
      </View>
      <CrsSlider name={`ColorGrade${zone}Lum`} edit={edit} label="Luminance" />
      <CrsSlider name="ColorGradeBlending" edit={edit} label="Blending" />
      <CrsSlider name="ColorGradeBalance" edit={edit} label="Balance" />
    </>
  );
}

export const MIXER_TRACKS: Record<'hue' | 'sat' | 'lum', (colour: MixerColour) => readonly string[]> = {
  hue: (colour) => {
    const i = MIXER_COLOURS.indexOf(colour);
    const before = MIXER_COLOURS[(i + MIXER_COLOURS.length - 1) % MIXER_COLOURS.length];
    const after = MIXER_COLOURS[(i + 1) % MIXER_COLOURS.length];
    return [MIXER_SWATCH[before], MIXER_SWATCH[colour], MIXER_SWATCH[after]];
  },
  sat: (colour) => ['#9A8F86', MIXER_SWATCH[colour]],
  lum: (colour) => ['#2A2018', MIXER_SWATCH[colour], '#F5EBDD'],
};

/** Orange is most skin: the one line the mixer says about a colour. */
const MIXER_HINTS: Partial<Record<MixerColour, string>> = {
  Orange: 'Orange is most skin. Lifting it brightens faces without touching the sky.',
  Blue: 'Blue is most sky and water.',
  Green: 'Green is most leaves and grass.',
};

export function ColourPanel({
  edit,
  mode,
  onMode,
  balance,
  onBalance,
  picking,
  onPicking,
  mixerColour,
  onMixerColour,
  onHint,
}: {
  edit: EditApi;
  mode: ColourMode;
  onMode: (mode: ColourMode) => void;
  /** Which chip the white balance matches. */
  balance: 'shot' | 'auto' | 'custom';
  onBalance: (choice: 'shot' | 'auto') => void;
  picking: boolean;
  onPicking: (on: boolean) => void;
  mixerColour: MixerColour;
  onMixerColour: (colour: MixerColour) => void;
  /** A short line on the photo, while a grading wheel moves. */
  onHint?: (text: string) => void;
}) {
  const mono = edit.recipe.mono;
  return (
    <View>
      <PanelHead title="Colour">
        <Segments
          value={mode}
          options={[
            ['balance', 'Balance'],
            ['mixer', 'Mixer'],
            ['grading', 'Grading'],
          ]}
          onChange={onMode}
        />
        <TipsButton />
      </PanelHead>
      {mode === 'grading' ? (
        <GradingSection edit={edit} onHint={onHint} />
      ) : mode === 'balance' ? (
        <>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <ChipRow>
                <Chip label="As shot" on={balance === 'shot'} onPress={() => onBalance('shot')} />
                <Chip label="Auto" on={balance === 'auto'} onPress={() => onBalance('auto')} />
                {balance === 'custom' && <Chip label="Custom" on onPress={() => {}} />}
              </ChipRow>
            </View>
            <Pressable className="active:opacity-60"
              onPress={() => onPicking(!picking)}
              accessibilityRole="button"
              accessibilityLabel="Tap something grey in the photo"
              accessibilityState={{ selected: picking }}
              style={{
                width: 40,
                height: 32,
                marginBottom: 8,
                marginLeft: 4,
                borderRadius: 999,
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: picking ? '#FFFFFF' : EDITOR.raised,
              }}
            >
              <PipetteIcon size={16} color={picking ? EDITOR.panel : '#FFFFFF'} />
            </Pressable>
          </View>
          {COLOUR_SLIDERS.map((spec) => (
            <RecipeSlider key={spec.key} spec={spec} edit={edit} track={spec.key === 'temp' ? TRACKS.temp : spec.key === 'tint' ? TRACKS.tint : undefined} />
          ))}
          <View style={{ paddingTop: 12, flexDirection: 'row' }}>
            <Chip label="Black and white" on={mono} onPress={() => edit.change({ ...edit.recipe, mono: !mono }, mono ? 'Colour' : 'Black & white')} />
          </View>
        </>
      ) : (
        <>
          <View accessibilityRole="radiogroup" accessibilityLabel="Colour" style={{ flexDirection: 'row', justifyContent: 'space-between', paddingTop: 6, paddingBottom: 10, paddingHorizontal: 2 }}>
            {MIXER_COLOURS.map((colour) => {
              const on = colour === mixerColour;
              return (
                <Pressable className="active:opacity-60"
                  key={colour}
                  onPress={() => onMixerColour(colour)}
                  accessibilityRole="radio"
                  accessibilityLabel={colour}
                  accessibilityState={{ checked: on }}
                  hitSlop={4}
                  style={{
                    width: 30,
                    height: 30,
                    borderRadius: 15,
                    backgroundColor: MIXER_SWATCH[colour],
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
          {mono ? (
            <CrsSlider name={`GrayMixer${mixerColour}`} edit={edit} track={['#1E1E1E', '#F0F0F0']} />
          ) : (
            <>
              <CrsSlider name={`HueAdjustment${mixerColour}`} edit={edit} track={MIXER_TRACKS.hue(mixerColour)} />
              <CrsSlider name={`SaturationAdjustment${mixerColour}`} edit={edit} label={`${mixerColour} saturation`} track={MIXER_TRACKS.sat(mixerColour)} />
              <CrsSlider name={`LuminanceAdjustment${mixerColour}`} edit={edit} label={`${mixerColour} luminance`} track={MIXER_TRACKS.lum(mixerColour)} />
            </>
          )}
          <Text style={{ color: EDITOR.muted, fontSize: 12, lineHeight: 17, paddingTop: 8 }}>
            {MIXER_HINTS[mixerColour] ? `${MIXER_HINTS[mixerColour]} ` : ''}Or drag up or down on a colour in the photo.
          </Text>
        </>
      )}
    </View>
  );
}

// ---------------------------------------------------------------- effects

/** Every slider the Effects tool shows (board 253), for its Reset. */
const EFFECTS = [
  'Texture',
  'Clarity2012',
  'Dehaze',
  'PostCropVignetteAmount',
  'PostCropVignetteMidpoint',
  'PostCropVignetteRoundness',
  'PostCropVignetteFeather',
  'PostCropVignetteHighlightContrast',
  'GrainAmount',
  'GrainSize',
  'GrainFrequency',
] as const;

/** Parts of an edit the phone draws but has no panel for (the computer's, or a preset's). */
const KEPT_LABELS: Partial<Record<string, string>> = {
  calibration: 'calibration',
};

export function keptFromComputer(recipe: Recipe): string[] {
  return changedGroups(recipe)
    .map((group) => KEPT_LABELS[group])
    .filter((label): label is string => !!label);
}

/** A small heading over a group of sliders. */
export function SectionTitle({ title }: { title: string }) {
  return (
    <Text accessibilityRole="header" style={{ color: EDITOR.muted, fontSize: 12, fontWeight: '700', letterSpacing: 0.6, marginTop: 14, marginBottom: 2 }}>
      {title.toUpperCase()}
    </Text>
  );
}

/** What the Effects panel knows about the photo's lens. */
export interface LensUi {
  /** Null while the lens list and the photo's details load. */
  lookup: LensLookup | null;
  failed: boolean;
}

/** Lens corrections (board 198): the switch, the lens, and how much. In Optics since board 251. */
export function LensCorrections({ edit, lens }: { edit: EditApi; lens: LensUi }) {
  const on = crsNumber(edit.recipe.crs, 'LensProfileEnable') > 0;
  const { lookup } = lens;
  const profile = lookup?.profile ?? null;
  const missing = lookup && lookup.profile === null ? (lookup as Extract<LensLookup, { profile: null }>) : null;
  let line: string;
  if (lens.failed) line = 'The lens list didn’t load. Check the connection.';
  else if (!lookup) line = 'Finding the lens…';
  else if (profile) {
    const zoomed = isZoom(profile.lens) ? ` at ${Math.round(profile.focal)} mm` : '';
    line = `${lensName(profile.lens)}${zoomed}`;
  } else if (missing?.why === 'phone') line = 'A phone photo: phones correct their own lens.';
  else if (missing?.why === 'no-data') line = 'This lens wasn’t measured at this setting.';
  else line = missing?.camera ? `${cameraName(missing.camera)}: no lens in the photo’s details.` : 'No lens in the photo’s details.';
  return (
    <View style={{ marginBottom: 6 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48 }}>
        <View style={{ flex: 1 }}>
          <Text style={{ color: EDITOR.text, fontSize: 15, fontWeight: '600' }}>Lens corrections</Text>
          <Text style={{ color: EDITOR.soft, fontSize: 13, lineHeight: 18 }} numberOfLines={2}>
            {line}
          </Text>
        </View>
        <Switch
          value={on}
          onValueChange={(value) => {
            const crs = { ...edit.recipe.crs };
            if (value) crs.LensProfileEnable = 1;
            else delete crs.LensProfileEnable;
            edit.change({ ...edit.recipe, crs }, value ? 'Lens corrections on' : 'Lens corrections off');
          }}
          // Off, the platform's own track is dark grey: on this dark panel it
          // disappeared and only the knob showed.
          trackColor={{ false: '#57514C', true: EDITOR.accent }}
          ios_backgroundColor="#57514C"
          accessibilityLabel="Lens corrections"
        />
      </View>
      {on && profile ? (
        <>
          <CrsSlider name="LensProfileDistortionScale" label="Distortion" edit={edit} />
          <CrsSlider name="LensProfileVignettingScale" label="Vignetting" edit={edit} />
        </>
      ) : null}
      {on && missing && missing.why !== 'phone' ? (
        <Note icon={ApertureIcon}>Choose the lens on the computer once. This phone uses it from then on.</Note>
      ) : null}
    </View>
  );
}

export function EffectsPanel({ edit }: { edit: EditApi }) {
  const kept = keptFromComputer(edit.recipe);
  const untouched = EFFECTS.every((name) => edit.recipe.crs[name] === undefined);
  return (
    <View>
      <PanelHead title="Effects">
        <SmallButton
          label="Reset"
          disabled={untouched}
          accessibilityLabel="Reset the effects"
          onPress={() => {
            const crs = { ...edit.recipe.crs };
            for (const name of EFFECTS) delete crs[name];
            edit.change({ ...edit.recipe, crs }, 'Reset effects');
          }}
        />
        <TipsButton />
      </PanelHead>
      {kept.length > 0 ? (
        <Note icon={MonitorIcon}>
          {/* From the computer, or from a preset: either way the phone has no panel for them. */}
          <Text style={{ color: EDITOR.text, fontWeight: '700' }}>Also in this edit: </Text>
          {kept.join(', ')}. Shown here and kept; change them on the computer.
        </Note>
      ) : null}
      <CrsSlider name="Texture" edit={edit} />
      <CrsSlider name="Clarity2012" edit={edit} />
      <CrsSlider name="Dehaze" edit={edit} />
      <SectionTitle title="Vignette" />
      <CrsSlider name="PostCropVignetteAmount" label="Amount" edit={edit} />
      <CrsSlider name="PostCropVignetteMidpoint" edit={edit} />
      <CrsSlider name="PostCropVignetteRoundness" edit={edit} />
      <CrsSlider name="PostCropVignetteFeather" edit={edit} />
      <CrsSlider name="PostCropVignetteHighlightContrast" edit={edit} />
      <SectionTitle title="Grain" />
      <CrsSlider name="GrainAmount" label="Amount" edit={edit} />
      <CrsSlider name="GrainSize" edit={edit} />
      <CrsSlider name="GrainFrequency" edit={edit} />
    </View>
  );
}
