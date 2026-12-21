'use client';

import { useState } from 'react';
import { Copy, Pipette, Wand2 } from 'lucide-react';
import type { Histogram } from '@/lib/photo-edit/engine';
import { crsGroup, type GroupKey } from '@/lib/photo-edit/presets';
import { COLOUR_SLIDERS, LIGHT_SLIDERS, type Recipe, type SliderKey, type SliderSpec } from '@/lib/photo-edit/recipe';
import { cn } from '@/lib/utils';
import {
  CalibrationControls,
  CurveControls,
  DetailControls,
  EffectsControls,
  GeometryControls,
  GradingControls,
  MixerControls,
  OpticsControls,
  ResetLink,
  type CrsControls,
  type CrsPatch,
  type LensUi,
  type MixerUi,
} from './develop-panels';
import { FOCUS, HistogramView, QuietButton, Section, SliderRow, SubHeading } from './edit-panels';
import { ProfileControls, type ProfileUi } from './profile-panel';

const LIGHT_KEYS = LIGHT_SLIDERS.map((spec) => spec.key);
/** Board B1: what Brightness does that Exposure doesn't. */
const BRIGHTNESS_HINT = 'The middle tones lighter or darker. Pure white and black stay where they are, so a bright sky keeps its detail.';
const COLOUR_KEYS = COLOUR_SLIDERS.map((spec) => spec.key);

export type Picking = 'whiteBalance' | 'mixer' | null;

type SectionKey = 'light' | 'colour' | 'curve' | 'grading' | 'effects' | 'detail' | 'optics' | 'geometry' | 'calibration';

/** The later sections, in Lightroom's order, each with the group its settings belong to. */
const LATER: { key: Exclude<SectionKey, 'light' | 'colour'>; title: string; group: GroupKey }[] = [
  { key: 'curve', title: 'Curve', group: 'curve' },
  { key: 'grading', title: 'Colour grading', group: 'grading' },
  { key: 'effects', title: 'Effects', group: 'effects' },
  { key: 'detail', title: 'Detail', group: 'detail' },
  { key: 'optics', title: 'Optics', group: 'optics' },
  { key: 'geometry', title: 'Geometry', group: 'geometry' },
  { key: 'calibration', title: 'Calibration', group: 'calibration' },
];

/** The Edit tool's right-hand column: histogram, then every panel. */
export function AdjustPanel({
  recipe,
  histogram,
  details,
  lens,
  picking,
  mixer,
  profile,
  onDraft,
  onCommit,
  onCrsDraft,
  onAuto,
  onMono,
  onResetAll,
  onResetSection,
  onResetGroup,
  onPicking,
  onMixer,
  sync,
}: {
  recipe: Recipe;
  histogram: Histogram | null;
  details: string;
  /** The photo's lens, for Optics' lens corrections. */
  lens?: LensUi;
  picking: Picking;
  mixer: MixerUi;
  /** The Profile row; left out where there is no photo to draw thumbnails from. */
  profile?: ProfileUi;
  onDraft: (key: SliderKey, value: number) => void;
  onCommit: () => void;
  onCrsDraft: (patch: CrsPatch) => void;
  onAuto: () => void;
  onMono: () => void;
  onResetAll: () => void;
  onResetSection: (keys: readonly SliderKey[], label: string) => void;
  onResetGroup: (group: GroupKey, label: string) => void;
  onPicking: (picking: Picking) => void;
  onMixer: (ui: MixerUi) => void;
  /** Photos chosen in the Library besides this one: Sync settings and Auto sync (L2b). */
  sync?: { count: number; auto: boolean; onSync: () => void; onAuto: () => void };
}) {
  const [open, setOpen] = useState<Record<SectionKey, boolean>>({
    light: true,
    colour: true,
    curve: false,
    grading: false,
    effects: false,
    detail: false,
    optics: false,
    geometry: false,
    calibration: false,
  });
  const toggle = (key: SectionKey) => setOpen((o) => ({ ...o, [key]: !o[key] }));
  const changed = new Set(Object.keys(recipe.crs).map(crsGroup));
  const lightChanged = LIGHT_KEYS.some((key) => recipe[key] !== 0);
  const colourChanged = COLOUR_KEYS.some((key) => recipe[key] !== 0) || recipe.mono || changed.has('mixer');
  const controls: CrsControls = { crs: recipe.crs, onDraft: onCrsDraft, onCommit };
  const row = (spec: SliderSpec) => (
    <SliderRow key={spec.key} spec={spec} value={recipe[spec.key]} onDraft={(value) => onDraft(spec.key, value)} onCommit={onCommit} />
  );

  return (
    <>
      <div className="px-3.5 py-3">
        <HistogramView histogram={histogram} details={details} />
      </div>
      <div className="flex gap-1.5 px-3.5 pb-3">
        <QuietButton onClick={onAuto} title="A starting point for Light, from this photo">
          <Wand2 size={14} aria-hidden />
          Auto
        </QuietButton>
        <QuietButton onClick={onMono} pressed={recipe.mono} title="Black and white">
          B&amp;W
        </QuietButton>
        <span className="flex-1" />
        <QuietButton onClick={onResetAll} title="Put every panel back; the crop stays">
          Reset
        </QuietButton>
      </div>
      {profile && <ProfileControls crs={recipe.crs} ui={profile} onDraft={onCrsDraft} onCommit={onCommit} />}
      {sync && (
        <div className="mx-3.5 mb-3 rounded-lg bg-white/[0.04] px-3 py-2.5">
          <p className="text-xs text-[#C9C5BF]">
            {sync.count.toLocaleString()} other photo{sync.count === 1 ? '' : 's'} chosen in the Library
          </p>
          <div className="flex gap-1.5 pt-2">
            <QuietButton onClick={sync.onSync} title="Choose what to copy onto them (Ctrl Shift S)">
              <Copy size={14} aria-hidden />
              Sync settings…
            </QuietButton>
            <QuietButton onClick={sync.onAuto} pressed={sync.auto} title="Each change here goes to them too, as you make it">
              Auto sync
            </QuietButton>
          </div>
          {sync.auto && <p className="pt-2 text-[11px] leading-4 text-[#A19D97]">Each change here goes to them as you make it. The crop, masks and Remove stay on this photo.</p>}
        </div>
      )}
      <Section title="Light" changed={lightChanged} open={open.light} onToggle={() => toggle('light')}>
        {LIGHT_SLIDERS.slice(0, 3).map((spec) =>
          spec.key === 'brightness' ? (
            <div key={spec.key} title={BRIGHTNESS_HINT}>
              {row(spec)}
            </div>
          ) : (
            row(spec)
          ),
        )}
        <SubHeading>Tones</SubHeading>
        {LIGHT_SLIDERS.slice(3).map(row)}
        <ResetLink label="Reset Light" onClick={() => onResetSection(LIGHT_KEYS, 'Reset Light')} />
      </Section>
      <Section title="Colour" changed={colourChanged} open={open.colour} onToggle={() => toggle('colour')}>
        <div className="flex items-center gap-2 pt-2">
          <span className="flex-1 text-[11px] font-semibold uppercase tracking-[0.04em] text-[#A19D97]">White balance</span>
          <QuietButton
            onClick={() => onPicking(picking === 'whiteBalance' ? null : 'whiteBalance')}
            pressed={picking === 'whiteBalance'}
            className="h-6 px-2"
            title="Click something grey or white in the photo (W)"
          >
            <Pipette size={13} aria-hidden />
          </QuietButton>
        </div>
        {row(COLOUR_SLIDERS[0])}
        {row(COLOUR_SLIDERS[1])}
        <SubHeading>Presence</SubHeading>
        {row(COLOUR_SLIDERS[2])}
        {row(COLOUR_SLIDERS[3])}
        <MixerControls
          {...controls}
          mono={recipe.mono}
          ui={mixer}
          onUi={onMixer}
          picking={picking === 'mixer'}
          onPick={() => onPicking(picking === 'mixer' ? null : 'mixer')}
        />
        <div className="flex justify-end gap-3 pt-1.5">
          <button type="button" onClick={() => onResetGroup('mixer', 'Reset mixer')} className={cn('text-xs text-[#A19D97] hover:text-[#ECEAE7]', FOCUS)}>
            Reset mixer
          </button>
          <button type="button" onClick={() => onResetSection(COLOUR_KEYS, 'Reset Colour')} className={cn('text-xs text-[#A19D97] hover:text-[#ECEAE7]', FOCUS)}>
            Reset Colour
          </button>
        </div>
      </Section>
      {LATER.map(({ key, title, group }) => (
        <Section key={key} title={title} changed={changed.has(group)} open={open[key]} onToggle={() => toggle(key)}>
          {key === 'curve' && <CurveControls {...controls} histogram={histogram} />}
          {key === 'grading' && <GradingControls {...controls} />}
          {key === 'effects' && <EffectsControls {...controls} />}
          {key === 'detail' && <DetailControls {...controls} />}
          {key === 'optics' && <OpticsControls {...controls} lens={lens} />}
          {key === 'geometry' && <GeometryControls {...controls} />}
          {key === 'calibration' && <CalibrationControls {...controls} />}
          <ResetLink label={`Reset ${title}`} onClick={() => onResetGroup(group, `Reset ${title}`)} />
        </Section>
      ))}
    </>
  );
}
