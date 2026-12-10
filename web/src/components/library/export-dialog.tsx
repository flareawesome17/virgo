'use client';

/**
 * Export to a folder: which photos, where, what size and quality, and what
 * the files are called. The JPEGs are drawn with each photo's edit, exactly
 * as Send to Virgo draws them, and need no connection (exporter.ts).
 */
import { useMemo, useState } from 'react';
import { FolderDown, FolderOpen, Loader2, X } from 'lucide-react';
import { formatBytes } from '@/api';
import { cn } from '@/lib/utils';
import { canPickFolder, pickFolder } from '@/lib/desktop';
import { FOCUS } from '@/components/editor/edit-panels';
import { exportName, exportOrder, type Naming } from '@/lib/library/export-plan';
import { DEFAULT_QUALITY, estimateBytes, SIZE_CHOICES, sizeLabel } from '@/lib/library/send-plan';
import type { LibraryPhoto, LibraryRoot } from '@/lib/library/types';
import { countText } from '@/lib/library/view';
import { libraryApi } from './library-api';
import { startExport } from './exporter';
import { useModal } from './use-modal';

type What = 'picks' | 'selected' | 'filter';
type Size = number | null | 'custom';

const CHOICES_KEY = 'virgo.library.export';

interface Choices {
  dir: string;
  size: Size;
  custom: number;
  quality: number;
  numbered: boolean;
  base: string;
}

function remembered(): Choices {
  const fallback: Choices = { dir: '', size: null, custom: 3000, quality: DEFAULT_QUALITY, numbered: false, base: '' };
  try {
    const saved = JSON.parse(localStorage.getItem(CHOICES_KEY) ?? 'null') as Partial<Choices> | null;
    if (!saved) return fallback;
    return {
      dir: typeof saved.dir === 'string' ? saved.dir : '',
      size: saved.size === null || saved.size === 'custom' || typeof saved.size === 'number' ? saved.size : null,
      custom: typeof saved.custom === 'number' ? saved.custom : 3000,
      quality: typeof saved.quality === 'number' ? saved.quality : DEFAULT_QUALITY,
      numbered: saved.numbered === true,
      base: typeof saved.base === 'string' ? saved.base : '',
    };
  } catch {
    return fallback;
  }
}

function Chip({ on, onClick, children, disabled }: { on: boolean; onClick: () => void; children: React.ReactNode; disabled?: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'h-7 rounded-[7px] px-2.5 text-[12.5px] font-semibold tabular-nums disabled:opacity-35',
        on ? 'bg-[#3A2A20] text-[#F3C9A8] shadow-[inset_0_0_0_1px_#E09A6A]' : 'text-[#C9C5BF] shadow-[inset_0_0_0_1px_#303030] hover:bg-[#2A2A2A]',
        FOCUS,
      )}
    >
      {children}
    </button>
  );
}

function Sub({ children }: { children: React.ReactNode }) {
  return <h3 className="pt-1 text-[11px] font-semibold uppercase tracking-[0.06em] text-[#A19D97]">{children}</h3>;
}

const INPUT = cn('h-[30px] min-w-0 rounded-[7px] bg-[#1C1A18] px-2.5 text-[#ECEAE7] shadow-[inset_0_0_0_1px_#303030]', FOCUS);

export function ExportDialog({
  picks,
  selected,
  filtered,
  roots,
  suggestedName,
  onClose,
}: {
  picks: LibraryPhoto[];
  selected: LibraryPhoto[];
  filtered: LibraryPhoto[];
  roots: LibraryRoot[];
  /** The shoot on screen, for numbered names. */
  suggestedName: string;
  onClose: () => void;
}) {
  const [first] = useState(remembered);
  const [what, setWhat] = useState<What>(() => (selected.length > 1 ? 'selected' : picks.length ? 'picks' : 'filter'));
  const [dir, setDir] = useState(first.dir);
  const [size, setSize] = useState<Size>(first.size);
  const [custom, setCustom] = useState(first.custom);
  const [quality, setQuality] = useState(first.quality);
  const [numbered, setNumbered] = useState(first.numbered);
  const [base, setBase] = useState(first.base || suggestedName);
  const [starting, setStarting] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const dialogRef = useModal<HTMLFormElement>(onClose, !starting);

  const offlineRoots = useMemo(() => new Set(roots.filter((r) => !r.online).map((r) => r.id)), [roots]);
  const chosenAll = what === 'picks' ? picks : what === 'selected' ? selected : filtered;
  const chosen = useMemo(() => chosenAll.filter((p) => !p.missing && !offlineRoots.has(p.root)), [chosenAll, offlineRoots]);
  const leftOut = chosenAll.length - chosen.length;

  const longEdge = size === 'custom' ? Math.min(Math.max(Math.round(custom) || 0, 256), 30_000) : size;
  const need = estimateBytes(chosen, longEdge, quality);
  const naming: Naming = numbered ? { kind: 'numbered', base } : { kind: 'original' };
  const firstOut = exportOrder(chosen)[0];
  const example = firstOut ? exportName(firstOut, naming, 0, chosen.length) : null;

  const ready = chosen.length > 0 && !!dir.trim() && !starting && (!numbered || !!base.trim());

  const choose = async () => {
    const picked = await pickFolder('Where should the JPEGs go?');
    if (picked) {
      setDir(picked);
      setProblem(null);
    }
  };

  const go = async () => {
    if (!ready) return;
    setStarting(true);
    setProblem(null);
    try {
      const folder = await libraryApi.exportFolder(dir.trim());
      localStorage.setItem(CHOICES_KEY, JSON.stringify({ dir: folder.dir, size, custom, quality, numbered, base: base.trim() }));
      if (!startExport({ dir: folder.dir, photos: chosen, longEdge, quality, naming })) {
        setProblem('An export is already going. Wait for it, or stop it, then try again.');
        setStarting(false);
        return;
      }
      onClose();
    } catch (err) {
      setProblem(err instanceof Error ? err.message : 'That folder can’t be used. Choose another.');
      setStarting(false);
    }
  };

  return (
    <div className="absolute inset-0 z-30 flex items-start justify-center overflow-y-auto bg-[rgba(10,8,7,.62)] px-4 py-6">
      <form
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="export-title"
        onSubmit={(e) => {
          e.preventDefault();
          void go();
        }}
        className="flex w-full max-w-[560px] flex-col rounded-xl bg-[#262321] text-[13px] text-[#ECEAE7] outline-none shadow-[0_0_0_1px_#3A3431,0_18px_48px_rgba(0,0,0,.6)]"
      >
        <div className="flex items-center gap-2.5 px-[18px] pb-2 pt-4">
          <h2 id="export-title" className="flex-1 text-[17px] font-bold">Export to a folder</h2>
          <button type="button" aria-label="Close" onClick={onClose} disabled={starting} className={cn('grid size-7 place-items-center rounded-[7px] text-[#C9C5BF] hover:bg-[#2A2A2A]', FOCUS)}>
            <X size={16} />
          </button>
        </div>

        <div className="flex flex-col gap-2.5 px-[18px] pb-1">
          <Sub>What</Sub>
          <div className="flex flex-wrap gap-1.5">
            <Chip on={what === 'picks'} disabled={!picks.length} onClick={() => setWhat('picks')}>Picks · {countText(picks.length)}</Chip>
            {selected.length > 0 && <Chip on={what === 'selected'} onClick={() => setWhat('selected')}>Selected · {countText(selected.length)}</Chip>}
            <Chip on={what === 'filter'} disabled={!filtered.length} onClick={() => setWhat('filter')}>This filter · {countText(filtered.length)}</Chip>
          </div>
          {leftOut > 0 && (
            <p className="text-xs leading-4 text-[#A19D97]">
              {countText(leftOut)} of these {leftOut === 1 ? 'isn’t' : 'aren’t'} on {leftOut === 1 ? 'its' : 'their'} drive right now and {leftOut === 1 ? 'is' : 'are'} left out.
            </p>
          )}

          <Sub>Folder</Sub>
          <div className="flex items-center gap-2">
            <input
              value={dir}
              onChange={(e) => {
                setDir(e.target.value);
                setProblem(null);
              }}
              placeholder={canPickFolder() ? 'Choose a folder' : 'Paste a folder’s full path'}
              spellCheck={false}
              className={cn(INPUT, 'flex-1')}
              aria-label="Folder to export to"
            />
            {canPickFolder() && (
              <button type="button" onClick={() => void choose()} className={cn('inline-flex h-[30px] items-center gap-1.5 rounded-[7px] px-2.5 font-semibold text-[#C9C5BF] shadow-[inset_0_0_0_1px_#303030] hover:bg-[#2A2A2A]', FOCUS)}>
                <FolderOpen size={14} aria-hidden />Choose…
              </button>
            )}
          </div>

          <Sub>Size</Sub>
          <div className="flex flex-wrap gap-1.5">
            {SIZE_CHOICES.map((edge) => (
              <Chip key={String(edge)} on={size === edge} onClick={() => setSize(edge)}>{sizeLabel(edge)}</Chip>
            ))}
            <Chip on={size === 'custom'} onClick={() => setSize('custom')}>Custom…</Chip>
          </div>
          {size === 'custom' && (
            <label className="flex items-center gap-2.5">
              <span className="text-[#C9C5BF]">Long edge</span>
              <input type="number" min={256} max={30000} step={1} value={custom} onChange={(e) => setCustom(Number(e.target.value))} className={cn(INPUT, 'w-24 tabular-nums')} aria-label="Long edge in pixels" />
              <span className="text-[#A19D97]">px</span>
            </label>
          )}
          <label className="grid grid-cols-[100px_1fr_32px] items-center gap-2.5">
            <span className="text-[#C9C5BF]">Quality</span>
            <input type="range" min={60} max={100} step={1} value={quality} onChange={(e) => setQuality(Number(e.target.value))} className="accent-[#E09A6A]" aria-label="JPEG quality" />
            <span className="text-right tabular-nums">{quality}</span>
          </label>

          <Sub>Names</Sub>
          <label className="flex cursor-pointer items-center gap-2">
            <input type="radio" checked={!numbered} onChange={() => setNumbered(false)} className="accent-[#E09A6A]" />
            <span className={!numbered ? 'font-semibold' : 'text-[#C9C5BF]'}>Each photo’s own name</span>
          </label>
          <label className="flex cursor-pointer items-start gap-2">
            <input type="radio" checked={numbered} onChange={() => setNumbered(true)} className="mt-0.5 accent-[#E09A6A]" />
            <span className="flex flex-col gap-px">
              <span className={numbered ? 'font-semibold' : 'text-[#C9C5BF]'}>Numbered in the order taken</span>
              <span className="text-xs leading-4 text-[#A19D97]">For a slideshow: two cameras’ photos play in the order they happened.</span>
            </span>
          </label>
          {numbered && (
            <label className="grid grid-cols-[100px_1fr] items-center gap-2.5 pl-6">
              <span className="text-[#C9C5BF]">Name</span>
              <input value={base} onChange={(e) => setBase(e.target.value)} maxLength={80} className={INPUT} aria-label="Name for the numbered files" />
            </label>
          )}
          {example && <p className="text-xs text-[#A19D97]">The first is {example}{chosen.length > 0 ? ` · about ${formatBytes(need)} in all` : ''}. Files already in the folder are never replaced.</p>}
          {problem && <p role="alert" className="text-[#E8A39A]">{problem}</p>}
        </div>

        <div className="mt-2 flex items-center gap-2 border-t border-[#303030] px-[18px] pb-4 pt-3">
          <span className="flex-1 text-xs leading-4 text-[#A19D97]">Works offline. Keep culling and editing while it runs.</span>
          <button type="button" onClick={onClose} disabled={starting} className={cn('h-7 rounded-[7px] px-3 font-semibold text-[#C9C5BF] hover:bg-[#2A2A2A]', FOCUS)}>Cancel</button>
          <button
            type="submit"
            disabled={!ready}
            className={cn('inline-flex h-7 items-center gap-1.5 rounded-[7px] bg-[#A85D35] px-3 font-semibold text-white hover:bg-[#B86A40] disabled:opacity-35', FOCUS)}
          >
            {starting ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <FolderDown size={14} aria-hidden />}
            Export {countText(chosen.length)} photo{chosen.length === 1 ? '' : 's'}
          </button>
        </div>
      </form>
    </div>
  );
}
