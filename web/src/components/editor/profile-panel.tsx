'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Plus, X } from 'lucide-react';
import { MIN_PHOTOS } from '@/lib/photo-edit/camera-match';
import { CAMERA_LOOK, LOOKS, chosenLook, lookAmount, type LookSpec } from '@/lib/photo-edit/looks';
import type { CrsSettings } from '@/lib/photo-edit/recipe';
import { cn } from '@/lib/utils';
import type { CrsPatch } from './develop-panels';
import { FOCUS, SliderRow } from './edit-panels';

/** What the editor gives the Profile row besides the recipe. */
export interface ProfileUi {
  /** The photo is a RAW: Standard is its default, and Plain shows the sensor's colour. */
  raw: boolean;
  /** Camera Matching for this RAW's camera, when the Library has fitted it well enough. */
  camera?: { name: string; photos: number } | null;
  /** Profiles brought to this computer (the desktop app only): those that can draw this photo, how many there are in all, and bringing and removing them. */
  mine?: {
    looks: LookSpec[];
    all: number;
    importFiles: (files: readonly File[]) => Promise<string[]>;
    remove: (name: string) => Promise<void>;
    busy: boolean;
  };
  /** The photo drawn small with a look, for the browser; null before it has loaded. A new function when the edit changes. */
  drawThumb: (look: LookSpec) => ImageData | null;
  onChoose: (look: LookSpec) => void;
  /** Shows a look on the photo while the pointer is on it; null puts it back. */
  onHover: (look: LookSpec | null) => void;
}

const AMOUNT = { key: 'LookAmount', label: 'Amount', min: 0, max: 200, step: 1 };
/** The thumbnails' long edge, in pixels: three across the panel, sharp on a 2× screen. */
export const THUMB_EDGE = 112;

function dataUrl(image: ImageData): string {
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  canvas.getContext('2d')?.putImageData(image, 0, 0);
  return canvas.toDataURL('image/jpeg', 0.85);
}

/** A look's name as this photo reads it: Plain is "None" on a JPEG, whose camera already gave it a look. */
function nameOf(look: LookSpec, ui: Pick<ProfileUi, 'raw' | 'camera'>): { label: string; description: string } {
  const { raw, camera } = ui;
  if (look.id === 'plain' && !raw) return { label: 'None', description: 'The photo as its camera made it.' };
  // A JPEG keeps its camera's contrast: Flat only quietens its colour (looks.ts, lookTone).
  if (look.id === 'flat' && !raw) return { label: look.label, description: 'Quieter colour, a start for grading.' };
  if (look.id === 'camera') {
    return camera
      ? { label: look.label, description: `The ${camera.name}’s own colour and contrast, learnt from ${camera.photos} of your photos.` }
      : { label: look.label, description: 'This camera isn’t learnt on this computer yet, so it’s drawn with Standard.' };
  }
  return look;
}

/**
 * Profile, at the top of Edit: the look a photo starts from (looks.ts), from
 * a browser of the photo drawn with each, and how strongly.
 */
export function ProfileControls({
  crs,
  ui,
  onDraft,
  onCommit,
}: {
  crs: CrsSettings;
  ui: ProfileUi;
  onDraft: (patch: CrsPatch) => void;
  onCommit: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [problems, setProblems] = useState<string[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);
  const mine = ui.mine?.looks ?? [];
  const named = typeof crs.CameraProfile === 'string' ? crs.CameraProfile.trim().toLowerCase() : '';
  const chosen = (named && mine.find((look) => look.name.toLowerCase() === named)) || chosenLook(crs, ui.raw) || LOOKS.find((look) => look.id === 'plain')!;
  const amount = Math.round(lookAmount(crs) * 100);
  const { onHover, drawThumb } = ui;
  // Camera Matching first, for a RAW whose camera is learnt (or that already chose it).
  const own = ui.raw && (ui.camera || chosen.id === 'camera') ? [CAMERA_LOOK, ...LOOKS] : LOOKS;
  const offered = [...own, ...mine];

  // Thumbnails while the browser is open, drawn again a moment after the edit changes.
  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => {
      const next: Record<string, string> = {};
      for (const look of offered) {
        const image = drawThumb(look);
        if (image) next[look.name] = dataUrl(image);
      }
      setThumbs(next);
    }, 120);
    return () => window.clearTimeout(timer);
    // offered only changes with the photo, which makes a new drawThumb.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, drawThumb]);

  // Closing the browser, or the panel, takes any preview away.
  useEffect(() => {
    if (!open) onHover(null);
  }, [open, onHover]);
  useEffect(() => () => onHover(null), [onHover]);

  const choose = (look: LookSpec) => {
    onHover(null);
    if (look.name !== chosen.name) ui.onChoose(look);
    setOpen(false);
  };

  return (
    <div className="flex flex-col gap-1 px-3.5 pb-3">
      <div className="grid min-h-7 grid-cols-[88px_1fr] items-center gap-2">
        <span className="text-[#C9C5BF]">Profile</span>
        <button
          type="button"
          aria-expanded={open}
          aria-haspopup="listbox"
          onClick={() => setOpen((o) => !o)}
          title={nameOf(chosen, ui).description}
          className={cn(
            'flex h-7 items-center justify-between gap-2 rounded-md bg-white/[0.06] px-2.5 text-left font-medium text-[#ECEAE7] hover:bg-white/[0.1]',
            FOCUS,
          )}
        >
          <span className="truncate">{nameOf(chosen, ui).label}</span>
          <ChevronDown size={14} aria-hidden className={cn('shrink-0 text-[#A19D97] transition-transform', open && 'rotate-180')} />
        </button>
      </div>
      {open && (
        <div
          role="listbox"
          aria-label="Profiles"
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.stopPropagation();
              setOpen(false);
            }
          }}
          onMouseLeave={() => onHover(null)}
          className="grid grid-cols-3 gap-1.5 pb-1 pt-1.5"
        >
          {own.map((look) => tile(look))}
          {ui.mine && (
            <div className="col-span-3 mt-1.5 flex items-center justify-between gap-2 px-0.5">
              <span className="text-[11px] font-medium text-[#A19D97]">Yours</span>
              <button
                type="button"
                disabled={ui.mine.busy}
                onClick={() => fileInput.current?.click()}
                title="Bring in .cube looks, or .dcp camera profiles you made"
                className={cn('flex h-6 items-center gap-1 rounded-md px-1.5 text-[11px] font-medium text-[#ECEAE7] hover:bg-white/[0.08] disabled:opacity-50', FOCUS)}
              >
                <Plus size={12} aria-hidden />
                {ui.mine.busy ? 'Bringing in…' : 'Import'}
              </button>
              <input
                ref={fileInput}
                type="file"
                accept=".cube,.dcp"
                multiple
                hidden
                onChange={(event) => {
                  const files = [...(event.target.files ?? [])];
                  event.target.value = '';
                  if (files.length) void ui.mine?.importFiles(files).then(setProblems);
                }}
              />
            </div>
          )}
          {mine.map((look) => tile(look))}
          {ui.mine && mine.length === 0 && (
            <p className="col-span-3 px-0.5 text-[11px] leading-snug text-[#A19D97]">
              {ui.mine.all > 0
                ? 'None of your profiles is for this photo: a .dcp draws only RAWs from its own camera.'
                : 'Bring in a .cube look, or a .dcp camera profile you made, to use it here.'}
            </p>
          )}
          {problems.map((problem) => (
            <p key={problem} role="alert" className="col-span-3 px-0.5 text-[11px] leading-snug text-[#E8A08A]">
              {problem}
            </p>
          ))}
          {ui.raw && !ui.camera && (
            <p className="col-span-3 px-0.5 pt-1 text-[11px] leading-snug text-[#A19D97]">
              Camera Matching appears here once the Library has learnt this camera from {MIN_PHOTOS} or more of its RAWs.
            </p>
          )}
        </div>
      )}
      {chosen.id !== 'plain' && (
        <SliderRow
          spec={AMOUNT}
          value={amount}
          start={100}
          format={(value) => `${Math.round(value)}`}
          onDraft={(value) => onDraft({ LookAmount: value === 100 ? undefined : value / 100 })}
          onCommit={onCommit}
        />
      )}
    </div>
  );

  function tile(look: LookSpec) {
    const on = look.name === chosen.name;
    const { label, description } = nameOf(look, ui);
    const thumb = thumbs[look.name];
    return (
      <div key={look.name} className="group/tile relative">
        <button
          type="button"
          role="option"
          aria-selected={on}
          title={description}
          onClick={() => choose(look)}
          onMouseEnter={() => onHover(look)}
          onFocus={() => onHover(look)}
          onBlur={() => onHover(null)}
          className={cn(
            'group flex w-full flex-col gap-1 rounded-md p-1 text-left',
            on ? 'bg-[#2A2A2A] ring-1 ring-[#E09A6A]/70' : 'hover:bg-[#262626]',
            FOCUS,
          )}
        >
          <span className="relative flex aspect-[4/3] w-full items-center justify-center overflow-hidden rounded-[4px] bg-black/40">
            {thumb ? (
              // eslint-disable-next-line @next/next/no-img-element -- a data URL drawn here, nothing to optimise
              <img src={thumb} alt="" className="size-full object-cover" draggable={false} />
            ) : (
              <span className="size-full animate-pulse bg-white/[0.04]" />
            )}
            {on && (
              <span className="absolute right-1 top-1 flex size-4 items-center justify-center rounded-full bg-[#E09A6A] text-[#1A1A1A]">
                <Check size={11} strokeWidth={3} aria-hidden />
              </span>
            )}
          </span>
          <span className={cn('truncate px-0.5 text-[11px]', on ? 'font-semibold text-[#ECEAE7]' : 'text-[#C9C5BF]')}>{label}</span>
        </button>
        {look.id === 'user' && ui.mine && (
          <button
            type="button"
            aria-label={`Remove ${look.name} from this computer`}
            title="Remove from this computer. Edits that use it keep its name, and draw it again if it's brought back."
            onClick={() => void ui.mine?.remove(look.name)}
            className={cn(
              'absolute left-2 top-2 flex size-4 items-center justify-center rounded-full bg-black/70 text-[#ECEAE7] opacity-0 hover:bg-black group-hover/tile:opacity-100 focus-visible:opacity-100',
              FOCUS,
            )}
          >
            <X size={10} strokeWidth={3} aria-hidden />
          </button>
        )}
      </div>
    );
  }
}
