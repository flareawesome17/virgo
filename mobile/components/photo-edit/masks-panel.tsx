/**
 * The Masks tab (Phase 6b, boards 193–194): the photo's masks as chips, the
 * chosen one's sliders and shape, and the sheet that adds one.
 *
 * The same masks as the computer's (src/lib/photo-edit/masks.ts): a mask
 * made here opens there, and one made there opens and changes here. Subject,
 * Sky, Background, People and Object are found by the computer's models; the
 * phone draws them from what it found (use-photo-mattes.ts) and can add all
 * but Object once it has. An object is boxed on the computer.
 */
import { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { Pressable } from '@/components/pressable';
import {
  BoxIcon,
  BrushIcon,
  ContrastIcon,
  EraserIcon,
  EyeIcon,
  EyeOffIcon,
  LassoIcon,
  MinusIcon,
  MonitorIcon,
  MountainSnowIcon,
  PipetteIcon,
  PlusIcon,
  RectangleHorizontalIcon,
  ScanFaceIcon,
  SunMediumIcon,
  Trash2Icon,
  CircleDashedIcon,
  UserIcon,
  UsersIcon,
  WandSparklesIcon,
  type LucideIcon,
} from 'lucide-react-native';
import { BottomSheet } from '@/components/BottomSheet';
import type { ShootFinding } from '@/src/lib/photo-edit/offline/computer-shoots';
import { useTheme } from '@/src/hooks';
import { PALETTES } from '@/theme';
import {
  LOCAL_SLIDERS,
  MAX_SAMPLES,
  PART_NAMES,
  PERSON_AREAS,
  PERSON_AREA_NAMES,
  describeAreas,
  isDetected,
  maskCrsUse,
  matteKeys,
  matteWords,
  type DetectedKind,
  type PersonArea,
  type LocalKey,
  type Mask,
  type MaskPart,
  type PartKind,
  type PartMode,
} from '@/src/lib/photo-edit/masks';
import { formatSliderValue } from '@/src/lib/photo-edit/recipe';
import { EditSlider } from './EditSlider';
import { Chip, ChipRow, Note, PanelHead, SmallButton } from './bits';
import { MaskGrading, MaskMixer, MaskSwatch } from './mask-colour';
import type { BrushSettings, Creating } from './mask-overlay';
import { EDITOR, TRACKS } from './theme';

export const PART_ICONS: Record<PartKind, LucideIcon> = {
  brush: BrushIcon,
  lasso: LassoIcon,
  linear: RectangleHorizontalIcon,
  radial: CircleDashedIcon,
  colour: PipetteIcon,
  brightness: SunMediumIcon,
  subject: UserIcon,
  sky: MountainSnowIcon,
  background: ScanFaceIcon,
  people: UsersIcon,
  object: BoxIcon,
};

/** What to do on the photo while a part is being made. */
export const MAKING_HINTS: Record<Creating['kind'], string> = {
  brush: 'Paint where the change goes',
  lasso: 'Draw round what the change goes on',
  linear: 'Drag from where it’s full to where it fades',
  radial: 'Drag out from the middle of the oval',
  colour: 'Tap a colour in the photo',
  brightness: 'Tap a light or a dark in the photo',
};

/** The hint for a chosen part, on the photo. */
export function partHint(part: MaskPart | null): string | null {
  switch (part?.kind) {
    case 'radial':
      return 'Drag the middle to move · the dots to size';
    case 'linear':
      return 'Drag the ends, or the middle line to move it';
    case 'brush':
      return 'Paint to add to it';
    case 'lasso':
      return 'Drag inside it to move it';
    case 'colour':
      return 'Tap another colour to add it';
    case 'brightness':
      return 'Tap the photo to choose the range';
    default:
      return null;
  }
}

/** Brush size on its slider: 2–100, a quarter of the photograph's long side at most. */
const SIZE_SCALE = 400;

function MaskChip({ mask, on, onPress }: { mask: Mask; on: boolean; onPress: () => void }) {
  const Icon = PART_ICONS[mask.parts[0]?.kind ?? 'brush'];
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${mask.name}${mask.off ? ', hidden' : ''}`}
      accessibilityState={{ selected: on }}
      style={({ pressed }) => ({
        height: 36,
        paddingLeft: 8,
        paddingRight: 12,
        borderRadius: 12,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        backgroundColor: on ? '#FFFFFF' : EDITOR.raised,
        opacity: pressed ? 0.75 : mask.off ? 0.55 : 1,
      })}
    >
      <Icon size={16} color={on ? EDITOR.panel : EDITOR.soft} />
      <Text style={{ color: on ? EDITOR.panel : EDITOR.soft, fontSize: 13, fontWeight: '600' }}>{mask.name}</Text>
    </Pressable>
  );
}

function PartChip({ part, on, onPress }: { part: MaskPart; on: boolean; onPress: () => void }) {
  const Icon = PART_ICONS[part.kind];
  const sign = part.mode === 'subtract' ? '−' : part.mode === 'intersect' ? '∩' : '+';
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${part.mode === 'subtract' ? 'Taken away: ' : ''}${PART_NAMES[part.kind]}`}
      accessibilityState={{ selected: on }}
      style={({ pressed }) => ({
        height: 30,
        paddingHorizontal: 10,
        borderRadius: 999,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        borderWidth: 1,
        borderColor: on ? '#FFFFFF' : EDITOR.line,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <Text style={{ color: part.mode === 'subtract' ? EDITOR.danger : EDITOR.accent, fontSize: 13, fontWeight: '700' }}>{sign}</Text>
      <Icon size={14} color={EDITOR.soft} />
      <Text style={{ color: EDITOR.soft, fontSize: 12, fontWeight: '600' }}>{PART_NAMES[part.kind]}</Text>
    </Pressable>
  );
}

function RoundToggle({ on, icon: Icon, offIcon: OffIcon, label, onPress }: { on: boolean; icon: LucideIcon; offIcon?: LucideIcon; label: string; onPress: () => void }) {
  const Shown = !on && OffIcon ? OffIcon : Icon;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="switch"
      accessibilityLabel={label}
      accessibilityState={{ checked: on }}
      hitSlop={6}
      style={({ pressed }) => ({
        width: 40,
        height: 32,
        borderRadius: 999,
        backgroundColor: EDITOR.raised,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <Shown size={16} color={on ? EDITOR.accent : EDITOR.soft} />
    </Pressable>
  );
}

export interface MasksPanelProps {
  masks: readonly Mask[];
  mask: Mask | null;
  part: MaskPart | null;
  /** A part being made: into `mask`, or a new mask called `name`. */
  creating: (Creating & { name: string; mask: string | null }) | null;
  overlay: boolean;
  brush: BrushSettings;
  /** Mattes a shown mask needs that no computer has found for this photo. */
  missing: string[];
  mattesLoading: boolean;
  mattesFailed: boolean;
  /** For a copy from the computer's Library: how its finding stands there. */
  finding?: ShootFinding | null;
  onRetryMattes: () => void;
  onOverlay: (on: boolean) => void;
  onChoose: (maskId: string) => void;
  onChoosePart: (partId: string) => void;
  onAdd: (mode: PartMode, target: string | null) => void;
  onCancel: () => void;
  onBrush: (brush: BrushSettings) => void;
  onAdjustDraft: (key: LocalKey, value: number) => void;
  onPartDraft: (part: MaskPart) => void;
  onMaskDraft: (mask: Mask) => void;
  onCommit: (label?: string) => void;
  onChange: (mask: Mask, label: string) => void;
  onDeletePart: () => void;
  onDeleteMask: () => void;
}

/** The mask's sliders a section at a time, as the computer's panel groups them. */
type SliderSection = 'light' | 'colour' | 'grading' | 'mixer' | 'effects' | 'detail';
const SECTIONS: readonly [SliderSection, string][] = [
  ['light', 'Light'],
  ['colour', 'Colour'],
  ['grading', 'Grading'],
  ['mixer', 'Mixer'],
  ['effects', 'Effects'],
  ['detail', 'Detail'],
];

export function MasksPanel(props: MasksPanelProps) {
  const { masks, mask, part, creating, overlay, brush, missing } = props;
  const [section, setSection] = useState<SliderSection>('light');
  const chooser = (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={{ marginRight: -20, flexGrow: 0 }}
      contentContainerStyle={{ gap: 6, paddingTop: 8, paddingBottom: 10, paddingRight: 20 }}
    >
      {masks.map((m) => (
        <MaskChip key={m.id} mask={m} on={creating ? creating.mask === m.id : m.id === mask?.id} onPress={() => props.onChoose(m.id)} />
      ))}
      {creating && !creating.mask && (
        <View style={{ height: 36, paddingHorizontal: 12, borderRadius: 12, justifyContent: 'center', backgroundColor: '#FFFFFF' }}>
          <Text style={{ color: EDITOR.panel, fontSize: 13, fontWeight: '600' }}>{creating.name}</Text>
        </View>
      )}
      <Pressable
        onPress={() => props.onAdd('add', null)}
        accessibilityRole="button"
        accessibilityLabel="Add a mask"
        style={({ pressed }) => ({
          height: 36,
          paddingLeft: 8,
          paddingRight: 12,
          borderRadius: 12,
          borderWidth: 1,
          borderColor: 'rgba(255,255,255,0.25)',
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          opacity: pressed ? 0.7 : 1,
        })}
      >
        <PlusIcon size={16} color="#FFFFFF" />
        <Text style={{ color: EDITOR.text, fontSize: 13, fontWeight: '600' }}>Add</Text>
      </Pressable>
    </ScrollView>
  );

  if (creating) {
    return (
      <View>
        {chooser}
        <PanelHead title={`${creating.mode === 'subtract' ? 'Taking away' : 'Adding'}: ${PART_NAMES[creating.kind]}`}>
          <SmallButton label="Cancel" onPress={props.onCancel} />
        </PanelHead>
        <Text style={{ color: EDITOR.soft, fontSize: 14, lineHeight: 20 }}>{MAKING_HINTS[creating.kind]}.</Text>
        {creating.kind === 'brush' && <BrushControls brush={brush} onBrush={props.onBrush} />}
      </View>
    );
  }

  if (!mask) {
    return (
      <View>
        {chooser}
        <Text style={{ color: EDITOR.soft, fontSize: 14, lineHeight: 20, marginTop: 4 }}>
          {masks.length
            ? 'Choose a mask to change it, or add one.'
            : 'A mask changes one part of the photo: brighten a face, darken a sky. Tap Add to start one.'}
        </Text>
      </View>
    );
  }

  const value = (key: LocalKey) => mask.adjust[key] ?? 0;
  const found = mask.parts.filter(isDetected).flatMap(matteKeys);
  const lacking = matteWords(missing.filter((key) => found.includes(key)));
  return (
    <View>
      {chooser}
      <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
        <SmallButton label="Add to it" icon={PlusIcon} onPress={() => props.onAdd('add', mask.id)} accessibilityLabel={`Add to ${mask.name}`} />
        <SmallButton label="Take away" icon={MinusIcon} onPress={() => props.onAdd('subtract', mask.id)} accessibilityLabel={`Take away from ${mask.name}`} />
        <View style={{ flex: 1 }} />
        <RoundToggle on={overlay} icon={EyeIcon} offIcon={EyeOffIcon} label="Show the red overlay" onPress={() => props.onOverlay(!overlay)} />
      </View>

      {mask.parts.length > 1 && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={{ marginRight: -20, flexGrow: 0 }}
          contentContainerStyle={{ gap: 6, paddingTop: 10, paddingRight: 20 }}
        >
          {mask.parts.map((p) => (
            <PartChip key={p.id} part={p} on={p.id === part?.id} onPress={() => props.onChoosePart(p.id)} />
          ))}
        </ScrollView>
      )}

      {lacking.length > 0 && (
        <Note icon={MonitorIcon} tone={props.mattesFailed && !props.finding ? 'warning' : 'plain'}>
          {props.finding ? (
            <Text>{findingWords(props.finding, lacking)} It’s kept.</Text>
          ) : props.mattesFailed ? (
            <Text onPress={props.onRetryMattes} accessibilityRole="button">
              Couldn’t get {lacking} the computer found. <Text style={{ color: EDITOR.text, fontWeight: '700' }}>Try again</Text>
            </Text>
          ) : props.mattesLoading ? (
            `Getting ${lacking} the computer found…`
          ) : (
            <>
              <Text style={{ color: EDITOR.text, fontWeight: '700' }}>Open this photo on the computer once. </Text>
              {lacking.charAt(0).toUpperCase() + lacking.slice(1)} hasn’t been found there yet, so this phone can’t draw that part. It’s kept.
            </>
          )}
        </Note>
      )}

      <ChipRow>
        {SECTIONS.map(([key, label]) => (
          <Chip key={key} label={label} on={key === section} onPress={() => setSection(key)} />
        ))}
      </ChipRow>
      {section === 'light' && maskCrsUse(mask.crs).curve && (
        <Note icon={MonitorIcon} tone="plain">
          This mask’s curve was made on a computer. The phone draws it and keeps it.
        </Note>
      )}
      {section === 'grading' ? (
        <MaskGrading mask={mask} onDraft={props.onMaskDraft} onCommit={props.onCommit} />
      ) : section === 'mixer' ? (
        <MaskMixer mask={mask} onDraft={props.onMaskDraft} onCommit={props.onCommit} />
      ) : (
        LOCAL_SLIDERS.filter((spec) => spec.group === section).map((spec) => (
        <EditSlider
          key={spec.key}
          label={spec.label}
          value={value(spec.key)}
          min={spec.min}
          max={spec.max}
          step={spec.step}
          format={(v) => formatSliderValue(spec, v)}
          track={spec.key === 'temp' ? TRACKS.temp : spec.key === 'tint' ? TRACKS.tint : spec.key === 'hue' ? TRACKS.hue : undefined}
          onDraft={(v) => props.onAdjustDraft(spec.key, v)}
          onCommit={() => props.onCommit(`${mask.name} ${spec.label}`)}
        />
        ))
      )}
      {section === 'colour' && <MaskSwatch mask={mask} onDraft={props.onMaskDraft} onCommit={props.onCommit} />}

      {part && <PartControls part={part} brush={brush} onBrush={props.onBrush} onDraft={props.onPartDraft} onCommit={props.onCommit} />}

      <EditSlider
        label="Amount"
        value={mask.amount}
        min={0}
        max={100}
        step={1}
        start={100}
        format={(v) => `${Math.round(v)}%`}
        onDraft={(v) => props.onMaskDraft({ ...mask, amount: Math.round(v) })}
        onCommit={() => props.onCommit(`${mask.name} amount`)}
      />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 12 }}>
        <SmallButton
          label={mask.invert ? 'Inverted' : 'Invert'}
          icon={ContrastIcon}
          fill={mask.invert}
          onPress={() => props.onChange({ ...mask, invert: !mask.invert }, mask.invert ? `${mask.name} not inverted` : `Invert ${mask.name}`)}
          accessibilityLabel={mask.invert ? `${mask.name} is inverted. Turn it back` : `Invert ${mask.name}`}
        />
        <SmallButton
          label={mask.off ? 'Show' : 'Hide'}
          icon={mask.off ? EyeIcon : EyeOffIcon}
          onPress={() => props.onChange({ ...mask, off: !mask.off }, mask.off ? `Show ${mask.name}` : `Hide ${mask.name}`)}
          accessibilityLabel={mask.off ? `Show ${mask.name}` : `Hide ${mask.name}`}
        />
        {part && mask.parts.length > 1 && (
          <SmallButton label="Remove part" icon={Trash2Icon} onPress={props.onDeletePart} accessibilityLabel={`Remove ${PART_NAMES[part.kind]} from ${mask.name}`} />
        )}
        <SmallButton label="Delete mask" icon={Trash2Icon} onPress={props.onDeleteMask} accessibilityLabel={`Delete ${mask.name}`} />
      </View>
    </View>
  );
}

function BrushControls({ brush, onBrush }: { brush: BrushSettings; onBrush: (brush: BrushSettings) => void }) {
  return (
    <View style={{ marginTop: 4 }}>
      <View style={{ flexDirection: 'row', gap: 6, marginTop: 6 }}>
        <SmallButton label="Paint" icon={BrushIcon} fill={!brush.erase} onPress={() => onBrush({ ...brush, erase: false })} accessibilityLabel="Paint the mask on" />
        <SmallButton label="Erase" icon={EraserIcon} fill={brush.erase} onPress={() => onBrush({ ...brush, erase: true })} accessibilityLabel="Erase the mask" />
      </View>
      <EditSlider
        label="Size"
        value={Math.round(brush.size * SIZE_SCALE)}
        min={2}
        max={100}
        step={1}
        start={16}
        format={(v) => String(Math.round(v))}
        onDraft={(v) => onBrush({ ...brush, size: v / SIZE_SCALE })}
        onCommit={() => {}}
      />
      <EditSlider label="Feather" value={brush.feather} min={0} max={100} step={1} start={60} format={(v) => String(Math.round(v))} onDraft={(v) => onBrush({ ...brush, feather: Math.round(v) })} onCommit={() => {}} />
      <EditSlider label="Flow" value={brush.flow} min={1} max={100} step={1} start={60} format={(v) => String(Math.round(v))} onDraft={(v) => onBrush({ ...brush, flow: Math.round(v) })} onCommit={() => {}} />
      <EditSlider
        label="Density"
        value={brush.density}
        min={1}
        max={100}
        step={1}
        start={100}
        format={(v) => String(Math.round(v))}
        onDraft={(v) => onBrush({ ...brush, density: Math.round(v) })}
        onCommit={() => {}}
      />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 8 }}>
        <SmallButton
          label="Auto Mask"
          icon={WandSparklesIcon}
          fill={brush.auto}
          onPress={() => onBrush({ ...brush, auto: !brush.auto })}
          accessibilityLabel={brush.auto ? 'Turn Auto Mask off' : 'Turn Auto Mask on'}
        />
        <Text style={{ flex: 1, color: EDITOR.soft, fontSize: 12, lineHeight: 16 }}>
          {brush.auto ? 'Stops at edges: keep the middle of the brush on what you paint.' : 'Density is the most one stroke lays down.'}
        </Text>
      </View>
    </View>
  );
}

/** The chosen part's own settings: a radial's feather, a range's reach, the brush. */
function PartControls({
  part,
  brush,
  onBrush,
  onDraft,
  onCommit,
}: {
  part: MaskPart;
  brush: BrushSettings;
  onBrush: (brush: BrushSettings) => void;
  onDraft: (part: MaskPart) => void;
  onCommit: (label?: string) => void;
}) {
  const title = (
    <Text style={{ color: EDITOR.muted, fontSize: 12, fontWeight: '700', letterSpacing: 0.4, marginTop: 16 }}>
      {PART_NAMES[part.kind].toUpperCase()}
    </Text>
  );
  switch (part.kind) {
    case 'people': {
      const choose = (area: PersonArea | null) => {
        let areas: PersonArea[] | undefined;
        if (area) {
          const now = part.areas ?? [];
          // From whole people, a tap keeps to that area alone.
          const next = !now.length ? [area] : now.includes(area) ? now.filter((a) => a !== area) : [...now, area];
          const ordered = PERSON_AREAS.filter((a) => next.includes(a));
          areas = ordered.length && ordered.length < PERSON_AREAS.length ? ordered : undefined;
        }
        const { areas: _gone, ...rest } = part;
        void _gone;
        onDraft(areas ? { ...rest, areas } : rest);
        onCommit(`People: ${describeAreas(areas).toLowerCase()}`);
      };
      return (
        <View>
          {title}
          <ChipRow>
            <Chip label="Whole people" on={!part.areas?.length} onPress={() => choose(null)} />
            {PERSON_AREAS.map((area) => (
              <Chip key={area} label={PERSON_AREA_NAMES[area]} on={!part.areas?.length || part.areas.includes(area)} onPress={() => choose(area)} />
            ))}
          </ChipRow>
          <Text style={{ color: EDITOR.soft, fontSize: 13, lineHeight: 18, marginTop: 6 }}>Everyone in the photo, as the computer found them.</Text>
        </View>
      );
    }
    case 'object':
      return (
        <View>
          {title}
          <Text style={{ color: EDITOR.soft, fontSize: 13, lineHeight: 18, marginTop: 6 }}>Boxed and found on the computer. The phone draws it and keeps it.</Text>
        </View>
      );
    case 'radial':
      return (
        <View>
          {title}
          <EditSlider label="Feather" value={part.feather} min={0} max={100} step={1} start={50} format={(v) => String(Math.round(v))} onDraft={(v) => onDraft({ ...part, feather: Math.round(v) })} onCommit={() => onCommit('Radial feather')} />
        </View>
      );
    case 'brush':
      return (
        <View>
          {title}
          <BrushControls brush={brush} onBrush={onBrush} />
        </View>
      );
    case 'lasso':
      return (
        <View>
          {title}
          <EditSlider label="Feather" value={part.feather} min={0} max={100} step={1} start={20} format={(v) => String(Math.round(v))} onDraft={(v) => onDraft({ ...part, feather: Math.round(v) })} onCommit={() => onCommit('Lasso feather')} />
          <Text style={{ color: EDITOR.soft, fontSize: 13, lineHeight: 18, marginTop: 6 }}>To change its shape, add or take away another lasso.</Text>
        </View>
      );
    case 'colour':
      return (
        <View>
          {title}
          <Text style={{ color: EDITOR.soft, fontSize: 13, lineHeight: 18, marginTop: 6 }}>
            {part.samples.length} of {MAX_SAMPLES} colours. Tap the photo to add another.
          </Text>
          <EditSlider label="Refine" value={part.refine} min={0} max={100} step={1} start={50} format={(v) => String(Math.round(v))} onDraft={(v) => onDraft({ ...part, refine: Math.round(v) })} onCommit={() => onCommit('Colour range refine')} />
        </View>
      );
    case 'brightness':
      return (
        <View>
          {title}
          <EditSlider label="Darkest" value={part.lo} min={0} max={100} step={1} start={0} format={(v) => String(Math.round(v))} onDraft={(v) => onDraft({ ...part, lo: Math.min(Math.round(v), part.hi) })} onCommit={() => onCommit('Brightness range')} />
          <EditSlider label="Lightest" value={part.hi} min={0} max={100} step={1} start={100} format={(v) => String(Math.round(v))} onDraft={(v) => onDraft({ ...part, hi: Math.max(Math.round(v), part.lo) })} onCommit={() => onCommit('Brightness range')} />
          <EditSlider label="Smoothness" value={part.smooth} min={0} max={100} step={1} start={30} format={(v) => String(Math.round(v))} onDraft={(v) => onDraft({ ...part, smooth: Math.round(v) })} onCommit={() => onCommit('Brightness range smoothness')} />
        </View>
      );
    default:
      return null;
  }
}

// ---------------------------------------------------------------- adding (board 194)

const KINDS: { kind: Creating['kind']; label: string; detail: string }[] = [
  { kind: 'brush', label: 'Brush', detail: 'Paint where the change goes' },
  { kind: 'lasso', label: 'Lasso', detail: 'Draw round what the change goes on' },
  { kind: 'linear', label: 'Linear', detail: 'A soft edge across the photo, like a sky' },
  { kind: 'radial', label: 'Radial', detail: 'An oval, soft at the edge' },
  { kind: 'colour', label: 'Colour range', detail: 'Tap a colour; everything like it' },
  { kind: 'brightness', label: 'Brightness range', detail: 'Only the lights, or only the darks' },
];

const FOUND: { kind: DetectedKind; label: string; detail: string }[] = [
  { kind: 'subject', label: 'Subject', detail: 'The people or the thing the photo is of' },
  { kind: 'sky', label: 'Sky', detail: 'Everything that’s sky' },
  { kind: 'background', label: 'Background', detail: 'All but the subject' },
  { kind: 'people', label: 'People', detail: 'Everyone, or only their hair, skin or clothes' },
];

/** Where a copy from the computer's Library stands, for the masks it can't draw yet. */
function findingWords(finding: ShootFinding, what: string): string {
  const computer = finding.computer ?? 'The computer';
  if (!finding.on) return `Finding ${what} is off for this shoot. Turn on “Find subjects, skies and people for the phone” on ${computer}.`;
  if (finding.thisOne) return `${computer} has found ${what} for this photo. It comes down with the shoot’s copies.`;
  return `${computer} is still finding ${what}: ${finding.found.toLocaleString('en-US')} of ${finding.total.toLocaleString('en-US')} photos. This one comes when it’s done and this phone is online.`;
}

/** The matte a found part on the add sheet needs to be there first. */
const FOUND_NEEDS: Record<string, 'subject' | 'sky' | 'people'> = { subject: 'subject', sky: 'sky', background: 'subject', people: 'people' };

function KindRow({ icon: Icon, label, detail, disabled = false, onPress }: { icon: LucideIcon; label: string; detail: string; disabled?: boolean; onPress: () => void }) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      accessibilityLabel={`${label}. ${detail}`}
      className="flex-row items-center gap-3 min-h-[58px] px-1 active:opacity-70"
      style={{ opacity: disabled ? 0.45 : 1 }}
    >
      <View className="w-10 h-10 rounded-xl bg-muted items-center justify-center">
        <Icon size={20} color={palette.foreground} />
      </View>
      <View className="flex-1">
        <Text className="text-foreground text-[15px] font-semibold">{label}</Text>
        <Text className="text-muted-foreground text-[13px] leading-[18px]">{detail}</Text>
      </View>
    </Pressable>
  );
}

export function AddMaskSheet({
  visible,
  mode,
  target,
  found,
  finding = null,
  onClose,
  onPick,
}: {
  visible: boolean;
  mode: PartMode;
  /** The mask being added to or taken from; null for a new mask. */
  target: Mask | null;
  /** Which of the computer's finds this photo has. */
  found: { subject: boolean; sky: boolean; people: boolean };
  /** For a copy from the computer's Library (boards 232–233): how its finding stands there. */
  finding?: ShootFinding | null;
  onClose: () => void;
  onPick: (kind: PartKind) => void;
}) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const title = target ? (mode === 'subtract' ? `Take away from ${target.name}` : `Add to ${target.name}`) : 'Add a mask';
  const usable = FOUND.filter((f) => found[FOUND_NEEDS[f.kind]]);
  return (
    <BottomSheet visible={visible} onClose={onClose}>
      <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 12 }}>
        <Text accessibilityRole="header" className="text-foreground text-[19px] font-bold px-1 pt-1 pb-1.5">
          {title}
        </Text>
        {KINDS.map((k) => (
          <KindRow key={k.kind} icon={PART_ICONS[k.kind]} label={k.label} detail={k.detail} onPress={() => onPick(k.kind)} />
        ))}
        {finding ? (
          <>
            <Text className="text-muted-foreground text-[12px] font-bold px-1 pt-3 pb-1" style={{ letterSpacing: 0.5 }}>
              {`FOUND ON ${(finding.computer ?? 'the computer').toUpperCase()}`}
            </Text>
            {FOUND.map((f) => {
              const ready = usable.includes(f);
              return <KindRow key={f.kind} icon={PART_ICONS[f.kind]} label={f.label} detail={f.detail} disabled={!ready} onPress={() => onPick(f.kind)} />;
            })}
            {usable.length < FOUND.length && (
              <View className="flex-row gap-2.5 p-3 rounded-[14px] bg-muted mt-1.5">
                <MonitorIcon size={18} color={palette.mutedForeground} />
                <Text className="flex-1 text-muted-foreground text-[13px] leading-[18px]">
                  {findingWords(finding, 'these')} Brush, Linear, Radial and the ranges work now.
                </Text>
              </View>
            )}
          </>
        ) : usable.map((f) => (
          <KindRow key={f.kind} icon={PART_ICONS[f.kind]} label={f.label} detail={`${f.detail}, as the computer found it`} onPress={() => onPick(f.kind)} />
        ))}
        {!finding && usable.length < FOUND.length && (
          <>
            <KindRow
              icon={UserIcon}
              label={usable.length ? 'More found parts' : 'Subject, Sky, Background, People'}
              detail="Found on the computer for now"
              disabled
              onPress={() => {}}
            />
            <View className="flex-row gap-2.5 p-3 rounded-[14px] bg-muted mt-1.5">
              <MonitorIcon size={18} color={palette.mutedForeground} />
              <Text className="flex-1 text-muted-foreground text-[13px] leading-[18px]">
                A Subject, Sky, People or Object mask made on the computer opens here and its sliders work. Finding them on the phone needs models too
                big to download for now.
              </Text>
            </View>
          </>
        )}
      </ScrollView>
    </BottomSheet>
  );
}
