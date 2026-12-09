'use client';

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { ChevronDown, ChevronRight, FlipHorizontal2, RotateCw, Wand2 } from 'lucide-react';
import type { Histogram } from '@/lib/photo-edit/engine';
import {
  COLOUR_SLIDERS,
  LIGHT_SLIDERS,
  formatSliderValue,
  type CropAspect,
  type Recipe,
  type SliderKey,
  type SliderSpec,
} from '@/lib/photo-edit/recipe';
import { cn } from '@/lib/utils';

export const FOCUS = 'outline-none focus-visible:ring-2 focus-visible:ring-[#E09A6A]/70';

export function QuietButton({
  children,
  onClick,
  label,
  pressed,
  disabled,
  fill,
  className,
  title,
}: {
  children: ReactNode;
  onClick?: () => void;
  label?: string;
  pressed?: boolean;
  disabled?: boolean;
  fill?: boolean;
  className?: string;
  title?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-pressed={pressed}
      disabled={disabled}
      title={title ?? label}
      className={cn(
        'inline-flex h-7 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-[7px] px-3 text-[13px] font-semibold disabled:pointer-events-none disabled:opacity-35',
        fill ? 'bg-[#A85D35] text-white hover:bg-[#B86A40]' : 'bg-[#2A2A2A] text-[#ECEAE7] hover:bg-[#333333]',
        pressed && 'bg-[#ECEAE7] text-[#161616] hover:bg-[#ECEAE7]',
        FOCUS,
        className,
      )}
    >
      {children}
    </button>
  );
}

export function Section({
  title,
  changed,
  open,
  onToggle,
  children,
}: {
  title: string;
  changed?: boolean;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <section className="border-t border-[#303030]">
      <h3>
        <button
          type="button"
          aria-expanded={open}
          onClick={onToggle}
          className={cn('flex h-9 w-full items-center gap-2 px-3.5 text-[13px] font-semibold text-[#ECEAE7]', FOCUS)}
        >
          {open ? <ChevronDown size={13} className="text-[#A19D97]" /> : <ChevronRight size={13} className="text-[#A19D97]" />}
          <span className="flex-1 text-left">{title}</span>
          {changed && <span title="Changed" className="size-1.5 rounded-full bg-[#E09A6A]" />}
        </button>
      </h3>
      {open && <div className="flex flex-col gap-1 px-3.5 pb-3.5">{children}</div>}
    </section>
  );
}

export function SubHeading({ children }: { children: ReactNode }) {
  return <div className="pb-0.5 pt-2 text-[11px] font-semibold uppercase tracking-[0.04em] text-[#A19D97]">{children}</div>;
}

/**
 * One slider. Dragging sends drafts; letting go (or a key press ending)
 * commits one history step. Double-click puts it back to zero.
 */
export function SliderRow({
  spec,
  value,
  onDraft,
  onCommit,
}: {
  spec: Pick<SliderSpec, 'key' | 'label' | 'min' | 'max' | 'step' | 'track'>;
  value: number;
  onDraft: (value: number) => void;
  onCommit: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const commitRef = useRef(onCommit);
  useLayoutEffect(() => {
    commitRef.current = onCommit;
  });
  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    // The native change event fires once, when a drag or key press ends.
    const done = () => commitRef.current();
    input.addEventListener('change', done);
    return () => input.removeEventListener('change', done);
  }, []);
  const id = `slider-${spec.key}`;
  const reset = () => {
    onDraft(0);
    // After the draft lands.
    window.setTimeout(() => commitRef.current(), 0);
  };
  const shown = formatSliderValue(spec, value);
  return (
    <div className="grid min-h-6 grid-cols-[88px_1fr_46px] items-center gap-2">
      <label htmlFor={id} onDoubleClick={reset} className={cn('truncate', value !== 0 ? 'text-[#ECEAE7]' : 'text-[#C9C5BF]')}>
        {spec.label}
      </label>
      <input
        ref={inputRef}
        id={id}
        type="range"
        min={spec.min}
        max={spec.max}
        step={spec.step}
        value={value}
        onChange={(event) => onDraft(Number(event.target.value))}
        onDoubleClick={reset}
        data-gradient={spec.track ? '' : undefined}
        style={spec.track ? ({ '--track': spec.track } as CSSProperties) : undefined}
      />
      <span className={cn('text-right tabular-nums', value === 0 ? 'text-[#A19D97]' : 'text-[#ECEAE7]')}>{shown}</span>
    </div>
  );
}

/** The histogram, drawn as three overlapping channels. */
export function HistogramView({
  histogram,
  details,
}: {
  histogram: Histogram | null;
  details: string;
}) {
  const paths = histogram ? histogramPaths(histogram) : null;
  const clippedDark = (histogram?.clippedShadows ?? 0) > 0.002;
  const clippedBright = (histogram?.clippedHighlights ?? 0) > 0.002;
  return (
    <div>
      <div className="relative h-[84px] overflow-hidden rounded-md bg-[#151515]" role="img" aria-label="Histogram">
        {paths && (
          <svg viewBox="0 0 256 100" preserveAspectRatio="none" className="absolute inset-0 size-full" aria-hidden>
            <path d={paths.b} fill="rgba(90,130,230,.55)" />
            <path d={paths.g} fill="rgba(90,200,110,.5)" />
            <path d={paths.r} fill="rgba(230,90,80,.5)" />
          </svg>
        )}
        <span
          title={clippedDark ? 'Some shadows are pure black' : 'No shadows are clipped'}
          className={cn('absolute left-1.5 top-1.5 size-3 rounded-[2px] shadow-[inset_0_0_0_1px_#A19D97]', clippedDark && 'bg-[#3B6FD8] shadow-none')}
        />
        <span
          title={clippedBright ? 'Some highlights are pure white' : 'No highlights are clipped'}
          className={cn('absolute right-1.5 top-1.5 size-3 rounded-[2px] shadow-[inset_0_0_0_1px_#A19D97]', clippedBright && 'bg-[#E0503A] shadow-none')}
        />
      </div>
      <div className="truncate pt-1.5 text-[11px] tabular-nums text-[#A19D97]">{details}</div>
    </div>
  );
}

function histogramPaths(histogram: Histogram): { r: string; g: string; b: string } {
  // Square root, so a large flat area (a sky) does not flatten everything else.
  let peak = 1;
  for (const bins of [histogram.r, histogram.g, histogram.b]) {
    for (let i = 1; i < 255; i++) peak = Math.max(peak, Math.sqrt(bins[i]));
  }
  const path = (bins: Uint32Array) => {
    let d = 'M0 100';
    for (let i = 0; i < 256; i++) {
      const height = Math.min(100, (Math.sqrt(bins[i]) / peak) * 96);
      d += `L${i} ${(100 - height).toFixed(1)}`;
    }
    return `${d}L256 100Z`;
  };
  return { r: path(histogram.r), g: path(histogram.g), b: path(histogram.b) };
}

const LIGHT_KEYS = LIGHT_SLIDERS.map((spec) => spec.key);
const COLOUR_KEYS = COLOUR_SLIDERS.map((spec) => spec.key);

export function EditPanel({
  recipe,
  histogram,
  details,
  onDraft,
  onCommit,
  onAuto,
  onMono,
  onResetAll,
  onResetSection,
}: {
  recipe: Recipe;
  histogram: Histogram | null;
  details: string;
  onDraft: (key: SliderKey, value: number) => void;
  onCommit: () => void;
  onAuto: () => void;
  onMono: () => void;
  onResetAll: () => void;
  onResetSection: (keys: readonly SliderKey[], label: string) => void;
}) {
  const [open, setOpen] = useState({ light: true, colour: true });
  const lightChanged = LIGHT_KEYS.some((key) => recipe[key] !== 0);
  const colourChanged = COLOUR_KEYS.some((key) => recipe[key] !== 0) || recipe.mono;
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
        <QuietButton onClick={onResetAll} title="Put every slider back">
          Reset
        </QuietButton>
      </div>
      <Section title="Light" changed={lightChanged} open={open.light} onToggle={() => setOpen((o) => ({ ...o, light: !o.light }))}>
        {row(LIGHT_SLIDERS[0])}
        {row(LIGHT_SLIDERS[1])}
        <SubHeading>Tones</SubHeading>
        {LIGHT_SLIDERS.slice(2).map(row)}
        <div className="flex justify-end pt-1.5">
          <button type="button" onClick={() => onResetSection(LIGHT_KEYS, 'Reset Light')} className={cn('text-xs text-[#A19D97] hover:text-[#ECEAE7]', FOCUS)}>
            Reset Light
          </button>
        </div>
      </Section>
      <Section title="Colour" changed={colourChanged} open={open.colour} onToggle={() => setOpen((o) => ({ ...o, colour: !o.colour }))}>
        <SubHeading>White balance</SubHeading>
        {row(COLOUR_SLIDERS[0])}
        {row(COLOUR_SLIDERS[1])}
        <SubHeading>Presence</SubHeading>
        {row(COLOUR_SLIDERS[2])}
        {row(COLOUR_SLIDERS[3])}
        <div className="flex justify-end pt-1.5">
          <button type="button" onClick={() => onResetSection(COLOUR_KEYS, 'Reset Colour')} className={cn('text-xs text-[#A19D97] hover:text-[#ECEAE7]', FOCUS)}>
            Reset Colour
          </button>
        </div>
      </Section>
      <p className="mt-auto border-t border-[#303030] px-3.5 py-3 text-xs leading-[17px] text-[#A19D97]">
        Curves, colour grading, masks and presets come in the next updates.
      </p>
    </>
  );
}

export const ASPECTS: { value: CropAspect; label: string }[] = [
  { value: 'original', label: 'Original' },
  { value: '1:1', label: '1 : 1' },
  { value: '4:5', label: '4 : 5' },
  { value: '3:2', label: '3 : 2' },
  { value: '16:9', label: '16 : 9' },
  { value: 'free', label: 'Free' },
];

export function CropPanel({
  recipe,
  angle,
  onAspect,
  onTurn,
  onFlip,
  onSwap,
  onAngleDraft,
  onAngleCommit,
  onReset,
}: {
  recipe: Recipe;
  angle: number;
  onAspect: (aspect: CropAspect) => void;
  onTurn: () => void;
  onFlip: () => void;
  onSwap: () => void;
  onAngleDraft: (angle: number) => void;
  onAngleCommit: () => void;
  onReset: () => void;
}) {
  return (
    <>
      <Section title="Crop" open onToggle={() => {}}>
        <div role="radiogroup" aria-label="Shape" className="flex flex-wrap gap-1 pb-1.5">
          {ASPECTS.map((aspect) => (
            <button
              key={aspect.value}
              type="button"
              role="radio"
              aria-checked={recipe.aspect === aspect.value}
              onClick={() => onAspect(aspect.value)}
              className={cn(
                'h-6 whitespace-nowrap rounded-md px-2.5 text-xs font-semibold',
                recipe.aspect === aspect.value ? 'bg-[#ECEAE7] text-[#161616]' : 'bg-[#2A2A2A] text-[#C9C5BF] hover:bg-[#333333]',
                FOCUS,
              )}
            >
              {aspect.label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-1.5">
          <QuietButton onClick={onTurn} title="Turn a quarter clockwise">
            <RotateCw size={14} aria-hidden />
            Turn
          </QuietButton>
          <QuietButton onClick={onFlip} title="Flip left to right">
            <FlipHorizontal2 size={14} aria-hidden />
            Flip
          </QuietButton>
          <QuietButton onClick={onSwap} disabled={recipe.aspect === 'free' || recipe.aspect === '1:1'} title="Portrait or landscape (X)">
            Swap sides
          </QuietButton>
        </div>
        <SubHeading>Straighten</SubHeading>
        <SliderRow
          spec={{ key: 'contrast', label: 'Angle', min: -45, max: 45, step: 0.1 }}
          value={angle}
          onDraft={onAngleDraft}
          onCommit={onAngleCommit}
        />
        <div className="flex justify-end pt-2">
          <QuietButton onClick={onReset}>Reset crop</QuietButton>
        </div>
      </Section>
      <p className="mt-auto border-t border-[#303030] px-3.5 py-3 text-xs leading-[17px] text-[#A19D97]">
        Drag the corners or edges to crop, or drag inside to move it. The crop stays inside the picture as you straighten.
      </p>
    </>
  );
}
