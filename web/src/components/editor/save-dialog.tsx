'use client';

import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { FOCUS, QuietButton } from './edit-panels';

export type SaveWhere = 'album' | 'computer';

export interface SaveChoices {
  where: SaveWhere;
  /** Long edge in pixels, or null for full size. */
  longEdge: number | null;
  /** 60–100. */
  quality: number;
  keepDetails: boolean;
  /** Without the extension. */
  name: string;
}

const SIZES: { value: number | null; label: string }[] = [
  { value: null, label: 'Full' },
  { value: 4096, label: '4096 px' },
  { value: 2048, label: '2048 px' },
];

function scaled(size: { width: number; height: number }, longEdge: number | null) {
  const factor = longEdge ? Math.min(1, longEdge / Math.max(size.width, size.height)) : 1;
  return { width: Math.max(1, Math.round(size.width * factor)), height: Math.max(1, Math.round(size.height * factor)) };
}

export function SaveDialog({
  albumName,
  defaultName,
  size,
  saving,
  onSave,
  onClose,
}: {
  /** Null when the photo is not in an album the person can add to. */
  albumName: string | null;
  defaultName: string;
  size: { width: number; height: number };
  saving: boolean;
  onSave: (choices: SaveChoices) => void;
  onClose: () => void;
}) {
  const [where, setWhere] = useState<SaveWhere>(albumName ? 'album' : 'computer');
  const [longEdge, setLongEdge] = useState<number | null>(null);
  const [quality, setQuality] = useState(92);
  const [keepDetails, setKeepDetails] = useState(true);
  const [name, setName] = useState(defaultName);
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    dialogRef.current?.querySelector<HTMLElement>('input[type=radio]:checked')?.focus();
    const handle = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !saving) {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handle, true);
    return () => window.removeEventListener('keydown', handle, true);
  }, [onClose, saving]);

  const out = scaled(size, longEdge);
  const trimmed = name.trim();
  const option = (value: SaveWhere, title: string, detail: string, disabled = false) => (
    <label
      className={cn(
        'flex items-start gap-2.5 rounded-[9px] px-3 py-2.5',
        where === value ? 'bg-[#2A2A2A] shadow-[inset_0_0_0_1px_#4A4A4A]' : 'shadow-[inset_0_0_0_1px_#303030]',
        disabled && 'opacity-40',
      )}
    >
      <input
        type="radio"
        name="save-where"
        checked={where === value}
        disabled={disabled}
        onChange={() => setWhere(value)}
        className="mt-0.5 accent-[#E09A6A]"
      />
      <span className="flex flex-col gap-0.5">
        <span className="font-semibold text-[#ECEAE7]">{title}</span>
        <span className="text-xs leading-[17px] text-[#A19D97]">{detail}</span>
      </span>
    </label>
  );

  return (
    <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/55 px-4 py-7">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="save-edit-title"
        className="flex max-h-full w-full max-w-[640px] flex-col overflow-y-auto rounded-[14px] bg-[#212121] shadow-[0_0_0_1px_#303030,0_24px_60px_rgba(0,0,0,0.6)]"
      >
        <div className="flex items-center gap-2.5 px-5 pb-3 pt-[18px]">
          <h2 id="save-edit-title" className="flex-1 text-[17px] font-bold">Save the edited photo</h2>
          <button type="button" aria-label="Close" onClick={onClose} disabled={saving} className={cn('grid size-7 place-items-center rounded-[7px] text-[#C9C5BF] hover:bg-[#2A2A2A]', FOCUS)}>
            <X size={16} />
          </button>
        </div>
        <div className="flex flex-col gap-2 px-5">
          {option(
            'album',
            albumName ? `Add it to ${albumName} as a new photo` : 'Add it to the album as a new photo',
            'Sits next to the original, which stays as it is. Counts toward your storage, and clients see it if the album is shared.',
            !albumName,
          )}
          {option('computer', 'Save to this computer only', 'Nothing changes in Virgo.')}
        </div>
        <div className="grid grid-cols-1 gap-x-4 gap-y-2.5 px-5 pb-1 pt-4 sm:grid-cols-2">
          <div className="grid grid-cols-[88px_1fr] items-center gap-2">
            <span className="text-[#C9C5BF]">Size</span>
            <div role="radiogroup" aria-label="Size" className="flex flex-wrap gap-1">
              {SIZES.map((option) => (
                <button
                  key={option.label}
                  type="button"
                  role="radio"
                  aria-checked={longEdge === option.value}
                  onClick={() => setLongEdge(option.value)}
                  className={cn(
                    'h-6 rounded-md px-2.5 text-xs font-semibold',
                    longEdge === option.value ? 'bg-[#ECEAE7] text-[#161616]' : 'bg-[#2A2A2A] text-[#C9C5BF] hover:bg-[#333333]',
                    FOCUS,
                  )}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>
          <div className="flex items-center text-[#A19D97] tabular-nums">
            JPEG · {out.width.toLocaleString()} × {out.height.toLocaleString()} px · sRGB
          </div>
          <div className="grid min-h-6 grid-cols-[88px_1fr_46px] items-center gap-2 sm:col-span-2">
            <label htmlFor="save-quality" className="text-[#ECEAE7]">Quality</label>
            <input id="save-quality" type="range" min={60} max={100} step={1} value={quality} onChange={(event) => setQuality(Number(event.target.value))} />
            <span className="text-right tabular-nums">{quality}</span>
          </div>
          <label className="flex min-h-[26px] items-center gap-2 text-[#C9C5BF] sm:col-span-2">
            <input type="checkbox" checked={keepDetails} onChange={(event) => setKeepDetails(event.target.checked)} className="accent-[#E09A6A]" />
            Keep the camera details and date
          </label>
          <div className="grid grid-cols-[88px_1fr] items-center gap-2 sm:col-span-2">
            <label htmlFor="save-name" className="text-[#C9C5BF]">Name</label>
            <div className="flex h-7 items-center rounded-[7px] bg-[#2A2A2A] pr-2.5 focus-within:ring-2 focus-within:ring-[#E09A6A]/70">
              <input id="save-name" value={name} onChange={(event) => setName(event.target.value)} maxLength={120} className="h-full min-w-0 flex-1 bg-transparent px-2.5 text-[#ECEAE7] outline-none" />
              <span className="text-[#A19D97]">.jpg</span>
            </div>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-[#303030] px-5 pb-4 pt-3.5">
          <span className="text-[#A19D97]">The original is never changed.</span>
          <span className="flex-1" />
          <QuietButton onClick={onClose} disabled={saving}>Cancel</QuietButton>
          <QuietButton fill disabled={saving || !trimmed} onClick={() => onSave({ where, longEdge, quality, keepDetails, name: trimmed })}>
            {saving ? 'Saving…' : 'Save'}
          </QuietButton>
        </div>
      </div>
    </div>
  );
}
