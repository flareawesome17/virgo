/**
 * The tools the phone draws but had no controls for until Phone editor 3:
 * Detail (board 250), Optics (251), Geometry (252) and Remove (254). The
 * same settings as the computer's panels, by Camera Raw's names, so an edit
 * made on either opens on the other as it was left.
 */
import { ActivityIndicator, Text, View } from 'react-native';
import { ArrowLeftRightIcon, Maximize2Icon, Trash2Icon } from 'lucide-react-native';
import { crsNumber } from '@/src/lib/photo-edit/crs';
import { crsGroup } from '@/src/lib/photo-edit/presets';
import { sizeFromSteps, stepsFromSize, type Spot, type SpotKind } from '@/src/lib/photo-edit/spots';
import type { UprightMode } from '@/src/lib/photo-edit/upright';
import { EditSlider } from './EditSlider';
import { OTHER_TIPS } from './slider-tips';
import { Chip, ChipRow, EditorSwitch, PanelHead, SectionTitle, Segments, SmallButton } from './bits';
import type { EditApi } from './edit-api';
import { CrsSlider, LensCorrections, type LensUi } from './panels';
import { TipsButton } from './tips-context';
import { EDITOR } from './theme';

function resetGroup(edit: EditApi, group: string, label: string, keep: (name: string) => boolean = () => false) {
  const crs = { ...edit.recipe.crs };
  for (const name of Object.keys(crs)) if (crsGroup(name) === group && !keep(name)) delete crs[name];
  edit.change({ ...edit.recipe, crs }, label);
}

function groupUntouched(edit: EditApi, group: string, keep: (name: string) => boolean = () => false): boolean {
  return !Object.keys(edit.recipe.crs).some((name) => crsGroup(name) === group && !keep(name));
}

/** A switch row: a name, a line under it, and the switch. */
function SwitchRow({ label, detail, on, onChange }: { label: string; detail?: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48 }}>
      <View style={{ flex: 1 }}>
        <Text style={{ color: EDITOR.text, fontSize: 15, fontWeight: '600' }}>{label}</Text>
        {detail ? <Text style={{ color: EDITOR.soft, fontSize: 13, lineHeight: 18 }}>{detail}</Text> : null}
      </View>
      <EditorSwitch value={on} onValueChange={onChange} accessibilityLabel={label} />
    </View>
  );
}

// ---------------------------------------------------------------- detail

/** Detail (board 250): sharpening and noise reduction. The editor zooms in while a finger is on one. */
export function DetailPanel({ edit }: { edit: EditApi }) {
  return (
    <View>
      <PanelHead title="Detail">
        <SmallButton label="Reset" disabled={groupUntouched(edit, 'detail')} onPress={() => resetGroup(edit, 'detail', 'Reset detail')} accessibilityLabel="Reset sharpening and noise reduction" />
        <TipsButton />
      </PanelHead>
      <Text style={{ color: EDITOR.muted, fontSize: 13, lineHeight: 18 }}>The photo zooms in while you slide, to show the fine detail.</Text>
      <SectionTitle title="Sharpening" />
      <CrsSlider name="Sharpness" label="Amount" edit={edit} />
      <CrsSlider name="SharpenRadius" edit={edit} />
      <CrsSlider name="SharpenDetail" edit={edit} />
      <CrsSlider name="SharpenEdgeMasking" edit={edit} />
      <SectionTitle title="Noise reduction" />
      <CrsSlider name="LuminanceSmoothing" label="Luminance" edit={edit} />
      <CrsSlider name="LuminanceNoiseReductionDetail" edit={edit} />
      <CrsSlider name="LuminanceNoiseReductionContrast" edit={edit} />
      <CrsSlider name="ColorNoiseReduction" label="Colour" edit={edit} />
      <CrsSlider name="ColorNoiseReductionDetail" label="Colour detail" edit={edit} />
      <CrsSlider name="ColorNoiseReductionSmoothness" edit={edit} />
    </View>
  );
}

// ---------------------------------------------------------------- optics

/** The lens profile's own settings: which lens it is stays when Optics is reset. */
const keepLens = (name: string) => /^LensProfile(Setup|Name|FocalLength)$/.test(name);

/** Optics (board 251): the lens profile, colour fringes, and the lens's distortion and vignetting by hand. */
export function OpticsPanel({ edit, lens }: { edit: EditApi; lens: LensUi }) {
  const ca = crsNumber(edit.recipe.crs, 'AutoLateralCA') > 0;
  return (
    <View>
      <PanelHead title="Optics">
        <SmallButton label="Reset" disabled={groupUntouched(edit, 'optics', keepLens)} onPress={() => resetGroup(edit, 'optics', 'Reset optics', keepLens)} accessibilityLabel="Reset the optics" />
        <TipsButton />
      </PanelHead>
      <LensCorrections edit={edit} lens={lens} />
      <SwitchRow
        label="Remove colour fringes"
        detail="The coloured edges a lens leaves on branches and hair"
        on={ca}
        onChange={(on) => {
          const crs = { ...edit.recipe.crs };
          if (on) crs.AutoLateralCA = 1;
          else delete crs.AutoLateralCA;
          edit.change({ ...edit.recipe, crs }, on ? 'Remove colour fringes' : 'Keep colour fringes');
        }}
      />
      <SectionTitle title="Defringe" />
      <CrsSlider name="DefringePurpleAmount" label="Purple" edit={edit} track={['#3A2F45', '#B05CE0']} />
      <CrsSlider name="DefringePurpleHueLo" edit={edit} />
      <CrsSlider name="DefringePurpleHueHi" edit={edit} />
      <CrsSlider name="DefringeGreenAmount" label="Green" edit={edit} track={['#2F3A2A', '#6FCF4A']} />
      <CrsSlider name="DefringeGreenHueLo" edit={edit} />
      <CrsSlider name="DefringeGreenHueHi" edit={edit} />
      <SectionTitle title="By hand" />
      <CrsSlider name="LensManualDistortionAmount" label="Distortion" edit={edit} />
      <CrsSlider name="VignetteAmount" label="Lens vignetting" edit={edit} />
      <CrsSlider name="VignetteMidpoint" edit={edit} />
    </View>
  );
}

// ---------------------------------------------------------------- geometry

const UPRIGHTS: { mode: UprightMode; label: string; detail: string }[] = [
  { mode: 'auto', label: 'Auto', detail: 'Levels it and stands uprights most of the way straight' },
  { mode: 'level', label: 'Level', detail: 'Turns it so the horizon is level' },
  { mode: 'vertical', label: 'Vertical', detail: 'Levels it and stops buildings leaning' },
  { mode: 'full', label: 'Full', detail: 'Levels it and straightens both ways' },
];

/**
 * Geometry (board 252): Upright, found from the photo's lines, and the
 * perspective sliders by hand. Upright shows which one is on, and Off takes
 * back only what it set (board 386): Off was Reset under another name.
 */
export function GeometryPanel({
  edit,
  finding,
  upright,
  onUpright,
  onUprightOff,
  onFill,
}: {
  edit: EditApi;
  /** Which Upright is being worked out, or null. */
  finding: UprightMode | null;
  /** Which one is on, or null. */
  upright: UprightMode | null;
  onUpright: (mode: UprightMode) => void;
  onUprightOff: () => void;
  /** Sets Scale so no empty corners show. */
  onFill: () => void;
}) {
  const untouched = groupUntouched(edit, 'geometry');
  return (
    <View>
      <PanelHead title="Geometry">
        <SmallButton label="Reset" disabled={untouched} onPress={() => resetGroup(edit, 'geometry', 'Reset geometry')} accessibilityLabel="Reset the perspective" />
        <TipsButton />
      </PanelHead>
      <SectionTitle title="Upright" />
      <ChipRow>
        <Chip label="Off" on={!upright && !finding} onPress={onUprightOff} accessibilityLabel="Upright off: takes back what Upright set" />
        {UPRIGHTS.map(({ mode, label, detail }) => (
          <Chip key={mode} label={finding === mode ? `${label}…` : label} on={(finding ?? upright) === mode} onPress={() => onUpright(mode)} accessibilityLabel={`${label}: ${detail}`} />
        ))}
      </ChipRow>
      {finding ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingBottom: 4 }}>
          <ActivityIndicator color={EDITOR.accent} size="small" />
          <Text style={{ color: EDITOR.soft, fontSize: 13 }}>Finding the lines in the photo…</Text>
        </View>
      ) : (
        <Text style={{ color: EDITOR.muted, fontSize: 13, lineHeight: 18 }}>
          {upright
            ? `${UPRIGHTS.find(({ mode }) => mode === upright)!.detail}.`
            : 'Upright sets the sliders below from the lines in the photo. The grid helps judge what stands straight.'}
        </Text>
      )}
      <CrsSlider name="PerspectiveVertical" edit={edit} />
      <CrsSlider name="PerspectiveHorizontal" edit={edit} />
      <CrsSlider name="PerspectiveRotate" edit={edit} />
      <CrsSlider name="PerspectiveAspect" edit={edit} />
      <CrsSlider name="PerspectiveScale" edit={edit} />
      <CrsSlider name="PerspectiveX" edit={edit} />
      <CrsSlider name="PerspectiveY" edit={edit} />
      <View style={{ flexDirection: 'row', marginTop: 10 }}>
        <SmallButton label="Fill the frame" icon={Maximize2Icon} onPress={onFill} disabled={untouched} accessibilityLabel="Set Scale so no empty corners show" />
      </View>
    </View>
  );
}

// ---------------------------------------------------------------- remove

/** What a new spot is made with; the sliders move the chosen spot instead when there is one. */
export interface RemoveBrush {
  kind: SpotKind;
  size: number;
  feather: number;
  opacity: number;
}

/** Remove (board 254): heal or clone, the brush, and the spots on this photo. */
export function RemovePanel({
  brush,
  onBrush,
  spots,
  spot,
  shown,
  onShown,
  onSpotDraft,
  onCommit,
  onKind,
  onAnotherSource,
  onDelete,
  onClear,
}: {
  brush: RemoveBrush;
  onBrush: (brush: RemoveBrush) => void;
  spots: readonly Spot[];
  /** The chosen spot, whose sliders show; null to set the brush for the next one. */
  spot: Spot | null;
  shown: boolean;
  onShown: (on: boolean) => void;
  onSpotDraft: (spot: Spot) => void;
  onCommit: (label: string) => void;
  onKind: (kind: SpotKind) => void;
  onAnotherSource: () => void;
  onDelete: () => void;
  onClear: () => void;
}) {
  const now = spot ?? brush;
  const change = (patch: Partial<RemoveBrush>) => {
    if (spot) onSpotDraft({ ...spot, ...patch });
    else onBrush({ ...brush, ...patch });
  };
  const done = (label: string) => {
    if (spot) onCommit(label);
  };
  const count = spots.length;
  return (
    <View>
      <PanelHead title="Remove">
        <Segments
          value={now.kind}
          options={[
            ['heal', 'Heal'],
            ['clone', 'Clone'],
          ]}
          onChange={onKind}
        />
        <TipsButton />
      </PanelHead>
      <Text style={{ color: EDITOR.soft, fontSize: 13, lineHeight: 18 }}>
        {spot
          ? 'Drag the spot to move it, or its dashed circle to copy from somewhere else.'
          : 'Paint over a speck of dust or a stray wire. Virgo copies from a clean patch nearby. Pinch with two fingers to zoom in.'}
      </Text>
      <EditSlider
        label="Size"
        value={stepsFromSize(now.size)}
        min={1}
        max={100}
        step={1}
        start={stepsFromSize(0.012)}
        format={(v) => String(Math.round(v))}
        tip={OTHER_TIPS.spotSize}
        onDraft={(v) => change({ size: sizeFromSteps(v) })}
        onCommit={() => done('Spot size')}
      />
      <EditSlider label="Feather" value={now.feather} min={0} max={100} step={1} start={50} format={(v) => String(Math.round(v))} tip={OTHER_TIPS.spotFeather} onDraft={(v) => change({ feather: Math.round(v) })} onCommit={() => done('Spot feather')} />
      <EditSlider label="Opacity" value={now.opacity} min={1} max={100} step={1} start={100} format={(v) => String(Math.round(v))} tip={OTHER_TIPS.spotOpacity} onDraft={(v) => change({ opacity: Math.round(v) })} onCommit={() => done('Spot opacity')} />
      <SwitchRow
        label="Show spots"
        detail={count ? `${count} ${count === 1 ? 'spot' : 'spots'} · tap one to choose it` : 'None yet'}
        on={shown}
        onChange={onShown}
      />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
        {spot && <SmallButton label="Another source" icon={ArrowLeftRightIcon} onPress={onAnotherSource} accessibilityLabel="Copy this spot from the next best place" />}
        {spot && <SmallButton label="Delete spot" icon={Trash2Icon} onPress={onDelete} />}
        {count > 0 && <SmallButton label="Clear all" onPress={onClear} accessibilityLabel="Delete every spot" />}
      </View>
    </View>
  );
}

