'use client';

import { Trash2 } from 'lucide-react';
import { SPOT_DEFAULTS, sizeFromSteps, spotName, stepsFromSize, type Spot, type SpotKind } from '@/lib/photo-edit/spots';
import { cn } from '@/lib/utils';
import { FOCUS, QuietButton, SliderRow } from './edit-panels';

/** What a new spot is made with; the panel's sliders also move the chosen spot. */
export interface RemoveBrush {
  kind: SpotKind;
  size: number;
  feather: number;
  opacity: number;
}

export const REMOVE_BRUSH: RemoveBrush = { kind: SPOT_DEFAULTS.kind, size: SPOT_DEFAULTS.size, feather: SPOT_DEFAULTS.feather, opacity: SPOT_DEFAULTS.opacity };

/** Find dust's sensitivity when it is first turned on. */
export const DUST_START = 40;

const heading = 'px-3.5 pb-1.5 pt-3 text-xs font-semibold uppercase tracking-[0.04em] text-[#A19D97]';

/** The Remove tool's column (board 182): heal or clone, the brush, Find dust, and the spots on this photo. */
export function RemovePanel({
  brush,
  onBrush,
  spots,
  selected,
  onSelect,
  onSpotDraft,
  onCommit,
  onKind,
  onDelete,
  onClear,
  dust,
  onDust,
  onPasteMany,
  canPasteMany,
}: {
  brush: RemoveBrush;
  onBrush: (brush: RemoveBrush) => void;
  spots: readonly Spot[];
  selected: string | null;
  onSelect: (id: string | null) => void;
  /** The chosen spot, changed while a slider moves. */
  onSpotDraft: (spot: Spot) => void;
  onCommit: () => void;
  onKind: (kind: SpotKind) => void;
  onDelete: (id: string) => void;
  onClear: () => void;
  /** Find dust's sensitivity, or null while it is off. */
  dust: number | null;
  onDust: (dust: number | null) => void;
  onPasteMany: () => void;
  canPasteMany: boolean;
}) {
  const spot = spots.find((s) => s.id === selected) ?? null;
  const shown = spot ?? brush;
  const change = (patch: Partial<RemoveBrush>) => {
    onBrush({ ...brush, ...patch });
    if (spot) onSpotDraft({ ...spot, ...patch });
  };

  return (
    <aside aria-label="Remove" className="flex w-[320px] shrink-0 flex-col overflow-y-auto border-l border-[#303030] bg-[#212121]">
      <div className="flex items-center gap-2 px-3.5 pb-1 pt-3">
        <h2 className="flex-1 text-sm font-semibold">Remove</h2>
        <div role="radiogroup" aria-label="How a spot is filled" className="flex gap-0.5 rounded-[8px] bg-[#2A2A2A] p-0.5">
          {(['heal', 'clone'] as const).map((kind) => (
            <button
              key={kind}
              type="button"
              role="radio"
              aria-checked={shown.kind === kind}
              onClick={() => onKind(kind)}
              className={cn(
                'h-6 rounded-[6px] px-2.5 text-xs font-semibold',
                shown.kind === kind ? 'bg-[#ECEAE7] text-[#161616]' : 'text-[#C9C5BF] hover:text-[#ECEAE7]',
                FOCUS,
              )}
            >
              {kind === 'heal' ? 'Heal' : 'Clone'}
            </button>
          ))}
        </div>
      </div>
      <p className="px-3.5 pb-2 text-xs leading-[17px] text-[#A19D97]">
        Paint over a spot. Heal blends in texture from nearby; Clone copies it exactly. Drag the dashed circle to pick a different source.
      </p>
      <div className="flex flex-col gap-1 px-3.5 pb-3">
        <SliderRow
          spec={{ key: 'remove-size', label: 'Size', min: 1, max: 100, step: 1 }}
          value={stepsFromSize(shown.size)}
          start={stepsFromSize(SPOT_DEFAULTS.size)}
          format={(v) => String(Math.round(v))}
          onDraft={(v) => change({ size: Number(sizeFromSteps(v).toFixed(5)) })}
          onCommit={onCommit}
        />
        <SliderRow
          spec={{ key: 'remove-feather', label: 'Feather', min: 0, max: 100, step: 1 }}
          value={shown.feather}
          start={SPOT_DEFAULTS.feather}
          format={(v) => String(Math.round(v))}
          onDraft={(feather) => change({ feather })}
          onCommit={onCommit}
        />
        <SliderRow
          spec={{ key: 'remove-opacity', label: 'Opacity', min: 1, max: 100, step: 1 }}
          value={shown.opacity}
          start={SPOT_DEFAULTS.opacity}
          format={(v) => String(Math.round(v))}
          onDraft={(opacity) => change({ opacity })}
          onCommit={onCommit}
        />
      </div>

      <section className="border-t border-[#303030] px-3.5 pb-3 pt-2.5">
        <div className="flex items-center gap-2.5">
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-semibold">Find dust</div>
            <div className="text-xs text-[#A19D97]">Show spots as black and white</div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={dust !== null}
            aria-label="Find dust"
            onClick={() => onDust(dust === null ? DUST_START : null)}
            className={cn('relative h-[18px] w-[30px] shrink-0 rounded-full', dust !== null ? 'bg-[#E09A6A]' : 'bg-[#3B3B3B]', FOCUS)}
          >
            <span className={cn('absolute top-0.5 size-3.5 rounded-full bg-white transition-[left]', dust !== null ? 'left-[14px]' : 'left-0.5')} />
          </button>
        </div>
        {dust !== null && (
          <div className="pt-1.5">
            <SliderRow
              spec={{ key: 'remove-dust', label: 'Threshold', min: 0, max: 100, step: 1 }}
              value={dust}
              start={DUST_START}
              format={(v) => String(Math.round(v))}
              onDraft={onDust}
              onCommit={() => {}}
            />
            <p className="pt-1 text-xs leading-[17px] text-[#A19D97]">Sensor dust shows up as rings in the sky. Click each one.</p>
          </div>
        )}
      </section>

      <section className="border-t border-[#303030] pb-2">
        <div className="flex items-center pr-2">
          <h3 className={cn(heading, 'flex-1')}>On this photo</h3>
          {spots.length > 1 && (
            <button type="button" onClick={onClear} className={cn('mt-1.5 rounded px-1.5 text-xs text-[#A19D97] hover:text-[#ECEAE7]', FOCUS)}>
              Remove all
            </button>
          )}
        </div>
        {spots.length === 0 ? (
          <p className="px-3.5 pb-1 text-xs leading-[17px] text-[#A19D97]">None yet. Click a spot on the photo, or paint over a stray thing.</p>
        ) : (
          <ul className="flex max-h-[260px] flex-col gap-0.5 overflow-y-auto">
            {spots.map((s, i) => {
              const on = s.id === selected;
              return (
                <li key={s.id} className={cn('group mx-2 flex items-center gap-1 rounded-[7px] pr-1', on ? 'bg-[#2A2A2A]' : 'hover:bg-[#242424]')}>
                  <button
                    type="button"
                    aria-current={on ? 'true' : undefined}
                    onClick={() => onSelect(on ? null : s.id)}
                    className={cn('flex min-h-[28px] min-w-0 flex-1 items-center rounded px-2 text-left', on ? 'font-semibold text-[#ECEAE7]' : 'text-[#C9C5BF]', FOCUS)}
                  >
                    <span className="truncate">{spotName(spots, i).split(' · ')[0]}</span>
                    <span className="ml-auto pl-2 text-xs font-normal text-[#A19D97]">{s.kind === 'heal' ? 'Heal' : 'Clone'}</span>
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete ${spotName(spots, i)}`}
                    title="Delete (Del)"
                    onClick={() => onDelete(s.id)}
                    className={cn('grid size-6 place-items-center rounded text-[#A19D97] opacity-0 hover:text-[#ECEAE7] focus-visible:opacity-100 group-hover:opacity-100', on && 'opacity-100', FOCUS)}
                  >
                    <Trash2 size={13} aria-hidden />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {spots.length > 0 && canPasteMany && (
          <div className="px-3.5 pt-2">
            <QuietButton onClick={onPasteMany} className="w-full">
              Paste these spots to other photos…
            </QuietButton>
          </div>
        )}
      </section>

      <section className="border-t border-[#303030] px-3.5 py-3 opacity-60">
        <div className="flex items-center gap-2">
          <span className="text-[13px] font-semibold">Remove a bigger thing</span>
          <span className="rounded bg-[#2A2A2A] px-1.5 py-px text-[9px] font-bold tracking-[0.04em] text-[#A19D97]">LATER</span>
        </div>
        <p className="pt-1 text-xs leading-[17px] text-[#A19D97]">
          Paint over a person or object and it is filled in from the scene. Comes after the first release.
        </p>
      </section>
    </aside>
  );
}
