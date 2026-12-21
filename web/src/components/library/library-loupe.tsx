'use client';

/**
 * One photo at a time (the loupe), two side by side (compare), and the strip
 * of neighbours under both. All of it shows each RAW's embedded preview, read
 * straight out of the file, so the next photo is there as soon as a key moves
 * to it; the next two are fetched ahead. A photo with an edit has the edit
 * drawn on a moment later (edited-previews.ts).
 */
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Flag, ImageOff, Search, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { LibraryPhoto } from '@/lib/library/types';
import { exposureText, sizeText, takenText } from '@/lib/library/view';
import { useEditedPreview } from './edited-previews';
import { previewUrl, thumbUrl } from './library-api';
import styles from './library.module.css';

/** Starts the next photos' previews downloading, so moving to them is instant. */
export function usePrefetch(photos: LibraryPhoto[]) {
  const key = photos.map((p) => p.id).join(',');
  useEffect(() => {
    const images = photos.filter((p) => p.pw).map((p) => {
      const img = new Image();
      img.decoding = 'async';
      img.src = previewUrl(p);
      return img;
    });
    return () => images.forEach((img) => { img.src = ''; });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- by id, not by object identity
  }, [key]);
}

export interface Zoom {
  on: boolean;
  /** Where to centre, as a share of the photo's width and height. */
  x: number;
  y: number;
}

export const NO_ZOOM: Zoom = { on: false, x: 0.5, y: 0.5 };

/**
 * A photo fitted to its space or, zoomed, at 100% of the preview's pixels,
 * dragged to look around. `scroll` and `onScroll` let compare move two together.
 */
export function PhotoView({
  photo,
  zoom,
  onZoom,
  scroll,
  onScroll,
  className,
}: {
  photo: LibraryPhoto;
  zoom: Zoom;
  onZoom: (zoom: Zoom) => void;
  scroll?: { x: number; y: number } | null;
  onScroll?: (at: { x: number; y: number }) => void;
  className?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; left: number; top: number; moved: boolean } | null>(null);
  // Which photo would not load: moving to another one clears it by itself.
  const [failedId, setFailedId] = useState<number | null>(null);
  const failed = failedId === photo.id;
  const { preview: edited, drawing } = useEditedPreview(photo, zoom.on);
  // The picture's size at 100%: the edit's, cropped and turned, once it is drawn.
  const fullWidth = edited?.width ?? photo.pw ?? 0;
  const fullHeight = edited?.height ?? photo.ph ?? photo.pw ?? 0;
  // While the edit is drawn, the grid's small thumbnail with the edit on, so
  // the photo never shows unedited first; zoomed in, the sharp plain preview.
  const placeholder = !edited && drawing && !zoom.on && photo.et != null;
  const src = edited?.url ?? (placeholder ? thumbUrl(photo) : previewUrl(photo));

  // On zooming in, centre on where was clicked (or the middle).
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !zoom.on) return;
    el.scrollLeft = zoom.x * el.scrollWidth - el.clientWidth / 2;
    el.scrollTop = zoom.y * el.scrollHeight - el.clientHeight / 2;
  }, [zoom, photo.id, fullWidth, fullHeight]);

  // Compare: the other side moved.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !zoom.on || !scroll) return;
    el.scrollLeft = scroll.x * (el.scrollWidth - el.clientWidth);
    el.scrollTop = scroll.y * (el.scrollHeight - el.clientHeight);
  }, [scroll, zoom.on]);

  // Ctrl + wheel, as in the editor: up zooms in on the pointer, down goes
  // back out. Added by hand, not as onWheel: React's wheel handlers are
  // passive and cannot stop the window zooming the whole app instead.
  const zoomNow = useRef({ zoom, onZoom });
  useLayoutEffect(() => {
    zoomNow.current = { zoom, onZoom };
  });
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const { zoom: now, onZoom: set } = zoomNow.current;
      if (e.deltaY > 0 && now.on) set(NO_ZOOM);
      else if (e.deltaY < 0 && !now.on) {
        const img = el.querySelector('img');
        if (!img) return;
        const r = img.getBoundingClientRect();
        const at = (v: number) => Math.min(1, Math.max(0, v));
        set({ on: true, x: at((e.clientX - r.left) / r.width), y: at((e.clientY - r.top) / r.height) });
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [photo.id, photo.pw, failed]);

  // The drive is out: cull on from the small preview the catalog keeps.
  if (failed && photo.thumb) {
    return (
      <div className={cn('relative flex items-center justify-center overflow-hidden p-4', className)}>
        {/* eslint-disable-next-line @next/next/no-img-element -- a local file, not an optimisable asset */}
        <img src={thumbUrl(photo)} alt={photo.name} className="max-h-full max-w-full object-contain" draggable={false} />
        <span className="absolute left-1/2 top-3 -translate-x-1/2 rounded-full bg-black/70 px-3 py-1.5 text-xs font-semibold text-white">
          Drive not connected · showing the small preview
        </span>
      </div>
    );
  }

  if (!photo.pw || failed) {
    return (
      <div className={cn('grid place-items-center text-center text-sm text-[#A19D97]', className)}>
        <span className="flex max-w-xs flex-col items-center gap-2">
          <ImageOff size={22} aria-hidden />
          {failed ? 'This photo’s drive isn’t connected, or the file has moved.' : 'This file has no preview inside it. It can still be edited and sent.'}
        </span>
      </div>
    );
  }

  const dpr = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1;
  const down = (e: ReactPointerEvent<HTMLDivElement>) => {
    const el = box.current;
    if (!el) return;
    drag.current = { x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop, moved: false };
    el.setPointerCapture(e.pointerId);
  };
  const move = (e: ReactPointerEvent<HTMLDivElement>) => {
    const el = box.current;
    const d = drag.current;
    if (!el || !d) return;
    if (Math.abs(e.clientX - d.x) + Math.abs(e.clientY - d.y) > 3) d.moved = true;
    if (!zoom.on) return;
    el.scrollLeft = d.left - (e.clientX - d.x);
    el.scrollTop = d.top - (e.clientY - d.y);
  };
  const up = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    drag.current = null;
    if (!d || d.moved) return;
    // A click without a drag zooms in on that point, or back out.
    const img = box.current?.querySelector('img');
    if (zoom.on || !img) return onZoom(NO_ZOOM);
    const r = img.getBoundingClientRect();
    onZoom({ on: true, x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height });
  };

  return (
    <div
      ref={box}
      className={cn(
        'relative min-h-0 min-w-0 select-none',
        zoom.on ? 'cursor-grab overflow-auto active:cursor-grabbing' : 'flex cursor-zoom-in items-center justify-center overflow-hidden',
        className,
      )}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onScroll={(e) => {
        const el = e.currentTarget;
        if (!zoom.on || !onScroll || drag.current === null) return;
        onScroll({
          x: el.scrollLeft / Math.max(1, el.scrollWidth - el.clientWidth),
          y: el.scrollTop / Math.max(1, el.scrollHeight - el.clientHeight),
        });
      }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- the RAW's own preview, from the app's local server */}
      <img
        key={photo.id}
        src={src}
        alt={photo.name}
        draggable={false}
        onError={() => src === previewUrl(photo) && setFailedId(photo.id)}
        className={cn(
          zoom.on ? 'max-w-none' : placeholder ? 'size-full object-contain' : 'max-h-full max-w-full object-contain',
          photo.flag === -1 && !zoom.on && 'opacity-60',
        )}
        style={zoom.on ? { width: fullWidth / dpr, height: fullHeight / dpr } : undefined}
      />
    </div>
  );
}

export function Pill({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <span className={cn('inline-flex h-[22px] items-center gap-1 whitespace-nowrap rounded-full bg-black/60 px-2 text-[11px] font-semibold text-white', className)}>
      {children}
    </span>
  );
}

export function LibraryLoupe({
  photo,
  zoom,
  onZoom,
  flash,
  info = 'basic',
}: {
  photo: LibraryPhoto;
  zoom: Zoom;
  onZoom: (zoom: Zoom) => void;
  flash: { text: string; key: number } | null;
  /** I: the name and exposure, everything known about the photo, or nothing. */
  info?: 'basic' | 'full' | 'none';
}) {
  const exposure = exposureText(photo);
  // Some cameras keep only a small preview in the RAW (Sony: 1616 px): zooming
  // it is not the sensor's detail, so the hint does not promise a focus check.
  const small = photo.pw != null && Math.max(photo.pw, photo.ph ?? 0) < 3000;
  return (
    <div className="relative flex min-h-0 flex-1 p-4">
      <PhotoView photo={photo} zoom={zoom} onZoom={onZoom} className="flex-1" />
      {info === 'basic' && (
        <div className="pointer-events-none absolute left-7 top-7 flex gap-1.5">
          <Pill>{photo.name}</Pill>
          {exposure && <Pill>{exposure}</Pill>}
        </div>
      )}
      {info === 'full' && (
        <div className="pointer-events-none absolute left-7 top-7 flex max-w-[340px] flex-col gap-0.5 rounded-lg bg-black/65 px-3 py-2 text-xs leading-5 text-[#ECEAE7] backdrop-blur-sm">
          <span className="font-semibold">{photo.name}</span>
          {[takenText(photo.taken), photo.camera, photo.lens, exposure, sizeText(photo)].filter(Boolean).map((line) => (
            <span key={line} className="truncate text-[#C9C5BF]">{line}</span>
          ))}
        </div>
      )}
      <div className="pointer-events-none absolute right-7 top-7">
        <Pill>
          <Search size={11} strokeWidth={2.6} aria-hidden />
          {zoom.on
            ? small ? `100% of the ${photo.pw} px preview · Z to fit` : 'Z to fit'
            : small ? 'Z · zoom (this file has a small preview)' : 'Z · check focus at 100%'}
        </Pill>
      </div>
      {flash && <Flash key={flash.key} text={flash.text} />}
    </div>
  );
}

/** "Picked · next photo": what a key just did, for a moment. */
export function Flash({ text }: { text: string }) {
  return (
    <div
      role="status"
      className={cn('pointer-events-none absolute left-1/2 top-[46%] flex -translate-x-1/2 -translate-y-1/2 items-center gap-2 rounded-full bg-black/70 px-4 py-2.5 text-[15px] font-semibold text-white', styles.flash)}
    >
      {text.startsWith('Picked') ? <Flag size={16} strokeWidth={2.6} aria-hidden /> : text.startsWith('Rejected') ? <X size={16} strokeWidth={2.6} aria-hidden /> : null}
      {text}
    </div>
  );
}

export function LibraryCompare({
  keeper,
  candidate,
  zoom,
  onZoom,
  onPick,
  onReject,
}: {
  keeper: LibraryPhoto;
  candidate: LibraryPhoto | null;
  zoom: Zoom;
  onZoom: (zoom: Zoom) => void;
  onPick: (photo: LibraryPhoto) => void;
  onReject: (photo: LibraryPhoto) => void;
}) {
  const [scroll, setScroll] = useState<{ side: 'a' | 'b'; x: number; y: number } | null>(null);
  const pane = (photo: LibraryPhoto, side: 'a' | 'b', label: string) => (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2">
      <div className={cn('relative flex min-h-0 flex-1 overflow-hidden rounded', side === 'a' ? 'shadow-[0_0_0_2px_#E09A6A]' : 'shadow-[0_0_0_1px_rgba(255,255,255,.06)]')}>
        <PhotoView
          photo={photo}
          zoom={zoom}
          onZoom={onZoom}
          className="flex-1"
          scroll={scroll && scroll.side !== side ? scroll : null}
          onScroll={(at) => setScroll({ side, ...at })}
        />
        <span className="pointer-events-none absolute left-2.5 top-2.5"><Pill>{label}</Pill></span>
      </div>
      <div className="flex items-center gap-1.5">
        <CullButton on={photo.flag === 1} onClick={() => onPick(photo)} label="Pick" icon={<Flag size={13} aria-hidden />} />
        <CullButton on={photo.flag === -1} onClick={() => onReject(photo)} label="Reject" icon={<X size={13} aria-hidden />} iconOnly />
        <span className="flex-1" />
        <span className="text-xs text-[#A19D97]">{exposureText(photo)}</span>
      </div>
    </div>
  );
  return (
    <div className="flex min-h-0 flex-1 gap-[18px] px-6 py-[18px]">
      {pane(keeper, 'a', `Keeper · ${keeper.name}`)}
      {candidate ? pane(candidate, 'b', candidate.name) : (
        <div className="grid flex-1 place-items-center text-sm text-[#A19D97]">This is the only frame in the burst.</div>
      )}
    </div>
  );
}

export function CullButton({
  on, onClick, label, icon, iconOnly = false,
}: { on: boolean; onClick: () => void; label: string; icon: React.ReactNode; iconOnly?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      aria-label={iconOnly ? label : undefined}
      title={iconOnly ? label : undefined}
      className={cn(
        'flex h-[26px] items-center gap-1.5 rounded-[7px] px-2.5 text-[13px] font-semibold',
        on ? 'bg-[#A85D35] text-white' : 'bg-[#2A2A2A] text-[#C9C5BF] hover:text-[#ECEAE7]',
      )}
    >
      {icon}
      {!iconOnly && label}
    </button>
  );
}

/** The neighbours under the loupe and compare. */
export function Filmstrip({
  photos,
  currentId,
  marked,
  onGo,
}: {
  photos: LibraryPhoto[];
  currentId: number;
  /** Compare's keeper, outlined too. */
  marked?: number | null;
  onGo: (id: number) => void;
}) {
  const strip = useRef<HTMLDivElement>(null);
  const index = photos.findIndex((p) => p.id === currentId);
  const from = Math.max(0, index - 40);
  const shown = photos.slice(from, index + 41);
  useLayoutEffect(() => {
    const el = strip.current?.querySelector<HTMLElement>('[aria-current="true"]');
    el?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [currentId]);
  return (
    <div ref={strip} className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-t border-[#303030] px-3.5 py-2.5 [scrollbar-width:thin]">
      {shown.map((p) => (
        <button
          key={p.id}
          type="button"
          aria-current={p.id === currentId}
          aria-label={p.name}
          onClick={() => onGo(p.id)}
          className={cn(
            'relative flex h-[52px] w-[78px] flex-none items-center justify-center overflow-hidden rounded-[3px] bg-[#1F1F1F]',
            p.id === currentId ? 'shadow-[0_0_0_2px_#E09A6A]' : p.id === marked ? 'shadow-[0_0_0_2px_#ECEAE7]' : 'shadow-[0_0_0_1px_rgba(255,255,255,.06)]',
            p.flag === -1 ? 'opacity-30' : p.id === currentId ? '' : 'opacity-80',
          )}
        >
          {p.thumb && (
            // eslint-disable-next-line @next/next/no-img-element -- local thumbnails
            <img src={thumbUrl(p)} alt="" draggable={false} className="max-h-full max-w-full object-contain" />
          )}
          {p.flag === 1 && (
            <span className="absolute left-[3px] top-[3px] grid size-3.5 place-items-center rounded-full bg-[#ECEAE7]">
              <Flag size={8} strokeWidth={3} className="text-[#161616]" aria-hidden />
            </span>
          )}
        </button>
      ))}
    </div>
  );
}
