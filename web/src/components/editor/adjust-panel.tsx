'use client';

import { useState } from 'react';
import { Pipette, Wand2 } from 'lucide-react';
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
  type MixerUi,
} from './develop-panels';
import { FOCUS, HistogramView, QuietButton, Section, SliderRow, SubHeading } from './edit-panels';

const LIGHT_KEYS = LIGHT_SLIDERS.map((spec) => spec.key);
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
  picking,
  mixer,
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
}: {
  recipe: Recipe;
  histogram: Histogram | null;
  details: string;
  picking: Picking;
  mixer: MixerUi;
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
      <Section title="Light" changed={lightChanged} open={open.light} onToggle={() => toggle('light')}>
        {row(LIGHT_SLIDERS[0])}
        {row(LIGHT_SLIDERS[1])}
        <SubHeading>Tones</SubHeading>
        {LIGHT_SLIDERS.slice(2).map(row)}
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
          {key === 'optics' && <OpticsControls {...controls} />}
          {key === 'geometry' && <GeometryControls {...controls} />}
          {key === 'calibration' && <CalibrationControls {...controls} />}
          <ResetLink label={`Reset ${title}`} onClick={() => onResetGroup(group, `Reset ${title}`)} />
        </Section>
      ))}
      <p className="mt-auto border-t border-[#303030] px-3.5 py-3 text-xs leading-[17px] text-[#A19D97]">Masks come in the next update.</p>
    </>
  );
}
