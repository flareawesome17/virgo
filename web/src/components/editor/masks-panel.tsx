'use client';
/* eslint-disable @next/next/no-img-element */

import { Fragment, useState, type ReactNode } from 'react';
import { Eye, EyeOff, Lasso, Minus, MoreHorizontal, Plus, X } from 'lucide-react';
import type { FindStatus } from '@/lib/photo-edit/detect';
import { MODELS, modelBytes, type ModelName } from '@/lib/photo-edit/detect-models';
import {
  LOCAL_SLIDERS,
  MASK_ZONES,
  PART_NAMES,
  PERSON_AREAS,
  PERSON_AREA_NAMES,
  describeAreas,
  hueRgb,
  isDetected,
  maskColourValue,
  maskCrsUse,
  patchMaskColour,
  patchMaskCrs,
  withoutColour,
  isSingle,
  modelFor,
  type LocalKey,
  type Mask,
  type MaskPart,
  type PartKind,
  type PartMode,
} from '@/lib/photo-edit/masks';
import { shapeKey, shapeThumbnail, type MatteSet } from '@/lib/photo-edit/masks-raster';
import { cn } from '@/lib/utils';
import type { CrsSettings } from '@/lib/photo-edit/recipe';
import { CurveControls, GradingControls, Hint, MixerControls, ResetLink, type CrsPatch, type MixerUi } from './develop-panels';
import { FOCUS, QuietButton, Section, SliderRow, SubHeading } from './edit-panels';
import type { BrushSettings, Creating } from './mask-overlay';

// ---------------------------------------------------------------- icons (board 178)

function Icon({ children }: { children: ReactNode }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {children}
    </svg>
  );
}

const ICONS: Record<PartKind, ReactNode> = {
  subject: (
    <Icon>
      <circle cx="12" cy="7" r="4" />
      <path d="M5.5 21a6.5 6.5 0 0 1 13 0" />
    </Icon>
  ),
  sky: (
    <Icon>
      <path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z" />
    </Icon>
  ),
  background: (
    <Icon>
      <circle cx="12" cy="12" r="10" />
      <path d="M12 2a10 10 0 0 0 0 20z" fill="currentColor" />
    </Icon>
  ),
  brush: (
    <Icon>
      <path d="m9.06 11.9 8.07-8.06a2.85 2.85 0 1 1 4.03 4.03l-8.06 8.08" />
      <path d="M7.07 14.94c-1.66 0-3 1.35-3 3.02 0 1.33-2.5 1.52-2 2.02 1.08 1.1 2.49 2.02 4 2.02 2.2 0 4-1.8 4-4.04a3.01 3.01 0 0 0-3-3.02z" />
    </Icon>
  ),
  lasso: <Lasso size={16} aria-hidden />,
  linear: (
    <Icon>
      <rect x="3" y="3" width="18" height="18" rx="2" />
      <path d="M3 9h18M3 15h18" strokeDasharray="2 2" />
      <path d="M3 12h18" />
    </Icon>
  ),
  radial: (
    <Icon>
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="4" strokeDasharray="2 2" />
    </Icon>
  ),
  colour: (
    <Icon>
      <path d="m2 22 1-1h3l9-9" />
      <path d="M3 21v-3l9-9" />
      <path d="m15 6 3.4-3.4a2.1 2.1 0 1 1 3 3L18 9l.4.4a2.1 2.1 0 1 1-3 3l-3.8-3.8a2.1 2.1 0 1 1 3-3l.4.4Z" />
    </Icon>
  ),
  brightness: (
    <Icon>
      <path d="M12 2v20M2 12h20" />
      <circle cx="12" cy="12" r="5" />
    </Icon>
  ),
  people: (
    <Icon>
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2.5 20a6.5 6.5 0 0 1 13 0" />
      <path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.2a6.5 6.5 0 0 1 3.5 5.8" />
    </Icon>
  ),
  object: (
    <Icon>
      <path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2" />
      <path d="m12 7 4.5 2.5v5L12 17l-4.5-2.5v-5Z" />
    </Icon>
  ),
};

/** Tiles in the "Add a mask" grid, in the board's order; null `kind` is not built yet. */
const TILES: { key: keyof typeof ICONS; label: string; kind: PartKind | null; badge?: string; title: string }[] = [
  { key: 'subject', label: 'Subject', kind: 'subject', title: 'Finds the main subject, on this computer (Shift S)' },
  { key: 'sky', label: 'Sky', kind: 'sky', title: 'Finds the sky, on this computer' },
  { key: 'background', label: 'Background', kind: 'background', title: 'Everything but the subject' },
  { key: 'brush', label: 'Brush', kind: 'brush', title: 'Paint where it applies (K)' },
  { key: 'lasso', label: 'Lasso', kind: 'lasso', title: 'Draw round what it applies to (L)' },
  { key: 'linear', label: 'Linear', kind: 'linear', title: 'A fade across the photo (M)' },
  { key: 'radial', label: 'Radial', kind: 'radial', title: 'An oval, soft at its edge (Shift M)' },
  { key: 'colour', label: 'Colour', kind: 'colour', title: 'Wherever a colour you pick appears' },
  { key: 'brightness', label: 'Brightness range', kind: 'brightness', title: 'Wherever the photo is as bright as you pick' },
  { key: 'people', label: 'People', kind: 'people', title: 'Finds people, or only their hair, skin or clothes, on this computer' },
  { key: 'object', label: 'Object', kind: 'object', title: 'Draw a box round one thing; it is found on this computer' },
];

const MASK_BRIGHTNESS_HINT = 'The middle tones inside the mask lighter or darker. Its pure white and black stay where they are, so a bright face keeps its detail.';

// ---------------------------------------------------------------- thumbnails

const thumbs = new Map<string, string | null>();

function thumbnail(mask: Mask, aspect: number, mattes: MatteSet): string | null {
  const width = aspect >= 34 / 24 ? 68 : Math.round(48 * aspect);
  const height = aspect >= 34 / 24 ? Math.round(68 / aspect) : 48;
  const key = `${width}x${height}:${mask.invert}:${shapeKey(mask, mattes)}`;
  if (!thumbs.has(key)) {
    if (thumbs.size > 64) thumbs.clear();
    thumbs.set(key, shapeThumbnail(mask, width, height, mattes));
  }
  return thumbs.get(key) ?? null;
}

const css = (rgb: readonly number[]) => `rgb(${rgb.map((v) => Math.round(v * 255)).join(',')})`;

function Thumb({ mask, aspect, mattes }: { mask: Mask; aspect: number; mattes: MatteSet }) {
  const src = thumbnail(mask, aspect, mattes);
  const colour = mask.parts.find((p) => p.kind === 'colour');
  const brightness = mask.parts.find((p) => p.kind === 'brightness');
  return (
    <span className="relative grid h-6 w-[34px] flex-none place-items-center overflow-hidden rounded bg-[#111]">
      {src ? (
        <img src={src} alt="" className="max-h-full max-w-full" />
      ) : colour?.kind === 'colour' ? (
        <span className="flex size-full">
          {colour.samples.map((s, i) => (
            <span key={i} className="flex-1" style={{ background: css(s) }} />
          ))}
        </span>
      ) : brightness?.kind === 'brightness' ? (
        <span
          className="size-full"
          style={{ background: `linear-gradient(90deg, #111 ${brightness.lo - 8}%, #fff ${brightness.lo}%, #fff ${brightness.hi}%, #111 ${brightness.hi + 8}%)` }}
        />
      ) : null}
    </span>
  );
}

function PartBadge({ mode }: { mode: PartMode }) {
  return (
    <span
      className={cn(
        'flex size-3.5 flex-none items-center justify-center rounded-full text-[11px] font-bold leading-none',
        mode === 'add' ? 'bg-[#E09A6A] text-[#161616]' : 'bg-[#3B3B3B] text-[#C9C5BF]',
      )}
      title={mode === 'add' ? 'Adds' : mode === 'subtract' ? 'Takes away' : 'Only where'}
    >
      {mode === 'add' ? '+' : mode === 'subtract' ? '−' : '∩'}
    </span>
  );
}

// ---------------------------------------------------------------- finding

const MB = (bytes: number) => `${Math.round(bytes / 1_000_000)} MB`;

function findingText(model: ModelName, status: FindStatus): string {
  const label = MODELS[model].label;
  switch (status.phase) {
    case 'download':
      return `Downloading the ${label} finder (${MB(modelBytes(model))}), only this once`;
    case 'check':
      return `Checking the ${label} finder`;
    case 'prepare':
      return `Getting the ${label} finder ready`;
    case 'find':
      return `Finding the ${label}…`;
    case 'failed':
      return status.message;
    default:
      return '';
  }
}

/** Under the tiles: a finder downloading or working, or why it couldn't. */
function FindingNote({ finding, onRetry, only }: { finding: Partial<Record<ModelName, FindStatus>>; onRetry: () => void; only?: ModelName }) {
  const rows = (Object.entries(finding) as [ModelName, FindStatus][]).filter(([model, status]) => status.phase !== 'ready' && (!only || model === only));
  if (!rows.length) return null;
  return (
    <div role="status" className="flex flex-col gap-2 rounded-lg bg-[#262626] p-2.5 text-xs leading-[17px]">
      {rows.map(([model, status]) => (
        <div key={model} className="flex flex-col gap-1.5">
          <span className={status.phase === 'failed' ? 'text-[#E8A08A]' : 'text-[#C9C5BF]'}>{findingText(model, status)}</span>
          {status.phase === 'download' && status.total ? (
            <span className="h-1 overflow-hidden rounded-full bg-[#3B3B3B]">
              <span className="block h-full rounded-full bg-[#E09A6A]" style={{ width: `${Math.round(((status.loaded ?? 0) / status.total) * 100)}%` }} />
            </span>
          ) : status.phase !== 'failed' ? (
            <span className="h-1 overflow-hidden rounded-full bg-[#3B3B3B]">
              <span className="block h-full w-1/3 animate-pulse rounded-full bg-[#E09A6A]/70" />
            </span>
          ) : (
            <button type="button" onClick={onRetry} className={cn('self-start font-semibold text-[#E09A6A] hover:underline', FOCUS)}>
              Try again
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- left column

/** The Masks tool's left column: the photo's masks and their parts, then the kinds to add. */
export function MaskList({
  masks,
  aspect,
  selected,
  part,
  creating,
  mattes,
  finding,
  onRetry,
  onSelect,
  onToggle,
  onAdd,
}: {
  masks: readonly Mask[];
  /** The photograph's width over height, for the thumbnails. */
  aspect: number;
  selected: string | null;
  part: string | null;
  creating: Creating | null;
  /** The subject and sky found in this photo so far. */
  mattes: MatteSet;
  finding: Partial<Record<ModelName, FindStatus>>;
  onRetry: () => void;
  onSelect: (mask: string, part: string | null) => void;
  onToggle: (mask: string) => void;
  onAdd: (kind: PartKind) => void;
}) {
  return (
    <aside aria-label="Masks" className="hidden w-[240px] shrink-0 flex-col overflow-y-auto border-r border-[#303030] lg:flex">
      <h2 className="px-3.5 pb-1.5 pt-3 text-xs font-semibold uppercase tracking-[0.04em] text-[#A19D97]">Masks on this photo</h2>
      {masks.length === 0 && <p className="px-3.5 pb-1 text-xs leading-[17px] text-[#A19D97]">None yet. Add one below.</p>}
      <ul className="flex flex-col gap-0.5">
        {masks.map((mask) => {
          const on = mask.id === selected;
          return (
            <li key={mask.id} className={cn('mx-2 flex flex-col gap-1 rounded-lg px-2 py-1.5', on ? 'bg-[#2A2A2A]' : 'hover:bg-[#242424]')}>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  aria-current={on && !part ? 'true' : undefined}
                  onClick={() => onSelect(mask.id, null)}
                  className={cn('flex min-w-0 flex-1 items-center gap-2 rounded text-left font-semibold', mask.off ? 'text-[#7A7670]' : 'text-[#ECEAE7]', FOCUS)}
                >
                  <Thumb mask={mask} aspect={aspect} mattes={mattes} />
                  <span className="min-w-0 flex-1 truncate">{mask.name}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onToggle(mask.id)}
                  aria-label={mask.off ? `Show ${mask.name}` : `Hide ${mask.name}`}
                  aria-pressed={!mask.off}
                  title={mask.off ? 'Show this mask' : 'Hide this mask'}
                  className={cn('grid size-6 place-items-center rounded text-[#A19D97] hover:text-[#ECEAE7]', FOCUS)}
                >
                  {mask.off ? <EyeOff size={14} aria-hidden /> : <Eye size={14} aria-hidden />}
                </button>
              </div>
              {mask.parts.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  aria-current={on && part === p.id ? 'true' : undefined}
                  onClick={() => onSelect(mask.id, p.id)}
                  className={cn(
                    'flex items-center gap-2 rounded py-0.5 pl-[42px] text-left text-xs',
                    on && part === p.id ? 'font-semibold text-[#ECEAE7]' : 'text-[#C9C5BF] hover:text-[#ECEAE7]',
                    FOCUS,
                  )}
                >
                  <PartBadge mode={p.mode} />
                  {PART_NAMES[p.kind]}
                </button>
              ))}
            </li>
          );
        })}
      </ul>
      <h2 className="px-3.5 pb-1.5 pt-3 text-xs font-semibold uppercase tracking-[0.04em] text-[#A19D97]">Add a mask</h2>
      <div className="grid grid-cols-3 gap-1.5 px-3.5">
        {TILES.map((tile) => {
          const pressed = !!tile.kind && creating?.kind === tile.kind && !selected;
          return (
            <button
              key={tile.key}
              type="button"
              disabled={!tile.kind}
              aria-pressed={tile.kind ? pressed : undefined}
              onClick={() => tile.kind && onAdd(tile.kind)}
              title={tile.title}
              className={cn(
                'relative flex min-h-14 flex-col items-center justify-center gap-[3px] rounded-lg py-1 text-xs font-semibold',
                pressed ? 'bg-[#ECEAE7] text-[#161616]' : 'bg-[#2A2A2A] text-[#C9C5BF] hover:bg-[#333333]',
                !tile.kind && 'cursor-default opacity-55 hover:bg-[#2A2A2A]',
                FOCUS,
              )}
            >
              {ICONS[tile.key]}
              {tile.label}
              {tile.badge && <span className="text-[9px] font-bold tracking-[0.04em] text-[#A19D97]">{tile.badge}</span>}
            </button>
          );
        })}
      </div>
      <div className="px-3.5 pt-3">
        <FindingNote finding={finding} onRetry={onRetry} />
      </div>
      <p className="px-3.5 py-3 text-xs leading-[17px] text-[#A19D97]">
        Subject, Sky, Background, People and Object are found on this computer, and the photo never leaves it. The first time, each finder downloads once.
      </p>
    </aside>
  );
}

/** The brush's settings: for the next stroke, so they show while one is being made as well as for a chosen brush. */
function BrushControls({ brush, onBrush }: { brush: BrushSettings; onBrush: (brush: BrushSettings) => void }) {
  return (
    <>
      <SliderRow
        spec={{ key: 'mask-brush-size', label: 'Size', min: 0, max: 100, step: 1 }}
        value={brushSlider.fromSize(brush.size)}
        start={brushSlider.fromSize(0.04)}
        format={(v) => String(Math.round(v))}
        onDraft={(v) => onBrush({ ...brush, size: brushSlider.toSize(v) })}
        onCommit={() => {}}
      />
      <SliderRow
        spec={{ key: 'mask-brush-feather', label: 'Feather', min: 0, max: 100, step: 1 }}
        value={brush.feather}
        start={60}
        format={(v) => String(Math.round(v))}
        onDraft={(feather) => onBrush({ ...brush, feather })}
        onCommit={() => {}}
      />
      <SliderRow
        spec={{ key: 'mask-brush-flow', label: 'Flow', min: 1, max: 100, step: 1 }}
        value={brush.flow}
        start={60}
        format={(v) => String(Math.round(v))}
        onDraft={(flow) => onBrush({ ...brush, flow })}
        onCommit={() => {}}
      />
      <SliderRow
        spec={{ key: 'mask-brush-density', label: 'Density', min: 1, max: 100, step: 1 }}
        value={brush.density}
        start={100}
        format={(v) => String(Math.round(v))}
        onDraft={(density) => onBrush({ ...brush, density })}
        onCommit={() => {}}
      />
      <div className="flex gap-1.5 pt-1">
        <QuietButton pressed={!brush.erase} onClick={() => onBrush({ ...brush, erase: false })} className="h-6 px-2.5 text-xs">
          Paint
        </QuietButton>
        <QuietButton pressed={brush.erase} onClick={() => onBrush({ ...brush, erase: true })} className="h-6 px-2.5 text-xs" title="Or hold Alt while painting">
          Erase
        </QuietButton>
        <span className="flex-1" />
        <QuietButton
          pressed={brush.auto}
          onClick={() => onBrush({ ...brush, auto: !brush.auto })}
          className="h-6 px-2.5 text-xs"
          title="Keeps each dab to colours like the one under the brush’s middle, so it stops at edges (A)"
        >
          Auto Mask
        </QuietButton>
      </div>
      <Hint>
        Paint on the photo. Hold Alt to erase; [ and ] change the size. Density is the most one stroke lays down. With Auto Mask on, keep the middle of the brush on what you
        are painting.
      </Hint>
    </>
  );
}

// ---------------------------------------------------------------- the floating bar

const ADDABLE: { kind: PartKind; label: string }[] = [
  { kind: 'subject', label: 'Subject' },
  { kind: 'sky', label: 'Sky' },
  { kind: 'background', label: 'Background' },
  { kind: 'people', label: 'People' },
  { kind: 'object', label: 'Object' },
  { kind: 'brush', label: 'Brush' },
  { kind: 'lasso', label: 'Lasso' },
  { kind: 'linear', label: 'Linear gradient' },
  { kind: 'radial', label: 'Radial gradient' },
  { kind: 'colour', label: 'Colour range' },
  { kind: 'brightness', label: 'Brightness range' },
];

/** Over the bottom of the picture: the overlay switch, and adding to or taking from the chosen mask. */
export function MaskBar({
  overlay,
  onOverlay,
  mask,
  onPart,
}: {
  overlay: boolean;
  onOverlay: (on: boolean) => void;
  mask: Mask | null;
  onPart: (kind: PartKind, mode: PartMode) => void;
}) {
  const [menu, setMenu] = useState<'add' | 'subtract' | null>(null);
  const singles = new Set<PartKind>(mask?.parts.filter((p) => isSingle(p.kind)).map((p) => p.kind));
  const full = (mask?.parts.length ?? 0) >= 8;
  const items = (mode: PartMode) => [
    ...ADDABLE.map((item) => ({ ...item, mode })),
    ...(mode === 'subtract'
      ? [
          { kind: 'colour' as const, label: 'Only where a colour is', mode: 'intersect' as const },
          { kind: 'brightness' as const, label: 'Only where it is this bright', mode: 'intersect' as const },
        ]
      : []),
  ];
  return (
    <div className="absolute bottom-3.5 left-1/2 flex -translate-x-1/2 items-center gap-2.5 rounded-[10px] bg-[#181818]/95 py-1.5 pl-3 pr-2 shadow-[0_0_0_1px_#303030]">
      <label className="flex cursor-pointer items-center gap-2.5 whitespace-nowrap text-xs text-[#C9C5BF]">
        Show overlay
        <button
          type="button"
          role="switch"
          aria-checked={overlay}
          aria-label="Show overlay (O)"
          onClick={() => onOverlay(!overlay)}
          className={cn('relative h-[18px] w-[30px] rounded-full', overlay ? 'bg-[#E09A6A]' : 'bg-[#3B3B3B]', FOCUS)}
        >
          <span className={cn('absolute top-0.5 size-3.5 rounded-full bg-white transition-[left]', overlay ? 'left-[14px]' : 'left-0.5')} />
        </button>
      </label>
      {mask && (
        <>
          <span className="h-[18px] w-px bg-[#303030]" />
          {(['add', 'subtract'] as const).map((mode) => (
            <div key={mode} className="relative">
              <QuietButton
                onClick={() => setMenu(menu === mode ? null : mode)}
                pressed={menu === mode}
                disabled={full}
                title={full ? 'A mask can have 8 parts' : undefined}
                className="h-[26px] pl-[9px]"
              >
                {mode === 'add' ? <Plus size={14} aria-hidden /> : <Minus size={14} aria-hidden />}
                {mode === 'add' ? 'Add to it' : 'Take away'}
              </QuietButton>
              {menu === mode && (
                <>
                  <div className="fixed inset-0 z-10" onPointerDown={() => setMenu(null)} />
                  <ul role="menu" className="absolute bottom-[34px] left-0 z-20 min-w-[240px] whitespace-nowrap rounded-lg bg-[#262626] p-1 shadow-[0_8px_24px_rgba(0,0,0,0.5),0_0_0_1px_#303030]">
                    {items(mode).map((item) => {
                      const taken = isSingle(item.kind) && singles.has(item.kind);
                      return (
                        <li key={`${item.kind}-${item.mode}`}>
                          <button
                            type="button"
                            role="menuitem"
                            disabled={taken}
                            title={taken ? `This mask has a ${item.label.toLowerCase()} already: change it instead` : undefined}
                            onClick={() => {
                              setMenu(null);
                              onPart(item.kind, item.mode);
                            }}
                            className={cn('flex h-7 w-full items-center gap-2 rounded-md px-2 text-left text-[13px] text-[#ECEAE7] hover:bg-[#333333] disabled:opacity-40 disabled:hover:bg-transparent', FOCUS)}
                          >
                            <span className="text-[#A19D97]">{ICONS[item.kind]}</span>
                            {item.label}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </>
              )}
            </div>
          ))}
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- right column

type LocalGroup = 'light' | 'colour' | 'effects' | 'detail';

const GROUP_TITLES: Record<LocalGroup, string> = { light: 'Light', colour: 'Colour', effects: 'Effects', detail: 'Detail' };
const SWATCH_TRACK = 'linear-gradient(90deg, #E0503A, #E0C23A, #5ABF4A, #3AB8C8, #4A62E0, #C44AE0, #E0503A)';

/** Brush Size as the slider shows it, 0–100, against the radius as a share of the long side. */
export const brushSlider = {
  toSize: (v: number) => Number((0.002 * 250 ** (v / 100)).toFixed(4)),
  fromSize: (size: number) => Math.round((Math.log(Math.max(0.002, size) / 0.002) / Math.log(250)) * 100),
};

/** The Masks tool's right column: the chosen mask's name, Amount, its part, and its sliders. */
export function MaskPanel({
  mask,
  part,
  brush,
  onBrush,
  creatingBrush = false,
  onDraft,
  onCommit,
  onAdjustDraft,
  onRename,
  onDuplicate,
  onDelete,
  onRemovePart,
  onResetSliders,
  finding,
  onRetry,
}: {
  mask: Mask | null;
  part: MaskPart | null;
  finding: Partial<Record<ModelName, FindStatus>>;
  onRetry: () => void;
  brush: BrushSettings;
  onBrush: (brush: BrushSettings) => void;
  /** A brush is being started: its settings show before the first stroke. */
  creatingBrush?: boolean;
  /** The mask, changed while a slider moves. */
  onDraft: (mask: Mask) => void;
  onCommit: (label?: string) => void;
  onAdjustDraft: (key: LocalKey, value: number) => void;
  onRename: (name: string) => void;
  onDuplicate: () => void;
  onDelete: () => void;
  onRemovePart: (part: string) => void;
  onResetSliders: () => void;
}) {
  const [open, setOpen] = useState<Record<LocalGroup | 'grading' | 'curve' | 'mixer', boolean>>({
    light: true,
    curve: false,
    colour: true,
    grading: true,
    mixer: false,
    effects: true,
    detail: false,
  });
  const [mixerUi, setMixerUi] = useState<MixerUi>({ mode: 'hue', colour: 'Orange' });
  const [menu, setMenu] = useState(false);
  const [renaming, setRenaming] = useState(false);

  if (!mask) {
    return (
      <aside aria-label="Mask" className="flex w-[320px] shrink-0 flex-col gap-2 overflow-y-auto border-l border-[#303030] bg-[#212121] px-3.5 py-3">
        <h2 className="text-sm font-semibold">Masks</h2>
        <p className="text-xs leading-[17px] text-[#A19D97]">
          A mask changes part of the photo: a sky darker, a face brighter, the edges softer. Add one on the left, then move its sliders here.
        </p>
        <p className="text-xs leading-[17px] text-[#A19D97]">
          Drag a Linear or Radial gradient across the photo, paint with the Brush, draw round something with the Lasso, or click the photo for a Colour or Brightness range.
        </p>
        {creatingBrush && (
          <div className="border-t border-[#303030] pt-2">
            <h3 className="pb-1 text-[13px] font-semibold">Brush</h3>
            <BrushControls brush={brush} onBrush={onBrush} />
          </div>
        )}
      </aside>
    );
  }

  const changed = (group: LocalGroup) =>
    LOCAL_SLIDERS.some((spec) => spec.group === group && (mask.adjust[spec.key] ?? 0) !== 0) ||
    (group === 'colour' && maskColourValue(mask.colour, 'SwatchSat') > 0);
  const graded = MASK_ZONES.some(
    (zone) => maskColourValue(mask.colour, `ColorGrade${zone}Sat`) > 0 || maskColourValue(mask.colour, `ColorGrade${zone}Lum`) !== 0,
  );
  const own = maskCrsUse(mask.crs);
  const draftCrs = (patch: CrsPatch) => onDraft(patchMaskCrs(mask, patch));
  const draftColour = (patch: Record<string, unknown>) => {
    const colour = patchMaskColour(mask.colour, patch);
    onDraft(colour ? { ...mask, colour } : withoutColour(mask));
  };
  const swatchHue = maskColourValue(mask.colour, 'SwatchHue');
  const swatchSat = maskColourValue(mask.colour, 'SwatchSat');
  const [sr, sg, sb] = hueRgb(swatchHue).map((v) => Math.round((0.55 + (v - 0.55) * Math.max(0.35, swatchSat / 100)) * 255));
  const row = (key: LocalKey) => {
    const spec = LOCAL_SLIDERS.find((s) => s.key === key)!;
    return (
      <SliderRow
        key={key}
        spec={{ ...spec, key: `mask-${key}` }}
        value={mask.adjust[key] ?? 0}
        onDraft={(value) => onAdjustDraft(key, value)}
        onCommit={() => onCommit()}
      />
    );
  };
  const partRow = (key: string, label: string, value: number, change: (value: number) => MaskPart, min = 0, max = 100) => (
    <SliderRow
      key={key}
      spec={{ key: `mask-part-${key}`, label, min, max, step: 1 }}
      value={value}
      start={value}
      format={(v) => String(Math.round(v))}
      onDraft={(v) => onDraft({ ...mask, parts: mask.parts.map((p) => (p.id === part?.id ? change(v) : p)) })}
      onCommit={() => onCommit()}
    />
  );

  return (
    <aside aria-label="Mask" className="flex w-[320px] shrink-0 flex-col overflow-y-auto border-l border-[#303030] bg-[#212121]">
      <div className="flex items-center gap-2 px-3.5 pb-1 pt-3">
        {renaming ? (
          <input
            autoFocus
            defaultValue={mask.name}
            aria-label="Mask name"
            maxLength={60}
            onBlur={(event) => {
              setRenaming(false);
              const name = event.currentTarget.value.trim();
              if (name && name !== mask.name) onRename(name);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.currentTarget.blur();
              if (event.key === 'Escape') {
                event.stopPropagation();
                event.currentTarget.value = mask.name;
                event.currentTarget.blur();
              }
            }}
            className="h-7 min-w-0 flex-1 rounded-md bg-[#2A2A2A] px-2 text-sm font-semibold text-[#ECEAE7] outline-none focus:ring-2 focus:ring-[#E09A6A]/70"
          />
        ) : (
          <h2 className="min-w-0 flex-1 truncate text-sm font-semibold" onDoubleClick={() => setRenaming(true)} title="Double-click to rename">
            {mask.name}
          </h2>
        )}
        <button
          type="button"
          aria-pressed={mask.invert}
          onClick={() => {
            onDraft({ ...mask, invert: !mask.invert });
            window.setTimeout(() => onCommit(), 0);
          }}
          className={cn('rounded px-1 text-xs', mask.invert ? 'font-semibold text-[#E09A6A]' : 'text-[#A19D97] hover:text-[#ECEAE7]', FOCUS)}
          title="Everything the mask leaves out, instead"
        >
          Invert
        </button>
        <div className="relative">
          <QuietButton label="Mask options" onClick={() => setMenu((m) => !m)} pressed={menu} className="h-[26px] w-[26px] px-0">
            <MoreHorizontal size={14} aria-hidden />
          </QuietButton>
          {menu && (
            <>
              <div className="fixed inset-0 z-10" onPointerDown={() => setMenu(false)} />
              <ul role="menu" className="absolute right-0 top-[30px] z-20 min-w-[160px] rounded-lg bg-[#262626] p-1 shadow-[0_8px_24px_rgba(0,0,0,0.5),0_0_0_1px_#303030]">
                {[
                  ['Rename', () => setRenaming(true)],
                  ['Duplicate', onDuplicate],
                  ['Delete mask', onDelete],
                ].map(([label, run]) => (
                  <li key={label as string}>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenu(false);
                        (run as () => void)();
                      }}
                      className={cn('flex h-7 w-full items-center rounded-md px-2 text-left text-[13px] text-[#ECEAE7] hover:bg-[#333333]', FOCUS)}
                    >
                      {label as string}
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </div>
      <div className="px-3.5 pb-2 pt-1">
        <SliderRow
          spec={{ key: 'mask-amount', label: 'Amount', min: 0, max: 100, step: 1 }}
          value={mask.amount}
          start={100}
          format={(v) => String(Math.round(v))}
          onDraft={(amount) => onDraft({ ...mask, amount })}
          onCommit={() => onCommit()}
        />
      </div>

      {part && (
        <div className="border-t border-[#303030] px-3.5 pb-3 pt-2">
          <div className="flex items-center gap-2 pb-1">
            <PartBadge mode={part.mode} />
            <span className="flex-1 text-[13px] font-semibold">
              {PART_NAMES[part.kind]}
              <span className="font-normal text-[#A19D97]"> · {part.mode === 'add' ? 'adds' : part.mode === 'subtract' ? 'takes away' : 'only where'}</span>
            </span>
            {mask.parts.length > 1 && (
              <QuietButton label={`Remove this ${PART_NAMES[part.kind].toLowerCase()}`} onClick={() => onRemovePart(part.id)} className="h-6 w-6 px-0">
                <X size={13} aria-hidden />
              </QuietButton>
            )}
          </div>
          {part.kind === 'brush' && <BrushControls brush={brush} onBrush={onBrush} />}
          {part.kind === 'radial' && partRow('feather', 'Feather', part.feather, (feather) => ({ ...part, feather }))}
          {part.kind === 'radial' && <Hint>Drag the middle to move it, the edge dots to size and turn it.</Hint>}
          {part.kind === 'lasso' && partRow('feather', 'Feather', part.feather, (feather) => ({ ...part, feather }))}
          {part.kind === 'lasso' && <Hint>Drag its outline to move it. To change its shape, add or take away another lasso.</Hint>}
          {part.kind === 'linear' && <Hint>Full at the solid line, gone by the last one. Drag the dots or the middle line.</Hint>}
          {part.kind === 'people' && (
            <div role="group" aria-label="Which parts of people" className="flex flex-wrap gap-1.5 pb-1 pt-1">
              {[null, ...PERSON_AREAS].map((area) => {
                const on = area === null ? !part.areas?.length : !part.areas?.length || part.areas.includes(area);
                const choose = () => {
                  let areas: (typeof PERSON_AREAS)[number][] | undefined;
                  if (area === null) areas = undefined;
                  else {
                    const now = part.areas?.length ? part.areas : [];
                    // From whole people, a click keeps to that area alone.
                    const next = !part.areas?.length ? [area] : now.includes(area) ? now.filter((a) => a !== area) : [...now, area];
                    const ordered = PERSON_AREAS.filter((a) => next.includes(a));
                    areas = ordered.length && ordered.length < PERSON_AREAS.length ? ordered : undefined;
                  }
                  const { areas: _gone, ...rest } = part;
                  void _gone;
                  const changed = areas ? { ...rest, areas } : rest;
                  onDraft({ ...mask, parts: mask.parts.map((p) => (p.id === part.id ? changed : p)) });
                  window.setTimeout(() => onCommit(), 0);
                };
                return (
                  <button
                    key={area ?? 'all'}
                    type="button"
                    aria-pressed={on}
                    onClick={choose}
                    className={cn(
                      'h-6 rounded-full px-2.5 text-xs font-semibold',
                      on ? 'bg-[#ECEAE7] text-[#161616]' : 'bg-[#2A2A2A] text-[#C9C5BF] hover:bg-[#333333]',
                      FOCUS,
                    )}
                  >
                    {area === null ? 'Whole people' : PERSON_AREA_NAMES[area]}
                  </button>
                );
              })}
            </div>
          )}
          {isDetected(part) && (
            <>
              <FindingNote finding={finding} onRetry={onRetry} only={modelFor(part.kind)} />
              <Hint>
                {part.kind === 'background'
                  ? 'Everything but the subject, found on this computer. Pasted or kept in a preset, it is found again on each photo.'
                  : part.kind === 'sky'
                    ? 'The sky, found on this computer. Pasted or kept in a preset, it is found again on each photo.'
                    : part.kind === 'people'
                      ? `${describeAreas(part.areas)} of everyone in the photo, found on this computer. Pasted or kept in a preset, they are found again on each photo.`
                      : part.kind === 'object'
                        ? 'What stands out in the box, found on this computer. To find something else, take this away and draw a new box.'
                        : 'The main subject, found on this computer. Pasted or kept in a preset, it is found again on each photo.'}
              </Hint>
            </>
          )}
          {part.kind === 'colour' && (
            <>
              {partRow('refine', 'Refine', part.refine, (refine) => ({ ...part, refine }))}
              <div className="flex items-center gap-1.5 pt-1">
                {part.samples.map((sample, i) => (
                  <button
                    key={i}
                    type="button"
                    title={part.samples.length > 1 ? 'Remove this colour' : undefined}
                    disabled={part.samples.length < 2}
                    onClick={() => {
                      onDraft({ ...mask, parts: mask.parts.map((p) => (p.id === part.id ? { ...part, samples: part.samples.filter((_, j) => j !== i) } : p)) });
                      window.setTimeout(() => onCommit(), 0);
                    }}
                    className={cn('size-6 rounded-md shadow-[0_0_0_1px_#3B3B3B]', FOCUS)}
                    style={{ background: css(sample) }}
                  />
                ))}
              </div>
              <Hint>Click the photo to pick its colour; Shift-click adds another, up to 5.</Hint>
            </>
          )}
          {part.kind === 'brightness' && (
            <>
              {partRow('lo', 'From', part.lo, (lo) => ({ ...part, lo: Math.min(lo, part.hi) }))}
              {partRow('hi', 'To', part.hi, (hi) => ({ ...part, hi: Math.max(hi, part.lo) }))}
              {partRow('smooth', 'Smoothness', part.smooth, (smooth) => ({ ...part, smooth }))}
              <Hint>Click the photo to pick a brightness.</Hint>
            </>
          )}
        </div>
      )}

      {(Object.keys(GROUP_TITLES) as LocalGroup[]).map((group) => {
        const specs = LOCAL_SLIDERS.filter((spec) => spec.group === group);
        return (
          <Fragment key={group}>
          <Section title={GROUP_TITLES[group]} changed={changed(group)} open={open[group]} onToggle={() => setOpen((o) => ({ ...o, [group]: !o[group] }))}>
            {group === 'light' ? (
              <>
                {row('exposure')}
                <div key="brightness" title={MASK_BRIGHTNESS_HINT}>{row('brightness')}</div>
                {row('contrast')}
                <SubHeading>Tones</SubHeading>
                {specs.slice(3).map((spec) => row(spec.key))}
              </>
            ) : group === 'colour' ? (
              <>
                {specs.map((spec) => row(spec.key))}
                <div className="flex items-center gap-2 pt-1">
                  <SubHeading>Colour</SubHeading>
                  <span
                    aria-hidden
                    className="ml-auto size-4 rounded border border-white/30"
                    style={{ background: swatchSat ? `rgb(${sr}, ${sg}, ${sb})` : 'transparent' }}
                  />
                </div>
                <SliderRow
                  spec={{ key: 'mask-swatch-hue', label: 'Hue', min: 0, max: 359, step: 1, track: SWATCH_TRACK }}
                  value={swatchHue}
                  format={(v) => `${Math.round(v)}°`}
                  onDraft={(value) => draftColour({ SwatchHue: Math.round(value), SwatchSat: swatchSat || 25 })}
                  onCommit={() => onCommit(`${mask.name}: colour`)}
                />
                <SliderRow
                  spec={{ key: 'mask-swatch-sat', label: 'Strength', min: 0, max: 100, step: 1 }}
                  value={swatchSat}
                  format={(v) => String(Math.round(v))}
                  onDraft={(value) => draftColour({ SwatchHue: swatchHue, SwatchSat: Math.round(value) })}
                  onCommit={() => onCommit(`${mask.name}: colour`)}
                />
                <Hint>Tints the whole mask with one colour, as Lightroom’s mask Color does.</Hint>
              </>
            ) : (
              specs.map((spec) => row(spec.key))
            )}
          </Section>
          {group === 'light' && (
            <Section title="Curve" changed={own.curve} open={open.curve} onToggle={() => setOpen((o) => ({ ...o, curve: !o.curve }))}>
              <CurveControls crs={mask.crs ?? {}} histogram={null} onDraft={draftCrs} onCommit={() => onCommit()} />
              <Hint>Bends tones only where the mask is, after the photo’s own curve.</Hint>
            </Section>
          )}
          {group === 'colour' && (
            <Section title="Colour grading" changed={graded} open={open.grading} onToggle={() => setOpen((o) => ({ ...o, grading: !o.grading }))}>
              <GradingControls crs={(mask.colour ?? {}) as CrsSettings} onDraft={draftColour} onCommit={() => onCommit(`${mask.name}: colour grading`)} />
            </Section>
          )}
          {group === 'colour' && (
            <Section title="Colour mixer" changed={own.mixer} open={open.mixer} onToggle={() => setOpen((o) => ({ ...o, mixer: !o.mixer }))}>
              <MixerControls crs={mask.crs ?? {}} mono={false} ui={mixerUi} onUi={setMixerUi} onDraft={draftCrs} onCommit={() => onCommit()} />
              <Hint>Moves each colour only where the mask is. A black and white photo leaves it out.</Hint>
            </Section>
          )}
          </Fragment>
        );
      })}
      <div className="px-3.5 pb-3">
        <ResetLink label="Reset this mask’s sliders" onClick={onResetSliders} />
      </div>
    </aside>
  );
}
