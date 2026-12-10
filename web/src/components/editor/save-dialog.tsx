'use client';

import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { FOCUS, QuietButton } from './edit-panels';

/**
 * replace: the edited photo takes the original's place in the album, under
 * the same key, and the original is deleted (the user's choice: no way back).
 * album: a new photo beside the original. computer: a download only.
 */
export type SaveWhere = 'replace' | 'album' | 'computer';

/**
 * The album section the saved photo is filed under. keep: where the
 * original is (a copy joins it; a replacement stays put). none: no section.
 */
export type SectionChoice =
  | { kind: 'keep' }
  | { kind: 'none' }
  | { kind: 'existing'; id: string }
  | { kind: 'new'; name: string };

/** What a new section is called until the person types something else. */
export const NEW_SECTION_NAME = 'Edited';

export interface SaveChoices {
  where: SaveWhere;
  /** Long edge in pixels, or null for full size. */
  longEdge: number | null;
  /** 60–100. */
  quality: number;
  keepDetails: boolean;
  /** Without the extension. Ignored for replace, which keeps the photo's own name. */
  name: string;
  /** Ignored for computer. */
  section: SectionChoice;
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
  canReplace,
  sections,
  initialSection,
  defaultName,
  size,
  saving,
  progress,
  onSave,
  onClose,
}: {
  /** Null when the photo is not in an album the person can add to. */
  albumName: string | null;
  /** Whether this person may delete the photo, and so may save over it. */
  canReplace: boolean;
  /** The album's sections, or null when this person can't file photos into them. */
  sections: { id: string; name: string }[] | null;
  /** The choice last made in this album. */
  initialSection: SectionChoice;
  defaultName: string;
  size: { width: number; height: number };
  saving: boolean;
  /** 0–1 while a replacement uploads, else null. */
  progress: number | null;
  onSave: (choices: SaveChoices) => void;
  onClose: () => void;
}) {
  const [where, setWhere] = useState<SaveWhere>(canReplace ? 'replace' : albumName ? 'album' : 'computer');
  const [longEdge, setLongEdge] = useState<number | null>(null);
  const [quality, setQuality] = useState(92);
  const [keepDetails, setKeepDetails] = useState(true);
  const [name, setName] = useState(defaultName);
  const [section, setSection] = useState<SectionChoice>(initialSection);
  const [newName, setNewName] = useState(initialSection.kind === 'new' ? initialSection.name : NEW_SECTION_NAME);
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
  const newTrimmed = newName.trim();
  const fileable = !!sections && where !== 'computer';
  const sectionValue = section.kind === 'existing' ? `s:${section.id}` : section.kind;
  const chosenSection: SectionChoice = section.kind === 'new' ? { kind: 'new', name: newTrimmed } : section;
  const sectionReady = !fileable || section.kind !== 'new' || !!newTrimmed;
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
          {canReplace && option(
            'replace',
            albumName ? `Save over the photo in ${albumName}` : 'Save over the photo in the album',
            'The edited photo takes its place, with its comments, picks and links. The original is deleted for good.',
          )}
          {option(
            'album',
            albumName ? `Save a copy in ${albumName}` : 'Save a copy in the album',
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
          {fileable && (
            <div className="grid grid-cols-[88px_1fr] items-center gap-2 sm:col-span-2">
              <label htmlFor="save-section" className="text-[#C9C5BF]">Section</label>
              <div className="flex min-w-0 flex-wrap gap-2">
                <select
                  id="save-section"
                  value={sectionValue}
                  onChange={(event) => {
                    const v = event.target.value;
                    setSection(v.startsWith('s:') ? { kind: 'existing', id: v.slice(2) } : v === 'new' ? { kind: 'new', name: newTrimmed } : { kind: v as 'keep' | 'none' });
                  }}
                  className={cn('h-7 min-w-0 max-w-full rounded-[7px] bg-[#2A2A2A] px-2 text-[#ECEAE7]', FOCUS)}
                >
                  <option value="keep">{where === 'replace' ? 'Leave it where it is' : 'Same as the original'}</option>
                  <option value="none">No section</option>
                  {sections!.map((s) => <option key={s.id} value={`s:${s.id}`}>{s.name}</option>)}
                  <option value="new">New section…</option>
                </select>
                {section.kind === 'new' && (
                  <div className="flex h-7 min-w-[160px] flex-1 items-center rounded-[7px] bg-[#2A2A2A] focus-within:ring-2 focus-within:ring-[#E09A6A]/70">
                    <input
                      aria-label="New section name"
                      value={newName}
                      onChange={(event) => setNewName(event.target.value)}
                      maxLength={60}
                      className="h-full min-w-0 flex-1 bg-transparent px-2.5 text-[#ECEAE7] outline-none"
                    />
                  </div>
                )}
              </div>
            </div>
          )}
          {where !== 'replace' && <div className="grid grid-cols-[88px_1fr] items-center gap-2 sm:col-span-2">
            <label htmlFor="save-name" className="text-[#C9C5BF]">Name</label>
            <div className="flex h-7 items-center rounded-[7px] bg-[#2A2A2A] pr-2.5 focus-within:ring-2 focus-within:ring-[#E09A6A]/70">
              <input id="save-name" value={name} onChange={(event) => setName(event.target.value)} maxLength={120} className="h-full min-w-0 flex-1 bg-transparent px-2.5 text-[#ECEAE7] outline-none" />
              <span className="text-[#A19D97]">.jpg</span>
            </div>
          </div>}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-[#303030] px-5 pb-4 pt-3.5">
          <span className={where === 'replace' ? 'text-[#E8B27A]' : 'text-[#A19D97]'}>
            {where === 'replace' ? 'The original will be deleted.' : 'The original stays as it is.'}
          </span>
          <span className="flex-1" />
          <QuietButton onClick={onClose} disabled={saving}>Cancel</QuietButton>
          <QuietButton fill disabled={saving || (where !== 'replace' && !trimmed) || !sectionReady} onClick={() => onSave({ where, longEdge, quality, keepDetails, name: trimmed, section: chosenSection })}>
            {saving ? (progress != null ? `Uploading ${Math.round(progress * 100)}%` : 'Saving…') : where === 'replace' ? 'Save over the original' : where === 'album' ? 'Save a copy' : 'Save'}
          </QuietButton>
        </div>
      </div>
    </div>
  );
}
