/**
 * The Masks tab (Phase 6b, boards 193–194): the photo's masks as chips, the
 * chosen one's sliders and shape, and the sheet that adds one.
 *
 * The same masks as the computer's (src/lib/photo-edit/masks.ts): a mask
 * made here opens there, and one made there opens and changes here. Subject,
 * Sky, Background, People and Object are found by models too big for a
 * phone: Virgo's server runs them when the phone asks (boards 238–243), and a
 * computer that opened the photo has found them already. The phone draws them
 * from what was found (use-photo-mattes.ts).
 */
import { useState, type ReactNode } from 'react';
import { ActivityIndicator, ScrollView, Text, View } from 'react-native';
import { Canvas, Picture } from '@shopify/react-native-skia';
import { Pressable } from '@/components/pressable';
import {
  BlendIcon,
  BoxIcon,
  BrushIcon,
  CheckIcon,
  CloudOffIcon,
  ContrastIcon,
  EraserIcon,
  EyeIcon,
  EyeOffIcon,
  EllipsisIcon,
  LassoIcon,
  MinusIcon,
  MonitorIcon,
  MountainSnowIcon,
  PipetteIcon,
  PlusIcon,
  RectangleHorizontalIcon,
  ScanFaceIcon,
  SparklesIcon,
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
import { OTHER_TIPS, maskTip } from './slider-tips';
import { Chip, ChipRow, Note, PanelHead, SmallButton } from './bits';
import { MaskGrading, MaskMixer, MaskSwatch } from './mask-colour';
import type { BrushSettings, Creating } from './mask-overlay';
import { EDITOR, TRACKS } from './theme';
import type { Thumb } from './presets-panel';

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
  object: 'Drag a box round it',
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

/** What a mask is made of, under its name in the list. */
function maskLine(mask: Mask): string {
  const kinds = [...new Set(mask.parts.map((part) => PART_NAMES[part.kind]))];
  const made = kinds.length ? kinds.join(' + ') : 'Empty';
  const parts = mask.parts.length > 1 ? ` · ${mask.parts.length} parts` : '';
  return `${made}${mask.invert ? ', outside' : ''}${parts}${mask.off ? ' · hidden' : ''}`;
}

/** A mask in the list (board 246): its outline, its name, the eye, and ⋯. */
function MaskRow({ mask, on, thumb, onPress, onEye, onMenu }: { mask: Mask; on: boolean; thumb?: Thumb | null; onPress: () => void; onEye?: () => void; onMenu?: () => void }) {
  const Icon = PART_ICONS[mask.parts[0]?.kind ?? 'brush'];
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingLeft: 8, paddingRight: 2, marginHorizontal: -8, minHeight: 48, borderRadius: 12, backgroundColor: on ? EDITOR.raised : 'transparent' }}>
      <Pressable
        onPress={onPress}
        accessibilityRole="button"
        accessibilityLabel={`${mask.name}. ${maskLine(mask)}`}
        accessibilityState={{ selected: on }}
        style={({ pressed }) => ({ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6, opacity: pressed ? 0.7 : mask.off ? 0.55 : 1 })}
      >
        <View style={{ width: 40, height: 30, borderRadius: 6, overflow: 'hidden', backgroundColor: '#000000', alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: 'rgba(255,255,255,0.2)' }}>
          {thumb ? (
            <Canvas style={{ width: thumb.width, height: thumb.height }} pointerEvents="none">
              <Picture picture={thumb.picture} />
            </Canvas>
          ) : (
            <Icon size={15} color={EDITOR.soft} />
          )}
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text numberOfLines={1} style={{ color: EDITOR.text, fontSize: 14, fontWeight: '700' }}>
            {mask.name}
          </Text>
          <Text numberOfLines={1} style={{ color: EDITOR.muted, fontSize: 12 }}>
            {maskLine(mask)}
          </Text>
        </View>
      </Pressable>
      {onEye && (
        <Pressable
          onPress={onEye}
          accessibilityRole="switch"
          accessibilityLabel={`Show ${mask.name}'s change on the photo`}
          accessibilityState={{ checked: !mask.off }}
          hitSlop={4}
          style={({ pressed }) => ({ width: 40, height: 40, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.6 : 1 })}
        >
          {mask.off ? <EyeOffIcon size={18} color={EDITOR.muted} /> : <EyeIcon size={18} color={EDITOR.soft} />}
        </Pressable>
      )}
      {onMenu && (
        <Pressable
          onPress={onMenu}
          accessibilityRole="button"
          accessibilityLabel={`More for ${mask.name}: edit the rest, duplicate, rename, overlay, delete`}
          hitSlop={4}
          style={({ pressed }) => ({ width: 40, height: 40, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.6 : 1 })}
        >
          <EllipsisIcon size={18} color={EDITOR.soft} />
        </Pressable>
      )}
    </View>
  );
}

/** Inside or Outside (board 246): which side of the mask its sliders change. */
function SideSwitch({ mask, onChange }: { mask: Mask; onChange: (mask: Mask, label: string) => void }) {
  const options: [boolean, string][] = [
    [false, 'Inside'],
    [true, 'Outside'],
  ];
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={`Which side of ${mask.name} the sliders change`} style={{ flexDirection: 'row', padding: 3, borderRadius: 12, backgroundColor: EDITOR.raised, marginTop: 10 }}>
      {options.map(([invert, label]) => {
        const on = mask.invert === invert;
        return (
          <Pressable className="active:opacity-60"
            key={label}
            onPress={() => !on && onChange({ ...mask, invert }, invert ? `${mask.name}: outside` : `${mask.name}: inside`)}
            accessibilityRole="radio"
            accessibilityState={{ checked: on }}
            accessibilityLabel={invert ? `Outside: everything except ${mask.name}` : `Inside: ${mask.name} itself`}
            style={{ flex: 1, height: 32, borderRadius: 9, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, backgroundColor: on ? '#FFFFFF' : 'transparent' }}
          >
            {invert && <ContrastIcon size={15} color={on ? EDITOR.panel : EDITOR.soft} />}
            <Text style={{ color: on ? EDITOR.panel : EDITOR.soft, fontSize: 13, fontWeight: '700' }}>{label}</Text>
          </Pressable>
        );
      })}
    </View>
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
  /** What Virgo is finding now (board 239), as words: "the subject". */
  seeking?: string | null;
  /** Whether Virgo can find what's missing now: online, and the server finds masks. */
  canFind?: boolean;
  /** The box drawn round an object, before it is found (board 241). */
  objectBox?: readonly number[] | null;
  onFindObject?: () => void;
  onFindMissing?: () => void;
  onStopSeeking?: () => void;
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
  /** Each mask's outline, white where it changes the photo, for its row. */
  thumbs?: Record<string, Thumb | null>;
  /** ⋯ on a mask's row (board 247). */
  onMenu?: (maskId: string) => void;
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
    <View style={{ paddingBottom: 2 }}>
      <PanelHead title="Masks">
        <Pressable
          onPress={() => props.onAdd('add', null)}
          accessibilityRole="button"
          accessibilityLabel="Add a mask"
          style={({ pressed }) => ({
            height: 32,
            paddingLeft: 8,
            paddingRight: 12,
            borderRadius: 999,
            borderWidth: 1,
            borderColor: 'rgba(255,255,255,0.25)',
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            opacity: pressed ? 0.7 : 1,
          })}
        >
          <PlusIcon size={15} color="#FFFFFF" />
          <Text style={{ color: EDITOR.text, fontSize: 13, fontWeight: '600' }}>Add</Text>
        </Pressable>
      </PanelHead>
      {masks.map((m) => (
        <MaskRow
          key={m.id}
          mask={m}
          on={creating ? creating.mask === m.id : m.id === mask?.id}
          thumb={props.thumbs?.[m.id]}
          onPress={() => props.onChoose(m.id)}
          onEye={creating ? undefined : () => props.onChange({ ...m, off: !m.off }, m.off ? `Show ${m.name}` : `Hide ${m.name}`)}
          onMenu={creating || !props.onMenu ? undefined : () => props.onMenu?.(m.id)}
        />
      ))}
      {creating && !creating.mask && (
        <View style={{ minHeight: 48, marginHorizontal: -8, paddingHorizontal: 8, borderRadius: 12, flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: EDITOR.raised }}>
          <View style={{ width: 40, height: 30, borderRadius: 6, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: 'rgba(255,255,255,0.2)' }}>
            {(() => {
              const Icon = PART_ICONS[creating.kind];
              return <Icon size={15} color={EDITOR.soft} />;
            })()}
          </View>
          <Text style={{ color: EDITOR.text, fontSize: 14, fontWeight: '700' }}>{creating.name}</Text>
        </View>
      )}
    </View>
  );

  const seekingCard = props.seeking ? <SeekingCard what={props.seeking} onCancel={props.onStopSeeking} /> : null;

  if (creating?.kind === 'object') {
    const ready = !!props.objectBox && !props.seeking && props.canFind !== false;
    return (
      <View>
        {chooser}
        <PanelHead title={`${creating.mode === 'subtract' ? 'Taking away' : 'Adding'}: ${PART_NAMES.object}`}>
          <SmallButton label="Cancel" onPress={() => (props.seeking ? props.onStopSeeking?.() : props.onCancel())} />
        </PanelHead>
        {seekingCard ?? (
          <>
            <Text style={{ color: EDITOR.soft, fontSize: 13, lineHeight: 18, paddingBottom: 10 }}>
              {props.canFind === false
                ? 'Finding an object needs internet. Brush, Lasso, Linear, Radial and the ranges work now.'
                : 'Draw a box round the thing you want, a bit bigger than it. Drag the corners to fix it.'}
            </Text>
            <Pressable
              onPress={props.onFindObject}
              disabled={!ready}
              accessibilityRole="button"
              accessibilityState={{ disabled: !ready }}
              style={({ pressed }) => ({
                height: 46,
                borderRadius: 14,
                backgroundColor: EDITOR.fill,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
                opacity: !ready ? 0.45 : pressed ? 0.8 : 1,
              })}
            >
              <SparklesIcon size={18} color="#FFFFFF" />
              <Text style={{ color: '#FFFFFF', fontSize: 15, fontWeight: '700' }}>Find it</Text>
            </Pressable>
          </>
        )}
      </View>
    );
  }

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

  if (seekingCard && !mask) {
    return (
      <View>
        {chooser}
        {seekingCard}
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
        <RoundToggle on={overlay} icon={BlendIcon} label="Show the overlay on the photo" onPress={() => props.onOverlay(!overlay)} />
      </View>

      <SideSwitch mask={mask} onChange={props.onChange} />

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

      {seekingCard}

      {lacking.length > 0 && !props.seeking && (
        <Note icon={props.canFind ? SparklesIcon : MonitorIcon} tone={props.mattesFailed && !props.finding ? 'warning' : 'plain'}>
          {props.finding ? (
            <Text>{findingWords(props.finding, lacking)} It’s kept.</Text>
          ) : props.mattesFailed ? (
            <Text onPress={props.onRetryMattes} accessibilityRole="button">
              Couldn’t get {lacking} the computer found. <Text style={{ color: EDITOR.text, fontWeight: '700' }}>Try again</Text>
            </Text>
          ) : props.mattesLoading ? (
            `Getting ${lacking} the computer found…`
          ) : props.canFind ? (
            <Text onPress={props.onFindMissing} accessibilityRole="button">
              {lacking.charAt(0).toUpperCase() + lacking.slice(1)} hasn’t been found on this photo yet. <Text style={{ color: EDITOR.text, fontWeight: '700' }}>Find it on Virgo</Text>
            </Text>
          ) : (
            <>
              <Text style={{ color: EDITOR.text, fontWeight: '700' }}>Open this photo on the computer once. </Text>
              {lacking.charAt(0).toUpperCase() + lacking.slice(1)} hasn’t been found there yet, so this phone can’t draw that part. It’s kept.
            </>
          )}
        </Note>
      )}

      <View pointerEvents={props.seeking ? 'none' : 'auto'} style={{ opacity: props.seeking ? 0.4 : 1 }}>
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
          tip={maskTip(spec.key)}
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
        tip={OTHER_TIPS.maskAmount}
        onDraft={(v) => props.onMaskDraft({ ...mask, amount: Math.round(v) })}
        onCommit={() => props.onCommit(`${mask.name} amount`)}
      />
      {part && mask.parts.length > 1 && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 12 }}>
          <SmallButton label="Remove part" icon={Trash2Icon} onPress={props.onDeletePart} accessibilityLabel={`Remove ${PART_NAMES[part.kind]} from ${mask.name}`} />
        </View>
      )}
      </View>
    </View>
  );
}

/** Virgo finding a part (board 239): a few seconds, and the rest of the editor keeps working. */
function SeekingCard({ what, onCancel }: { what: string; onCancel?: () => void }) {
  return (
    <View
      accessibilityLiveRegion="polite"
      style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, paddingHorizontal: 12, borderRadius: 14, backgroundColor: EDITOR.raised, marginTop: 10, marginBottom: 4 }}
    >
      <ActivityIndicator color={EDITOR.accent} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ color: EDITOR.text, fontSize: 15, fontWeight: '700' }}>Finding {what}</Text>
        <Text style={{ color: EDITOR.muted, fontSize: 13, lineHeight: 18 }}>On Virgo, a few seconds. Other tools keep working.</Text>
      </View>
      {onCancel && <SmallButton label="Cancel" onPress={onCancel} accessibilityLabel={`Stop finding ${what}`} />}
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
      <EditSlider label="Flow" value={brush.flow} min={1} max={100} step={1} start={60} format={(v) => String(Math.round(v))} tip={OTHER_TIPS.brushFlow} onDraft={(v) => onBrush({ ...brush, flow: Math.round(v) })} onCommit={() => {}} />
      <EditSlider
        label="Density"
        value={brush.density}
        min={1}
        max={100}
        step={1}
        start={100}
        format={(v) => String(Math.round(v))}
        tip={OTHER_TIPS.brushDensity}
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
          <Text style={{ color: EDITOR.soft, fontSize: 13, lineHeight: 18, marginTop: 6 }}>Everyone in the photo, as found by Virgo or the computer.</Text>
        </View>
      );
    }
    case 'object':
      return (
        <View>
          {title}
          <Text style={{ color: EDITOR.soft, fontSize: 13, lineHeight: 18, marginTop: 6 }}>Found inside the box drawn round it. Kept with the photo.</Text>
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
          <EditSlider label="Refine" value={part.refine} min={0} max={100} step={1} start={50} format={(v) => String(Math.round(v))} tip={OTHER_TIPS.colourRefine} onDraft={(v) => onDraft({ ...part, refine: Math.round(v) })} onCommit={() => onCommit('Colour range refine')} />
        </View>
      );
    case 'brightness':
      return (
        <View>
          {title}
          <EditSlider label="Darkest" value={part.lo} min={0} max={100} step={1} start={0} ceiling={part.hi} format={(v) => String(Math.round(v))} onDraft={(v) => onDraft({ ...part, lo: Math.min(Math.round(v), part.hi) })} onCommit={() => onCommit('Brightness range')} />
          <EditSlider label="Lightest" value={part.hi} min={0} max={100} step={1} start={100} floor={part.lo} format={(v) => String(Math.round(v))} onDraft={(v) => onDraft({ ...part, hi: Math.max(Math.round(v), part.lo) })} onCommit={() => onCommit('Brightness range')} />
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
  { kind: 'people', label: 'People', detail: 'Everyone, or one person’s face, hair or clothes' },
  { kind: 'object', label: 'Object', detail: 'Draw a box round something; Virgo finds its shape' },
];

/** Where a copy from the computer's Library stands, for the masks it can't draw yet. */
function findingWords(finding: ShootFinding, what: string): string {
  const computer = finding.computer ?? 'The computer';
  if (!finding.on) return `Finding ${what} is off for this shoot. Turn on “Find subjects, skies and people for the phone” on ${computer}.`;
  if (finding.thisOne) return `${computer} has found ${what} for this photo. It comes down with the shoot’s copies.`;
  return `${computer} is still finding ${what}: ${finding.found.toLocaleString('en-US')} of ${finding.total.toLocaleString('en-US')} photos. This one comes when it’s done and this phone is online.`;
}

/** The matte a found part on the add sheet needs to be there first; an object is found from its box. */
const FOUND_NEEDS: Record<string, 'subject' | 'sky' | 'people' | null> = { subject: 'subject', sky: 'sky', background: 'subject', people: 'people', object: null };

/** Whether Virgo's server can find parts for this photo now (boards 238, 243). */
export type FinderState = 'ready' | 'offline' | 'off';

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
  finder = 'off',
  onClose,
  onClosed,
  onPick,
}: {
  visible: boolean;
  mode: PartMode;
  /** The mask being added to or taken from; null for a new mask. */
  target: Mask | null;
  /** Which of the finds this photo has already. */
  found: { subject: boolean; sky: boolean; people: boolean };
  /** For a copy from the computer's Library (boards 232–233): how its finding stands there. */
  finding?: ShootFinding | null;
  /** Whether Virgo can find the rest now. */
  finder?: FinderState;
  onClose: () => void;
  /** Once the sheet has fully gone: the time to open another sheet (iOS can't show two at once). */
  onClosed?: () => void;
  onPick: (kind: PartKind) => void;
}) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const title = target ? (mode === 'subtract' ? `Take away from ${target.name}` : `Add to ${target.name}`) : 'Add a mask';
  const has = (f: (typeof FOUND)[number]) => {
    const need = FOUND_NEEDS[f.kind];
    return need !== null && found[need];
  };
  const computerFound = FOUND.filter((f) => f.kind !== 'object');
  const usable = computerFound.filter(has);
  const sectionLabel = (text: string) => (
    <Text className="text-muted-foreground text-[12px] font-bold px-1 pt-3 pb-1" style={{ letterSpacing: 0.5 }}>
      {text}
    </Text>
  );
  const note = (Icon: LucideIcon, children: ReactNode) => (
    <View className="flex-row gap-2.5 p-3 rounded-[14px] bg-muted mt-1.5">
      <Icon size={18} color={palette.mutedForeground} />
      <Text className="flex-1 text-muted-foreground text-[13px] leading-[18px]">{children}</Text>
    </View>
  );
  return (
    <BottomSheet visible={visible} onClose={onClose} onClosed={onClosed}>
      <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 12 }}>
        <Text accessibilityRole="header" className="text-foreground text-[19px] font-bold px-1 pt-1 pb-1.5">
          {title}
        </Text>
        {KINDS.map((k) => (
          <KindRow key={k.kind} icon={PART_ICONS[k.kind]} label={k.label} detail={k.detail} onPress={() => onPick(k.kind)} />
        ))}
        {finding ? (
          <>
            {sectionLabel(`FOUND ON ${(finding.computer ?? 'the computer').toUpperCase()}`)}
            {computerFound.map((f) => {
              const ready = usable.includes(f);
              return <KindRow key={f.kind} icon={PART_ICONS[f.kind]} label={f.label} detail={f.detail} disabled={!ready} onPress={() => onPick(f.kind)} />;
            })}
            {usable.length < computerFound.length && note(MonitorIcon, `${findingWords(finding, 'these')} Brush, Linear, Radial and the ranges work now.`)}
          </>
        ) : finder !== 'off' ? (
          <>
            {sectionLabel('FOUND BY VIRGO')}
            {FOUND.map((f) => {
              const ready = finder === 'ready' || has(f);
              return <KindRow key={f.kind} icon={PART_ICONS[f.kind]} label={f.label} detail={f.detail} disabled={!ready} onPress={() => onPick(f.kind)} />;
            })}
            {finder === 'offline' &&
              note(
                CloudOffIcon,
                <>
                  <Text className="text-foreground font-bold">These need internet to be found.</Text> Ones found before keep working offline, and so do Brush,
                  Linear, Radial and the ranges.
                </>,
              )}
          </>
        ) : (
          <>
            {usable.map((f) => (
              <KindRow key={f.kind} icon={PART_ICONS[f.kind]} label={f.label} detail={`${f.detail}, as the computer found it`} onPress={() => onPick(f.kind)} />
            ))}
            {usable.length < computerFound.length && (
              <>
                <KindRow
                  icon={UserIcon}
                  label={usable.length ? 'More found parts' : 'Subject, Sky, Background, People'}
                  detail="Found on the computer for now"
                  disabled
                  onPress={() => {}}
                />
                {note(
                  MonitorIcon,
                  'A Subject, Sky, People or Object mask made on the computer opens here and its sliders work. Finding them on the phone needs Virgo’s mask finder, which isn’t on for now.',
                )}
              </>
            )}
          </>
        )}
      </ScrollView>
    </BottomSheet>
  );
}

/**
 * Before finding a part of a photo that is only on the phone (board 242):
 * a small copy goes to Virgo, so ask first.
 */
export function FindAskSheet({
  what,
  onClose,
  onFind,
}: {
  /** What would be found, as words: "the subject"; null hides the sheet. */
  what: string | null;
  onClose: () => void;
  onFind: (dontAskAgain: boolean) => void;
}) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const [dontAsk, setDontAsk] = useState(false);
  const shown = what ?? 'it';
  const point = (title: string, detail: string) => (
    <View key={title} className="flex-row gap-2.5">
      <CheckIcon size={18} color={palette.primary} strokeWidth={2.6} />
      <View className="flex-1">
        <Text className="text-foreground text-[14px] font-bold">{title}</Text>
        <Text className="text-muted-foreground text-[13px] leading-[18px]">{detail}</Text>
      </View>
    </View>
  );
  return (
    <BottomSheet visible={what !== null} onClose={onClose}>
      <View style={{ paddingHorizontal: 16, paddingBottom: 12 }}>
        <Text accessibilityRole="header" className="text-foreground text-[19px] font-bold px-1 pt-1 pb-1.5">
          {`Find ${shown} on Virgo?`}
        </Text>
        <Text className="text-muted-foreground text-[14px] leading-5 px-1 pb-3">
          {`This photo is only on your phone. To find ${shown}, Virgo looks at a small copy of it, 1024 pixels across.`}
        </Text>
        <View className="gap-2.5 px-1 pb-3.5">
          {point('Used only to find the mask', 'The copy is deleted when it’s done. Only the outline is kept, with your edit.')}
          {point('Not added to an album', 'Nobody sees it, and it doesn’t count toward your storage.')}
          {point('About 300 KB of data', 'Then the mask works with no signal.')}
        </View>
        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked: dontAsk }}
          onPress={() => setDontAsk((on) => !on)}
          className="flex-row items-center gap-3 py-2 px-1 active:opacity-60"
        >
          <View className={`w-5 h-5 rounded-md items-center justify-center ${dontAsk ? 'bg-primary' : 'border-2 border-input'}`}>
            {dontAsk && <CheckIcon size={14} color={palette.primaryForeground} strokeWidth={3} />}
          </View>
          <Text className="flex-1 text-foreground text-[15px] leading-5">Don’t ask again for this phone’s photos</Text>
        </Pressable>
        <View className="gap-1.5 mt-2">
          <Pressable
            onPress={() => onFind(dontAsk)}
            accessibilityRole="button"
            className="h-[50px] rounded-[14px] bg-action items-center justify-center active:opacity-85"
          >
            <Text className="text-action-foreground text-[15px] font-bold">Find it</Text>
          </Pressable>
          <Pressable onPress={onClose} accessibilityRole="button" className="h-[44px] rounded-[14px] items-center justify-center active:opacity-70">
            <Text className="text-muted-foreground text-[15px] font-semibold">Not now</Text>
          </Pressable>
        </View>
      </View>
    </BottomSheet>
  );
}
