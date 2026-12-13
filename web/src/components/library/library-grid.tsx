'use client';

/**
 * The Library's grid: every photo in the source, drawn a screenful at a time,
 * so 12,000 of them scroll as easily as 50.
 */
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { Flag, Heart, ImageOff, RefreshCw, SlidersHorizontal, Smartphone, Star, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { LibraryPhoto } from '@/lib/library/types';
import { thumbUrl } from './library-api';

export const LABEL_COLOURS: Record<string, string> = {
  Red: '#D9534F', Yellow: '#E8C36A', Green: '#7DA55C', Blue: '#5B8BD9', Purple: '#9B6BD9',
};

const GAP = 2;
const PAD = 10;

export function cellSize(thumb: number) {
  const width = thumb + 12;
  const height = Math.round(thumb / 1.5) + 12 + 4 + 14;
  return { width, height };
}

export function LibraryGrid({
  photos,
  currentId,
  selected,
  thumb,
  onPick,
  onOpen,
  onShowing,
  onColumns,
}: {
  photos: LibraryPhoto[];
  currentId: number | null;
  selected: Set<number>;
  /** The thumbnail's width in CSS pixels. */
  thumb: number;
  onPick: (id: number, event: MouseEvent) => void;
  onOpen: (id: number) => void;
  onShowing: (ids: number[]) => void;
  /** How many photos a row holds, for the up and down keys. */
  onColumns: (columns: number) => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ width: 0, height: 0 });
  const [scrollTop, setScrollTop] = useState(0);
  const cell = cellSize(thumb);
  const columns = Math.max(1, Math.floor((box.width - PAD * 2 + GAP) / (cell.width + GAP)));
  const rowHeight = cell.height + GAP;
  const rows = Math.ceil(photos.length / columns);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const measure = () => setBox({ width: el.clientWidth, height: el.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => onColumns(columns), [columns, onColumns]);

  const firstRow = Math.max(0, Math.floor((scrollTop - PAD) / rowHeight) - 2);
  const lastRow = Math.min(rows, Math.ceil((scrollTop + box.height) / rowHeight) + 2);
  const shown = useMemo(
    () => photos.slice(firstRow * columns, lastRow * columns),
    [photos, firstRow, lastRow, columns],
  );

  // The thumbnails on screen are made first.
  useEffect(() => {
    const t = setTimeout(() => onShowing(shown.map((p) => p.id)), 150);
    return () => clearTimeout(t);
  }, [shown, onShowing]);

  // Keep the current photo in view as the keys move it.
  const currentIndex = useMemo(() => photos.findIndex((p) => p.id === currentId), [photos, currentId]);
  useEffect(() => {
    const el = scroller.current;
    if (!el || currentIndex < 0) return;
    const top = PAD + Math.floor(currentIndex / columns) * rowHeight;
    if (top < el.scrollTop) el.scrollTop = top - PAD;
    else if (top + rowHeight > el.scrollTop + el.clientHeight) el.scrollTop = top + rowHeight - el.clientHeight + PAD;
  }, [currentIndex, columns, rowHeight]);

  return (
    <div
      ref={scroller}
      className="relative min-h-0 flex-1 overflow-y-auto"
      onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
      role="grid"
      aria-label="Photos"
      aria-rowcount={rows}
    >
      <div style={{ height: rows * rowHeight + PAD * 2 }} />
      <div
        className="absolute left-0 right-0 flex flex-wrap content-start"
        style={{ top: PAD + firstRow * rowHeight, paddingLeft: PAD, paddingRight: PAD, gap: GAP }}
      >
        {shown.map((p) => (
          <Cell
            key={p.id}
            photo={p}
            thumb={thumb}
            current={p.id === currentId}
            selected={selected.has(p.id)}
            onPick={onPick}
            onOpen={onOpen}
          />
        ))}
      </div>
    </div>
  );
}

const Cell = memo(function Cell({
  photo: p,
  thumb,
  current,
  selected,
  onPick,
  onOpen,
}: {
  photo: LibraryPhoto;
  thumb: number;
  current: boolean;
  selected: boolean;
  onPick: (id: number, event: MouseEvent) => void;
  onOpen: (id: number) => void;
}) {
  const { width } = cellSize(thumb);
  const height = Math.round(thumb / 1.5);
  const status = [
    p.flag === 1 && 'picked', p.flag === -1 && 'rejected', p.rating && `${p.rating} stars`, p.label && `${p.label} label`, p.edited && 'edited',
    p.client && 'picked by the client', p.changed && 'changed since it was sent', p.phone === 2 && 'edited on your phone',
  ]
    .filter(Boolean).join(', ');
  return (
    <div
      role="gridcell"
      aria-selected={selected}
      aria-label={`${p.name}${status ? `, ${status}` : ''}`}
      onMouseDown={(e) => onPick(p.id, e)}
      onDoubleClick={() => onOpen(p.id)}
      className={cn('flex cursor-default select-none flex-col gap-1 rounded-md p-1.5', (selected || current) && 'bg-[#262626]')}
      style={{ width }}
    >
      <div
        className={cn(
          'relative flex items-center justify-center overflow-hidden rounded-[3px] bg-[#1F1F1F]',
          current ? 'shadow-[0_0_0_2px_#E09A6A]' : selected ? 'shadow-[0_0_0_2px_#ECEAE7]' : 'shadow-[0_0_0_1px_rgba(255,255,255,.06)]',
        )}
        style={{ width: thumb, height }}
      >
        {p.thumb ? (
          // eslint-disable-next-line @next/next/no-img-element -- local thumbnails from the app's own server
          <img
            src={thumbUrl(p)}
            alt=""
            draggable={false}
            decoding="async"
            className={cn('max-h-full max-w-full object-contain', p.flag === -1 && 'opacity-30')}
          />
        ) : p.pw ? (
          <span className="size-full animate-pulse bg-[#262626]" aria-hidden />
        ) : (
          <span className="flex flex-col items-center gap-1 text-[10px] text-[#A19D97]" title="This file has no preview inside it">
            <ImageOff size={16} aria-hidden />
            No preview
          </span>
        )}
        {p.flag === 1 && (
          <span className="absolute left-1 top-1 grid size-[18px] place-items-center rounded-full bg-[#ECEAE7]">
            <Flag size={10} strokeWidth={2.8} className="text-[#161616]" aria-hidden />
          </span>
        )}
        {p.flag === -1 && (
          <span className="absolute left-1 top-1 grid size-[18px] place-items-center rounded-full bg-black/70">
            <X size={11} strokeWidth={2.8} className="text-white" aria-hidden />
          </span>
        )}
        {p.label && (
          <span className="absolute bottom-1 left-1 size-2.5 rounded-[2px]" style={{ background: LABEL_COLOURS[p.label] }} aria-hidden />
        )}
        {p.edited && (
          <span className="absolute bottom-1 right-1 grid size-[16px] place-items-center rounded-[3px] bg-black/60" title="Edited">
            <SlidersHorizontal size={10} strokeWidth={2.4} className="text-white" aria-hidden />
          </span>
        )}
        {(p.client || p.changed || p.phone === 2) && (
          <span className="absolute right-1 top-1 flex gap-1">
            {p.phone === 2 && (
              <span className="grid size-[18px] place-items-center rounded-full bg-black/70" title="Edited on your phone">
                <Smartphone size={10} strokeWidth={2.6} className="text-[#E09A6A]" aria-hidden />
              </span>
            )}
            {p.changed && (
              <span className="grid size-[18px] place-items-center rounded-full bg-black/70" title="Edited since it was sent">
                <RefreshCw size={10} strokeWidth={2.6} className="text-[#E09A6A]" aria-hidden />
              </span>
            )}
            {p.client && (
              <span className="grid size-[18px] place-items-center rounded-full bg-black/70" title="The client picked this">
                <Heart size={10} strokeWidth={2.6} className="text-[#D95B6B]" fill="#D95B6B" aria-hidden />
              </span>
            )}
          </span>
        )}
      </div>
      <div className="flex min-h-[14px] items-center gap-1.5 text-[11px] text-[#A19D97]">
        <span className="min-w-0 flex-1 truncate">{p.name}</span>
        <Stars n={p.rating} />
      </div>
    </div>
  );
});

export function Stars({ n, size = 10 }: { n: number; size?: number }) {
  if (!n) return null;
  return (
    <span className="flex gap-px" aria-hidden>
      {Array.from({ length: n }, (_, i) => (
        <Star key={i} size={size} className="fill-[#E8C36A] text-[#E8C36A]" strokeWidth={1} />
      ))}
    </span>
  );
}
