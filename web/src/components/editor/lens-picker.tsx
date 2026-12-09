'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Search, X } from 'lucide-react';
import {
  focalRange,
  isZoom,
  lensFits,
  lensKey,
  lensName,
  searchLenses,
  type CameraDetails,
  type CameraRow,
  type LensRow,
  type LensTable,
} from '@/lib/photo-edit/lens';
import { cn } from '@/lib/utils';
import { FOCUS, QuietButton } from './edit-panels';

/**
 * "Which lens took this?" (board 196): for a photo that does not say, or to
 * choose another lens than the one it names. The list fits the photo's
 * camera first, its own mount, then lenses that fit with an adapter.
 */
export function LensPicker({
  table,
  camera,
  details,
  current,
  remembers,
  onUse,
  onClose,
}: {
  table: LensTable;
  camera: CameraRow | null;
  details: CameraDetails | null;
  /** The lens in use now, as lensKey writes it. */
  current: string | null;
  /** The choice will be kept for the camera's other photos that name no lens. */
  remembers: boolean;
  onUse: (lens: LensRow, focal: number | null) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const found = useMemo(() => searchLenses(table, camera, query, query.trim() ? 80 : 40), [table, camera, query]);
  const [chosen, setChosen] = useState<string | null>(current);
  const chosenLens = found.find((lens) => lensKey(lens) === chosen) ?? (chosen ? table.lenses.find((lens) => lensKey(lens) === chosen) ?? null : null);
  const photoFocal = details?.focal && details.focal > 0 ? details.focal : null;
  const startLens = current ? table.lenses.find((lens) => lensKey(lens) === current) ?? null : null;
  const [range, setRange] = useState<[number, number]>(() => (startLens ? focalRange(startLens) : [0, 0]));
  const [focalText, setFocalText] = useState(() => (startLens && isZoom(startLens) && !photoFocal ? String(focalRange(startLens)[0]) : ''));
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handle = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handle, true);
    return () => window.removeEventListener('keydown', handle, true);
  }, [onClose]);

  const pick = (lens: LensRow) => {
    setChosen(lensKey(lens));
    const next = focalRange(lens);
    setRange(next);
    setFocalText(isZoom(lens) && !photoFocal ? String(next[0]) : '');
  };

  const zoomUnsaid = !!chosenLens && isZoom(chosenLens) && !photoFocal;
  const focal = zoomUnsaid ? Number(focalText) : null;
  const focalOk = !zoomUnsaid || (Number.isFinite(focal) && focal! >= range[0] && focal! <= range[1]);
  const ready = !!chosenLens && focalOk;

  const move = (step: number) => {
    if (!found.length) return;
    const at = found.findIndex((lens) => lensKey(lens) === chosen);
    const next = found[Math.min(found.length - 1, Math.max(0, at < 0 ? 0 : at + step))];
    pick(next);
    listRef.current?.querySelector<HTMLElement>(`[data-lens="${CSS.escape(lensKey(next))}"]`)?.scrollIntoView({ block: 'nearest' });
  };

  const fitsOwn = (lens: LensRow) => !!camera && lensFits(table, camera, lens, { adapted: false });
  const fitsAdapted = (lens: LensRow) => !!camera && !fitsOwn(lens) && lensFits(table, camera, lens);
  const sections: { title: string; lenses: LensRow[] }[] = camera
    ? [
        { title: 'Fits this camera', lenses: found.filter(fitsOwn) },
        { title: 'Fits this camera with an adapter', lenses: found.filter(fitsAdapted) },
        { title: 'Other lenses', lenses: found.filter((lens) => !fitsOwn(lens) && !fitsAdapted(lens)) },
      ]
    : [{ title: 'Lenses', lenses: found }];

  return (
    <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/55 px-4 py-7">
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="lens-picker-title"
        onSubmit={(event) => {
          event.preventDefault();
          if (ready && chosenLens) onUse(chosenLens, zoomUnsaid ? focal : null);
        }}
        className="flex max-h-full w-full max-w-[420px] flex-col rounded-[12px] bg-[#262321] shadow-[0_0_0_1px_#3A3431,0_18px_48px_rgba(0,0,0,0.6)]"
      >
        <div className="flex items-center gap-2 px-4 pb-2 pt-3.5">
          <h2 id="lens-picker-title" className="flex-1 text-[15px] font-semibold">Which lens took this?</h2>
          <button type="button" aria-label="Close" onClick={onClose} className={cn('grid size-[26px] place-items-center rounded-[7px] text-[#C9C5BF] hover:bg-[#2F2B28]', FOCUS)}>
            <X size={15} />
          </button>
        </div>
        <p className="px-4 pb-2.5 text-xs leading-[17px] text-[#A19D97]">
          {remembers
            ? 'This photo doesn’t say. Old manual lenses and lenses on an adapter often don’t. Your choice is kept for every photo from this camera that doesn’t say either.'
            : 'Choose another lens for this photo. The photo’s own details stay as they are.'}
        </p>
        <div className="px-4 pb-2">
          <label className="flex h-8 items-center gap-2 rounded-lg bg-[#1C1A18] px-2.5 ring-1 ring-[#3A3431] focus-within:ring-[#E09A6A]">
            <Search size={14} className="text-[#A19D97]" aria-hidden />
            <span className="sr-only">Search lenses</span>
            <input
              autoFocus
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'ArrowDown') {
                  event.preventDefault();
                  move(1);
                } else if (event.key === 'ArrowUp') {
                  event.preventDefault();
                  move(-1);
                }
              }}
              placeholder="Lens name, as helios 44 or 24-70"
              className="h-full flex-1 bg-transparent text-[13px] text-[#ECEAE7] outline-none placeholder:text-[#6F6B66]"
            />
          </label>
        </div>
        <div ref={listRef} role="listbox" aria-label="Lenses" className="flex max-h-[300px] min-h-[120px] flex-col overflow-y-auto px-1.5 pb-1">
          {found.length === 0 && <p className="px-2.5 py-3 text-[13px] text-[#A19D97]">No lens by that name in the list.</p>}
          {sections
            .filter((section) => section.lenses.length)
            .map((section) => (
              <div key={section.title} className="contents">
                <div className="px-2.5 pb-0.5 pt-2 text-[11px] font-semibold uppercase tracking-[0.04em] text-[#A19D97]">{section.title}</div>
                {section.lenses.map((lens) => {
                  const key = lensKey(lens);
                  const on = key === chosen;
                  return (
                    <button
                      key={key}
                      type="button"
                      role="option"
                      aria-selected={on}
                      data-lens={key}
                      onClick={() => pick(lens)}
                      onDoubleClick={() => {
                        pick(lens);
                        if (!isZoom(lens) || photoFocal) onUse(lens, null);
                      }}
                      className={cn('flex min-h-10 items-center gap-2.5 rounded-[7px] px-2.5 py-1 text-left', on ? 'bg-[#2F2B28]' : 'hover:bg-[#2B2725]', FOCUS)}
                    >
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className={cn('truncate', on ? 'font-semibold text-[#ECEAE7]' : 'font-medium text-[#C9C5BF]')}>{lensName(lens)}</span>
                        <span className="truncate text-xs text-[#A19D97]">
                          {lens[2].join(', ')}
                          {lens[3] > 1.05 ? ` · measured on a ${lens[3].toFixed(1)}× sensor` : ''}
                        </span>
                      </span>
                      {on && <Check size={15} className="text-[#E09A6A]" aria-hidden />}
                    </button>
                  );
                })}
              </div>
            ))}
        </div>
        {chosenLens && (
          <div className="flex items-center gap-2 px-4 pb-2 pt-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-[0.04em] text-[#A19D97]">Focal length</span>
            {zoomUnsaid ? (
              <>
                <input
                  aria-label="Focal length it was set to, in millimetres"
                  inputMode="decimal"
                  value={focalText}
                  onChange={(event) => setFocalText(event.target.value.replace(/[^0-9.]/g, ''))}
                  className={cn('h-7 w-16 rounded-[7px] bg-[#2F2B28] px-2 tabular-nums text-[#ECEAE7] outline-none focus:ring-2', focalOk ? 'focus:ring-[#E09A6A]/70' : 'ring-2 ring-[#D9534F]')}
                />
                <span className="text-xs text-[#A19D97]">
                  mm, {range[0]}–{range[1]}
                </span>
              </>
            ) : (
              <span className="text-xs text-[#A19D97]">
                {isZoom(chosenLens) ? `${photoFocal} mm, from the photo` : `${range[0] || range[1]} mm, a fixed lens`}
              </span>
            )}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2 border-t border-[#3A3431] px-4 pb-3.5 pt-2.5">
          <span className="min-w-[160px] flex-1 text-xs leading-[17px] text-[#A19D97]">
            Not listed? Leave it off and use the sliders by hand. Lens data from the{' '}
            <a href="https://lensfun.github.io" target="_blank" rel="noreferrer" className="text-[#E09A6A] hover:text-[#F0B48A]">
              Lensfun project
            </a>
            .
          </span>
          <QuietButton onClick={onClose}>Cancel</QuietButton>
          <button
            type="submit"
            disabled={!ready}
            className={cn('inline-flex h-7 items-center rounded-[7px] bg-[#A85D35] px-3 text-[13px] font-semibold text-white hover:bg-[#B86A40] disabled:pointer-events-none disabled:opacity-35', FOCUS)}
          >
            Use this lens
          </button>
        </div>
      </form>
    </div>
  );
}
