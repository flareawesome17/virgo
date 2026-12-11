'use client';

/**
 * The panels past Light and Colour: the colour mixer, curve, colour grading,
 * effects, detail, optics, geometry and calibration (boards 176 and 177).
 *
 * Every control here edits the recipe's `crs` settings by Camera Raw name,
 * through two callbacks: `onDraft` while a hand is moving (a patch of names
 * to values; undefined puts one back where it starts) and `onCommit` when it
 * lets go, which makes one history step.
 */

import { useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { Pipette } from 'lucide-react';
import {
  IDENTITY_CURVE,
  MIXER_COLOURS,
  MIXER_HUES,
  MIXER_SWATCH,
  crsCurve,
  crsNumber,
  crsSpec,
  formatCrs,
  type CurveKey,
  type GradeZone,
  type MixerColour,
} from '@/lib/photo-edit/crs';
import { curvePath, parametricCurve, parametricFrom, pointCurve } from '@/lib/photo-edit/curve';
import { wheelPoint, wheelValue } from '@/lib/photo-edit/develop';
import type { Histogram } from '@/lib/photo-edit/engine';
import { cameraName, isZoom, lensName, type LensLookup, type LensProfile, type NoProfile } from '@/lib/photo-edit/lens';
import type { CrsSettings, CrsValue } from '@/lib/photo-edit/recipe';
import { cn } from '@/lib/utils';
import { FOCUS, QuietButton, SliderRow, SubHeading } from './edit-panels';

export type CrsPatch = Record<string, CrsValue | undefined>;

export interface CrsControls {
  crs: CrsSettings;
  onDraft: (patch: CrsPatch) => void;
  onCommit: () => void;
}

/** A slider for one Camera Raw setting, with its range and start from the table. */
export function CrsSlider({ name, label, crs, onDraft, onCommit }: CrsControls & { name: string; label?: string }) {
  const spec = crsSpec(name);
  if (!spec) return null;
  return (
    <SliderRow
      spec={{ key: name, label: label ?? spec.label, min: spec.min, max: spec.max, step: spec.step, track: spec.track }}
      value={crsNumber(crs, name)}
      start={spec.start}
      format={(value) => formatCrs(spec, value)}
      onDraft={(value) => onDraft({ [name]: value })}
      onCommit={onCommit}
    />
  );
}

export function Chips<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-1 pb-1.5">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          onClick={() => onChange(option.value)}
          className={cn(
            'h-6 whitespace-nowrap rounded-md px-2.5 text-xs font-semibold',
            value === option.value ? 'bg-[#ECEAE7] text-[#161616]' : 'bg-[#2A2A2A] text-[#C9C5BF] hover:bg-[#333333]',
            FOCUS,
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function ResetLink({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <div className="flex justify-end pt-1.5">
      <button type="button" onClick={onClick} className={cn('text-xs text-[#A19D97] hover:text-[#ECEAE7]', FOCUS)}>
        {label}
      </button>
    </div>
  );
}

export function Hint({ children }: { children: ReactNode }) {
  return <p className="pt-1 text-xs leading-[17px] text-[#A19D97]">{children}</p>;
}

// ---------------------------------------------------------------- colour mixer

export type MixerMode = 'hue' | 'sat' | 'lum' | 'one';

export interface MixerUi {
  mode: MixerMode;
  colour: MixerColour;
}

const MIXER_MODES: { value: MixerMode; label: string }[] = [
  { value: 'hue', label: 'Hue' },
  { value: 'sat', label: 'Sat' },
  { value: 'lum', label: 'Lum' },
  { value: 'one', label: 'One colour' },
];

export const MIXER_PREFIX = { hue: 'HueAdjustment', sat: 'SaturationAdjustment', lum: 'LuminanceAdjustment' } as const;

const hsl = (hue: number, s = 70, l = 55) => `hsl(${(hue + 360) % 360} ${s}% ${l}%)`;

function mixerTrack(prefix: string, colour: MixerColour): string {
  const hue = MIXER_HUES[colour];
  if (prefix === 'HueAdjustment') return `linear-gradient(90deg, ${hsl(hue - 30)}, ${hsl(hue)}, ${hsl(hue + 30)})`;
  if (prefix === 'SaturationAdjustment') return `linear-gradient(90deg, ${hsl(hue, 8)}, ${hsl(hue, 85)})`;
  return `linear-gradient(90deg, ${hsl(hue, 60, 18)}, ${hsl(hue, 70, 78)})`;
}

const SKIN_NOTE: Partial<Record<MixerColour, string>> = {
  Orange: 'Orange is most skin. Lifting it brightens faces without touching the sky.',
  Blue: 'Blue is most sky and water.',
  Green: 'Green is grass and leaves; lowering its saturation calms a busy background.',
};

export function MixerControls({
  crs,
  mono,
  ui,
  onUi,
  picking,
  onPick,
  onDraft,
  onCommit,
}: CrsControls & {
  mono: boolean;
  ui: MixerUi;
  onUi: (ui: MixerUi) => void;
  /** Dragging on the photo to move a colour's slider; left out where that cannot be offered (a mask's mixer). */
  picking?: boolean;
  onPick?: () => void;
}) {
  const slider = (prefix: string, colour: MixerColour, label: string) => {
    const name = `${prefix}${colour}`;
    const spec = crsSpec(name)!;
    return (
      <SliderRow
        key={name}
        spec={{ key: name, label, min: spec.min, max: spec.max, step: spec.step, track: mixerTrack(prefix, colour) }}
        value={crsNumber(crs, name)}
        format={(value) => formatCrs(spec, value)}
        onDraft={(value) => onDraft({ [name]: value })}
        onCommit={onCommit}
      />
    );
  };
  return (
    <>
      <div className="flex items-center gap-2 pt-2">
        <span className="flex-1 text-[11px] font-semibold uppercase tracking-[0.04em] text-[#A19D97]">{mono ? 'Black & white mix' : 'Colour mixer'}</span>
        {onPick && (
          <QuietButton onClick={onPick} pressed={picking} className="h-6 px-2" title="Drag up or down on a colour in the photo (T)">
            <Pipette size={13} aria-hidden />
          </QuietButton>
        )}
      </div>
      {mono ? (
        MIXER_COLOURS.map((colour) => slider('GrayMixer', colour, colour))
      ) : (
        <>
          <Chips label="Mixer" options={MIXER_MODES} value={ui.mode} onChange={(mode) => onUi({ ...ui, mode })} />
          {ui.mode === 'one' ? (
            <>
              <div role="radiogroup" aria-label="Colour" className="flex justify-between px-0.5 pb-1.5 pt-0.5">
                {MIXER_COLOURS.map((colour) => (
                  <button
                    key={colour}
                    type="button"
                    role="radio"
                    aria-checked={ui.colour === colour}
                    aria-label={colour}
                    title={colour}
                    onClick={() => onUi({ ...ui, colour })}
                    className={cn('size-[22px] rounded-full', FOCUS)}
                    style={{
                      background: MIXER_SWATCH[colour],
                      boxShadow: ui.colour === colour ? '0 0 0 2px #212121, 0 0 0 4px #ECEAE7' : 'none',
                    }}
                  />
                ))}
              </div>
              {slider(MIXER_PREFIX.hue, ui.colour, 'Hue')}
              {slider(MIXER_PREFIX.sat, ui.colour, 'Saturation')}
              {slider(MIXER_PREFIX.lum, ui.colour, 'Luminance')}
              {SKIN_NOTE[ui.colour] && <Hint>{SKIN_NOTE[ui.colour]}</Hint>}
            </>
          ) : (
            MIXER_COLOURS.map((colour) => slider(MIXER_PREFIX[ui.mode as Exclude<MixerMode, 'one'>], colour, colour))
          )}
        </>
      )}
    </>
  );
}

// ---------------------------------------------------------------- curve

export type CurveMode = 'point' | 'sliders' | 'red' | 'green' | 'blue';

const CURVE_MODES: { value: CurveMode; label: string }[] = [
  { value: 'point', label: 'Point' },
  { value: 'sliders', label: 'Sliders' },
  { value: 'red', label: 'Red' },
  { value: 'green', label: 'Green' },
  { value: 'blue', label: 'Blue' },
];

const CURVE_OF: Record<Exclude<CurveMode, 'sliders'>, CurveKey> = {
  point: 'ToneCurvePV2012',
  red: 'ToneCurvePV2012Red',
  green: 'ToneCurvePV2012Green',
  blue: 'ToneCurvePV2012Blue',
};

const CURVE_COLOUR: Record<Exclude<CurveMode, 'sliders'>, string> = {
  point: '#ECEAE7',
  red: '#E8735F',
  green: '#6FBF73',
  blue: '#6F8FE8',
};

/** The histogram's brightness, as a faint shape behind the curve. */
function histogramShape(histogram: Histogram | null): string | null {
  if (!histogram) return null;
  let peak = 1;
  for (let i = 1; i < 255; i++) peak = Math.max(peak, Math.sqrt(histogram.luma[i]));
  let d = 'M0 100';
  for (let i = 0; i < 256; i++) d += `L${((i / 255) * 100).toFixed(2)} ${(100 - Math.min(100, (Math.sqrt(histogram.luma[i]) / peak) * 90)).toFixed(2)}`;
  return `${d}L100 100Z`;
}

/** Points as [x, y] pairs from a flat list. */
function pairs(flat: readonly number[]): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < flat.length; i += 2) out.push([flat[i], flat[i + 1]]);
  return out;
}

const NEAREST_LEVELS = 6;

function CurveEditor({
  points,
  colour,
  histogram,
  label,
  onDraft,
  onCommit,
}: {
  points: number[];
  colour: string;
  histogram: Histogram | null;
  label: string;
  onDraft: (points: number[]) => void;
  onCommit: () => void;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ index: number; points: [number, number][] } | null>(null);
  const list = pairs(points);
  const path = useMemo(() => curvePath(pointCurve(points), 96), [points]);
  const shape = useMemo(() => histogramShape(histogram), [histogram]);

  const levelAt = (event: ReactPointerEvent): [number, number] => {
    const box = boxRef.current!.getBoundingClientRect();
    const x = ((event.clientX - box.left) / box.width) * 255;
    const y = (1 - (event.clientY - box.top) / box.height) * 255;
    return [Math.round(Math.min(255, Math.max(0, x))), Math.round(Math.min(255, Math.max(0, y)))];
  };

  const place = (moved: [number, number][], index: number, x: number, y: number) => {
    const lo = index === 0 ? 0 : moved[index - 1][0] + 1;
    const hi = index === moved.length - 1 ? 255 : moved[index + 1][0] - 1;
    const next = moved.map((p) => [...p] as [number, number]);
    next[index] = [Math.min(hi, Math.max(lo, x)), y];
    return next;
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const [x, y] = levelAt(event);
    let current = list.map((p) => [...p] as [number, number]);
    let index = current.findIndex(([px, py]) => Math.abs(px - x) <= NEAREST_LEVELS && Math.abs(py - y) <= 14);
    if (index < 0) {
      // Click near the line: a new point there, on the line, then dragged.
      const onLine = Math.round(pointCurve(points)(x / 255) * 255);
      if (current.some(([px]) => Math.abs(px - x) < 3) || current.length >= 16) return;
      current = [...current, [x, onLine] as [number, number]].sort((a, b) => a[0] - b[0]);
      index = current.findIndex(([px]) => px === x);
      onDraft(current.flat());
    }
    dragRef.current = { index, points: current };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const [x, y] = levelAt(event);
    drag.points = place(drag.points, drag.index, x, y);
    onDraft(drag.points.flat());
  };

  const onPointerUp = () => {
    if (!dragRef.current) return;
    dragRef.current = null;
    onCommit();
  };

  const remove = (index: number) => {
    if (index === 0 || index === list.length - 1) return;
    onDraft(list.filter((_, i) => i !== index).flat());
    onCommit();
  };

  const onKey = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const step = event.shiftKey ? 10 : 1;
    const [x, y] = list[index];
    const moves: Record<string, [number, number]> = {
      ArrowUp: [x, Math.min(255, y + step)],
      ArrowDown: [x, Math.max(0, y - step)],
      ArrowLeft: [x - step, y],
      ArrowRight: [x + step, y],
    };
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      remove(index);
      return;
    }
    const to = moves[event.key];
    if (!to) return;
    event.preventDefault();
    onDraft(place(list, index, to[0], to[1]).flat());
  };

  return (
    <div>
      <div
        ref={boxRef}
        role="group"
        aria-label={label}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        className="relative aspect-square cursor-crosshair touch-none select-none overflow-hidden rounded-md bg-[#151515]"
      >
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full" aria-hidden>
          {shape && <path d={shape} fill="rgba(255,255,255,.07)" />}
          <g stroke="rgba(255,255,255,.08)" strokeWidth=".4">
            <path d="M25 0V100M50 0V100M75 0V100M0 25H100M0 50H100M0 75H100" />
          </g>
          <path d="M0 100L100 0" stroke="rgba(255,255,255,.18)" strokeWidth=".5" strokeDasharray="1.5 1.5" />
          <path d={path} fill="none" stroke={colour} strokeWidth="1" vectorEffect="non-scaling-stroke" />
        </svg>
        {list.map(([x, y], index) => (
          <button
            key={index}
            type="button"
            aria-label={`Point ${index + 1}: in ${x}, out ${y}`}
            title={index === 0 || index === list.length - 1 ? undefined : 'Double-click to remove'}
            onDoubleClick={() => remove(index)}
            onKeyDown={(event) => onKey(event, index)}
            onKeyUp={(event) => {
              if (event.key.startsWith('Arrow')) onCommit();
            }}
            className={cn('absolute -ml-1 -mt-1 size-2 rounded-full border-[1.5px] bg-[#212121]', FOCUS)}
            style={{ left: `${(x / 255) * 100}%`, top: `${100 - (y / 255) * 100}%`, borderColor: colour }}
          />
        ))}
      </div>
      <Hint>Click the line to add a point; double-click a point to remove it. Lifting the bottom point fades the blacks.</Hint>
    </div>
  );
}

export function CurveControls({
  crs,
  histogram,
  onDraft,
  onCommit,
}: CrsControls & { histogram: Histogram | null }) {
  const [mode, setMode] = useState<CurveMode>('point');
  const parametricPath = curvePath(parametricCurve(parametricFrom(crs)), 96);
  const slider = (name: string) => <CrsSlider key={name} name={name} crs={crs} onDraft={onDraft} onCommit={onCommit} />;
  return (
    <>
      <Chips label="Curve" options={CURVE_MODES} value={mode} onChange={setMode} />
      {mode === 'sliders' ? (
        <>
          <div className="relative aspect-[2/1] overflow-hidden rounded-md bg-[#151515]" aria-hidden>
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full">
              <path d="M0 100L100 0" stroke="rgba(255,255,255,.18)" strokeWidth=".5" strokeDasharray="1.5 1.5" />
              <path d={parametricPath} fill="none" stroke="#ECEAE7" strokeWidth="1" vectorEffect="non-scaling-stroke" />
            </svg>
          </div>
          {['ParametricHighlights', 'ParametricLights', 'ParametricDarks', 'ParametricShadows'].map(slider)}
          <SubHeading>Where the regions meet</SubHeading>
          {['ParametricShadowSplit', 'ParametricMidtoneSplit', 'ParametricHighlightSplit'].map(slider)}
        </>
      ) : (
        <CurveEditor
          key={mode}
          points={crsCurve(crs, CURVE_OF[mode])}
          colour={CURVE_COLOUR[mode]}
          histogram={histogram}
          label={`${mode === 'point' ? 'Tone' : CURVE_MODES.find((m) => m.value === mode)!.label} curve`}
          onDraft={(points) => {
            const flat = points.length === 4 && points.every((n, i) => n === IDENTITY_CURVE[i]);
            onDraft({ [CURVE_OF[mode]]: flat ? undefined : points });
          }}
          onCommit={onCommit}
        />
      )}
    </>
  );
}

// ---------------------------------------------------------------- colour grading

type GradeView = 'all' | GradeZone;

const GRADE_VIEWS: { value: GradeView; label: string }[] = [
  { value: 'all', label: 'All three' },
  { value: 'Shadow', label: 'Shadows' },
  { value: 'Midtone', label: 'Midtones' },
  { value: 'Highlight', label: 'Highlights' },
  { value: 'Global', label: 'Overall' },
];

const zoneName = (zone: GradeZone) => (zone === 'Global' ? 'Overall' : `${zone}s`);

function ColourWheel({ zone, size, crs, onDraft, onCommit }: CrsControls & { zone: GradeZone; size: number }) {
  const hueName = `ColorGrade${zone}Hue`;
  const satName = `ColorGrade${zone}Sat`;
  const hue = crsNumber(crs, hueName);
  const saturation = crsNumber(crs, satName);
  const [px, py] = wheelPoint(hue, saturation);
  const dragRef = useRef<{ x: number; y: number; fromX: number; fromY: number } | null>(null);
  const radius = size / 2;

  const set = (x: number, y: number) => {
    const value = wheelValue(x, y);
    onDraft({ [hueName]: value.hue, [satName]: value.saturation });
  };
  const toWheel = (event: ReactPointerEvent<HTMLDivElement>): [number, number] => {
    const box = event.currentTarget.getBoundingClientRect();
    return [(event.clientX - box.left - radius) / radius, -(event.clientY - box.top - radius) / radius];
  };

  return (
    <div className="flex flex-col items-center gap-1">
      <div
        role="slider"
        tabIndex={0}
        aria-label={`${zoneName(zone)} wheel`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={saturation}
        aria-valuetext={saturation ? `Hue ${hue}°, saturation ${saturation}` : 'No colour'}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          const [x, y] = toWheel(event);
          dragRef.current = { x, y, fromX: px, fromY: py };
          // Alt drags from where the point is, slowly; a plain click puts it under the pointer.
          if (!event.altKey) set(x, y);
        }}
        onPointerMove={(event) => {
          const drag = dragRef.current;
          if (!drag || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
          const [x, y] = toWheel(event);
          if (event.altKey) set(drag.fromX + (x - drag.x) * 0.25, drag.fromY + (y - drag.y) * 0.25);
          else set(x, y);
        }}
        onPointerUp={() => {
          if (!dragRef.current) return;
          dragRef.current = null;
          onCommit();
        }}
        onDoubleClick={() => {
          onDraft({ [hueName]: undefined, [satName]: undefined });
          onCommit();
        }}
        onKeyDown={(event) => {
          const step = event.shiftKey ? 10 : 2;
          let next: { [k: string]: number } | null = null;
          if (event.key === 'ArrowLeft') next = { [hueName]: (hue - step + 360) % 360, [satName]: saturation };
          if (event.key === 'ArrowRight') next = { [hueName]: (hue + step) % 360, [satName]: saturation };
          if (event.key === 'ArrowUp') next = { [hueName]: hue, [satName]: Math.min(100, saturation + step / 2) };
          if (event.key === 'ArrowDown') next = { [hueName]: hue, [satName]: Math.max(0, saturation - step / 2) };
          if (!next) return;
          event.preventDefault();
          onDraft(next);
        }}
        onKeyUp={(event) => {
          if (event.key.startsWith('Arrow')) onCommit();
        }}
        className={cn('relative cursor-crosshair touch-none rounded-full', FOCUS)}
        style={{
          width: size,
          height: size,
          // Hue runs anticlockwise from red at the right, as the wheel's numbers do.
          background:
            'radial-gradient(closest-side, #8C8C8C, rgba(140,140,140,0) 100%), conic-gradient(from 90deg, #E0503A, #D84AC0, #4A62E0, #3AB8C8, #5ABF4A, #E0C23A, #E0503A)',
          boxShadow: 'inset 0 0 0 1px rgba(0,0,0,.4)',
        }}
      >
        <span className="absolute left-1/2 top-1/2 size-px bg-white/50" />
        <span
          className="pointer-events-none absolute -ml-1.5 -mt-1.5 size-3 rounded-full border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,.5)]"
          style={{ left: radius + px * radius, top: radius - py * radius }}
        />
      </div>
      <span className="text-xs font-semibold text-[#C9C5BF]">{zoneName(zone)}</span>
    </div>
  );
}

export function GradingControls({ crs, onDraft, onCommit }: CrsControls) {
  const [view, setView] = useState<GradeView>('all');
  const lum = (zone: GradeZone) => <CrsSlider key={zone} name={`ColorGrade${zone}Lum`} label="Luminance" crs={crs} onDraft={onDraft} onCommit={onCommit} />;
  return (
    <>
      <Chips label="Wheels" options={GRADE_VIEWS} value={view} onChange={setView} />
      {view === 'all' ? (
        <>
          <div className="flex justify-center">
            <ColourWheel zone="Midtone" size={92} crs={crs} onDraft={onDraft} onCommit={onCommit} />
          </div>
          <div className="flex justify-around pt-1">
            <ColourWheel zone="Shadow" size={92} crs={crs} onDraft={onDraft} onCommit={onCommit} />
            <ColourWheel zone="Highlight" size={92} crs={crs} onDraft={onDraft} onCommit={onCommit} />
          </div>
          <SubHeading>Luminance</SubHeading>
          {(['Shadow', 'Midtone', 'Highlight'] as const).map((zone) => (
            <CrsSlider key={zone} name={`ColorGrade${zone}Lum`} label={zoneName(zone)} crs={crs} onDraft={onDraft} onCommit={onCommit} />
          ))}
        </>
      ) : (
        <>
          <div className="flex justify-center py-1">
            <ColourWheel zone={view} size={168} crs={crs} onDraft={onDraft} onCommit={onCommit} />
          </div>
          <CrsSlider name={`ColorGrade${view}Hue`} label="Hue" crs={crs} onDraft={onDraft} onCommit={onCommit} />
          <CrsSlider name={`ColorGrade${view}Sat`} label="Saturation" crs={crs} onDraft={onDraft} onCommit={onCommit} />
          {lum(view)}
        </>
      )}
      <SubHeading>Between the wheels</SubHeading>
      <CrsSlider name="ColorGradeBlending" crs={crs} onDraft={onDraft} onCommit={onCommit} />
      <CrsSlider name="ColorGradeBalance" crs={crs} onDraft={onDraft} onCommit={onCommit} />
      <Hint>Drag in a wheel to tint that part of the picture; hold Alt to move it finely. Double-click a wheel to clear it.</Hint>
    </>
  );
}

// ---------------------------------------------------------------- the rest

function sliders(names: readonly string[], controls: CrsControls) {
  return names.map((name) => <CrsSlider key={name} name={name} {...controls} />);
}

export function EffectsControls(controls: CrsControls) {
  return (
    <>
      {sliders(['Texture', 'Clarity2012', 'Dehaze'], controls)}
      <SubHeading>Vignette</SubHeading>
      {sliders(['PostCropVignetteAmount', 'PostCropVignetteMidpoint', 'PostCropVignetteRoundness', 'PostCropVignetteFeather', 'PostCropVignetteHighlightContrast'], controls)}
      <SubHeading>Grain</SubHeading>
      {sliders(['GrainAmount', 'GrainSize', 'GrainFrequency'], controls)}
    </>
  );
}

export function DetailControls(controls: CrsControls) {
  return (
    <>
      <SubHeading>Sharpening</SubHeading>
      {sliders(['Sharpness', 'SharpenRadius', 'SharpenDetail', 'SharpenEdgeMasking'], controls)}
      <SubHeading>Noise reduction</SubHeading>
      {sliders(['LuminanceSmoothing', 'LuminanceNoiseReductionDetail', 'LuminanceNoiseReductionContrast'], controls)}
      {sliders(['ColorNoiseReduction', 'ColorNoiseReductionDetail', 'ColorNoiseReductionSmoothness'], controls)}
      <Hint>Sharpening and noise reduction work on the photo’s own pixels, so they show most in the saved copy at full size.</Hint>
    </>
  );
}

/** What the Optics panel knows about the photo's lens (Phase 7). */
export interface LensUi {
  /** Null while the lens list loads. */
  lookup: LensLookup | null;
  /** The lens list could not be loaded. */
  failed: boolean;
  onChoose: () => void;
}

const FROM: Record<LensProfile['from'], string> = {
  photo: 'read from the photo’s details',
  chosen: 'chosen for this photo',
  camera: 'chosen for this camera',
};

const WHY: Record<NoProfile, [string, string]> = {
  'no-details': ['No lens in the photo’s details', 'Choose the lens to correct it'],
  'unknown-lens': ['This lens isn’t in the list yet', 'Choose it, or a close one'],
  phone: ['A phone photo', 'Phones correct their own lens'],
  'no-data': ['Not measured at this setting', 'Choose another, or use the sliders by hand'],
};

function LensCard({ lens, on }: { lens: LensUi; on: boolean }) {
  const { lookup, failed } = lens;
  let title: string;
  let line: string;
  let found = false;
  let action = 'Choose';
  if (failed) {
    title = 'The lens list didn’t load';
    line = 'Check the connection and open the photo again';
  } else if (!lookup) {
    title = 'Finding the lens…';
    line = 'From the photo’s details';
  } else if (lookup.profile) {
    const { profile } = lookup;
    found = true;
    action = 'Change';
    title = lensName(profile.lens);
    const zoomed = isZoom(profile.lens) ? ` at ${Math.round(profile.focal)} mm` : '';
    line = `${profile.camera ? `On a ${cameraName(profile.camera)}${zoomed} · ` : zoomed ? `${zoomed.trim()} · ` : ''}${FROM[profile.from]}`;
  } else {
    [title, line] = WHY[lookup.why];
    if (lookup.camera) line = `${cameraName(lookup.camera)} · ${line.charAt(0).toLowerCase()}${line.slice(1)}`;
  }
  return (
    <div className="flex items-center gap-2.5 rounded-lg bg-[#2A2A2A] px-2.5 py-2">
      <span
        aria-hidden
        className="size-7 flex-none rounded-full"
        style={{ boxShadow: `inset 0 0 0 2px ${found && on ? '#E09A6A' : '#6F6B66'}, inset 0 0 0 7px #2A2A2A, inset 0 0 0 9px ${found && on ? '#E09A6A' : '#6F6B66'}` }}
      />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className={cn('font-semibold leading-[17px]', found ? 'text-[#ECEAE7]' : 'text-[#C9C5BF]')}>{title}</span>
        <span className="text-xs leading-4 text-[#A19D97]">{line}</span>
      </span>
      {!failed && lookup && (
        <QuietButton onClick={lens.onChoose} className="h-[26px] px-2.5">
          {action}
        </QuietButton>
      )}
    </div>
  );
}

export function OpticsControls({ lens, ...controls }: CrsControls & { lens?: LensUi }) {
  const { crs, onDraft, onCommit } = controls;
  const fringes = crsNumber(crs, 'AutoLateralCA') > 0;
  const profileOn = crsNumber(crs, 'LensProfileEnable') > 0;
  const hasProfile = !!lens?.lookup?.profile;
  const check = (name: string, label: string, checked: boolean, strong = false) => (
    <label className={cn('flex min-h-[26px] items-center gap-2', strong || checked ? 'text-[#ECEAE7]' : 'text-[#C9C5BF]', strong && 'font-semibold')}>
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => {
          onDraft({ [name]: event.target.checked ? 1 : undefined });
          onCommit();
        }}
        className={cn('size-4 accent-[#E09A6A]', FOCUS)}
      />
      {label}
    </label>
  );
  return (
    <>
      {check('LensProfileEnable', 'Lens corrections', profileOn, true)}
      {lens && <LensCard lens={lens} on={profileOn} />}
      <div className={cn('contents', !(profileOn && hasProfile) && '[&>*]:opacity-40')}>
        <SubHeading>How much</SubHeading>
        <CrsSlider name="LensProfileDistortionScale" label="Distortion" {...controls} />
        <CrsSlider name="LensProfileVignettingScale" label="Vignetting" {...controls} />
      </div>
      <SubHeading>Colour fringes</SubHeading>
      {check('AutoLateralCA', 'Remove colour fringes', fringes)}
      <CrsSlider name="DefringePurpleAmount" label="Purple" {...controls} />
      <CrsSlider name="DefringeGreenAmount" label="Green" {...controls} />
      <SubHeading>By hand</SubHeading>
      <CrsSlider name="LensManualDistortionAmount" label="Distortion" {...controls} />
      <CrsSlider name="VignetteAmount" label="Vignetting" {...controls} />
      <CrsSlider name="VignetteMidpoint" label="Midpoint" {...controls} />
      <Hint>Corrections follow the focal length and aperture each photo was taken at. Phone photos come already corrected, so this stays off for them.</Hint>
    </>
  );
}

export function GeometryControls(controls: CrsControls) {
  return (
    <>
      {sliders(['PerspectiveVertical', 'PerspectiveHorizontal', 'PerspectiveRotate', 'PerspectiveAspect', 'PerspectiveScale', 'PerspectiveX', 'PerspectiveY'], controls)}
      <Hint>Negative Vertical straightens a building shot from below. Raise Scale or crop to hide the edges a transform uncovers. Automatic Upright comes in a later update.</Hint>
    </>
  );
}

export function CalibrationControls(controls: CrsControls) {
  return (
    <>
      {sliders(['ShadowTint'], controls)}
      {(['Red', 'Green', 'Blue'] as const).map((primary) => (
        <div key={primary} className="contents">
          <SubHeading>{primary} primary</SubHeading>
          <CrsSlider name={`${primary}Hue`} label="Hue" {...controls} />
          <CrsSlider name={`${primary}Saturation`} label="Saturation" {...controls} />
        </div>
      ))}
    </>
  );
}
