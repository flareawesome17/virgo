'use client';

/**
 * Adding a shoot: the folder the person chose in the system's picker, what is
 * in it, which subfolders to take, and whether to also copy it to a backup
 * drive. The photos are never moved or changed; the catalog only points at
 * them. Works offline: nothing here goes to Virgo.
 */
import { useEffect, useState } from 'react';
import { Folder, HardDrive, Loader2, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { FOCUS, QuietButton } from '@/components/editor/edit-panels';
import { canPickFolder, pickFolder } from '@/lib/desktop';
import type { FolderInspection } from '@/lib/library/types';
import { bytesText, countText } from '@/lib/library/view';
import { libraryApi, LibraryError } from './library-api';

function Radio({ on, onChange, title, note }: { on: boolean; onChange: () => void; title: string; note: string }) {
  return (
    <label className={cn('flex cursor-pointer items-start gap-2 rounded-lg px-2.5 py-2', on ? 'bg-[#2A2A2A] shadow-[inset_0_0_0_1px_#E09A6A]' : 'shadow-[inset_0_0_0_1px_#303030]')}>
      <input type="radio" checked={on} onChange={onChange} className="mt-0.5 accent-[#E09A6A]" />
      <span className="flex flex-col gap-px">
        <span className={cn('font-semibold', on ? 'text-[#ECEAE7]' : 'text-[#C9C5BF]')}>{title}</span>
        <span className="text-xs leading-4 text-[#A19D97]">{note}</span>
      </span>
    </label>
  );
}

function listCameras(cameras: string[]): string {
  if (cameras.length <= 1) return cameras[0] ?? '';
  return `${cameras.slice(0, -1).join(', ')} and ${cameras[cameras.length - 1]}`;
}

export function AddShootDialog({
  initialPath,
  onClose,
  onAdded,
}: {
  /** The folder picked before the dialog opened; null to type one. */
  initialPath: string | null;
  onClose: () => void;
  onAdded: (rootId: number, name: string) => void;
}) {
  const [path, setPath] = useState(initialPath ?? '');
  const [typed, setTyped] = useState(initialPath ?? '');
  // What the last look found, and for which folder: a newer choice makes it stale.
  const [result, setResult] = useState<{ path: string; found: FolderInspection | null; problem: string | null } | null>(null);
  const [addProblem, setAddProblem] = useState<string | null>(null);
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [copy, setCopy] = useState(false);
  const [copyTo, setCopyTo] = useState<string | null>(null);
  const [writeXmp, setWriteXmp] = useState(true);
  const [adding, setAdding] = useState(false);
  const picker = canPickFolder();

  useEffect(() => {
    if (!path) return;
    let stopped = false;
    libraryApi.inspect(path)
      .then((f) => {
        if (stopped) return;
        setResult({ path, found: f, problem: null });
        setExcluded(new Set());
      })
      .catch((err) => !stopped && setResult({ path, found: null, problem: err instanceof LibraryError ? err.message : 'That folder couldn’t be read.' }));
    return () => {
      stopped = true;
    };
  }, [path]);
  const current = result?.path === path ? result : null;
  const looking = !!path && !current;
  const found = current?.found ?? null;
  const problem = addProblem ?? current?.problem ?? null;

  useEffect(() => {
    const handle = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !adding) {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handle, true);
    return () => window.removeEventListener('keydown', handle, true);
  }, [adding, onClose]);

  const change = async () => {
    const picked = await pickFolder('Choose the folder with the shoot');
    if (picked) {
      setAddProblem(null);
      setPath(picked);
      setTyped(picked);
    }
  };

  const count = found
    ? found.files - found.folders.filter((f) => excluded.has(f.dir)).reduce((n, f) => n + f.files, 0)
    : 0;
  const ready = !!found && count > 0 && !found.existing && (!copy || !!copyTo) && !adding;

  const add = async () => {
    if (!found || !ready) return;
    setAdding(true);
    try {
      const { id } = await libraryApi.add({ path: found.path, exclude: [...excluded], writeXmp, copyTo: copy ? copyTo : null });
      onAdded(id, found.name);
    } catch (err) {
      setAddProblem(err instanceof LibraryError ? err.message : 'It couldn’t be added. Try again.');
      setAdding(false);
    }
  };

  return (
    <div className="absolute inset-0 z-30 flex items-start justify-center overflow-y-auto bg-[rgba(10,8,7,.62)] px-4 py-10">
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-shoot-title"
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
        className="flex w-full max-w-[560px] flex-col rounded-xl bg-[#262321] text-[13px] shadow-[0_0_0_1px_#3A3431,0_18px_48px_rgba(0,0,0,.6)]"
      >
        <div className="flex items-center gap-2.5 px-[18px] pb-3 pt-4">
          <h2 id="add-shoot-title" className="flex-1 text-[17px] font-bold">Add a shoot</h2>
          <button type="button" aria-label="Close" onClick={onClose} disabled={adding} className={cn('grid size-7 place-items-center rounded-[7px] text-[#C9C5BF] hover:bg-[#2A2A2A]', FOCUS)}>
            <X size={16} />
          </button>
        </div>

        <div className="flex flex-col gap-3 px-[18px] pb-3.5">
          {picker ? (
            <div className="flex items-center gap-2.5 rounded-lg bg-[#2A2A2A] px-3 py-2.5">
              <HardDrive size={18} className="shrink-0 text-[#E09A6A]" aria-hidden />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate font-semibold" title={path}>{path || 'No folder chosen'}</span>
                <span className="text-xs text-[#A19D97]">
                  {looking ? 'Counting the photos…' : found ? [
                    `${countText(found.files)} photo${found.files === 1 ? '' : 's'}`,
                    bytesText(found.bytes),
                    listCameras(found.cameras),
                  ].filter(Boolean).join(' · ') : ' '}
                </span>
              </span>
              <QuietButton onClick={() => void change()} disabled={adding}>{path ? 'Change' : 'Choose'}</QuietButton>
            </div>
          ) : (
            <label className="flex flex-col gap-1.5">
              <span className="text-[#C9C5BF]">The folder with the shoot</span>
              <span className="flex gap-2">
                <input
                  value={typed}
                  onChange={(e) => setTyped(e.target.value)}
                  placeholder="D:\Shoots\2026-12-06 Reyes wedding"
                  className={cn('h-[30px] min-w-0 flex-1 rounded-[7px] bg-[#1C1A18] px-2.5 shadow-[inset_0_0_0_1px_#303030]', FOCUS)}
                />
                <QuietButton onClick={() => setPath(typed.trim())} disabled={!typed.trim()}>Look</QuietButton>
              </span>
              {found && <span className="text-xs text-[#A19D97]">{countText(found.files)} photos · {bytesText(found.bytes)}{found.cameras.length ? ` · ${listCameras(found.cameras)}` : ''}</span>}
            </label>
          )}

          {problem && <p role="alert" className="text-[#E8A39A]">{problem}</p>}
          {found?.existing && <p role="alert" className="text-[#E8A39A]">This folder is already in the library.</p>}
          {found && found.files === 0 && <p className="text-[#C9C5BF]">There are no RAW or JPEG photos in this folder or its subfolders.</p>}

          {found && found.folders.length > 0 && (
            <fieldset className="flex flex-col rounded-lg py-1 shadow-[inset_0_0_0_1px_#303030]">
              <legend className="sr-only">Subfolders to add</legend>
              {found.folders.map((f) => (
                <label key={f.dir} className="flex min-h-7 cursor-pointer items-center gap-2 px-2.5">
                  <input
                    type="checkbox"
                    checked={!excluded.has(f.dir)}
                    onChange={() => setExcluded((prev) => {
                      const next = new Set(prev);
                      if (next.has(f.dir)) next.delete(f.dir);
                      else next.add(f.dir);
                      return next;
                    })}
                    className="accent-[#E09A6A]"
                  />
                  <Folder size={14} className="text-[#A19D97]" aria-hidden />
                  <span className={cn('flex-1 truncate', excluded.has(f.dir) ? 'text-[#A19D97]' : 'text-[#ECEAE7]')}>{f.dir}</span>
                  <span className="text-xs tabular-nums text-[#A19D97]">{countText(f.files)}</span>
                </label>
              ))}
            </fieldset>
          )}

          <h3 className="pt-1 text-[13px] font-semibold text-[#ECEAE7]">Where the files stay</h3>
          <Radio
            on={!copy}
            onChange={() => setCopy(false)}
            title="Leave them where they are"
            note="Virgo reads them from this drive and never moves, renames or changes them."
          />
          <Radio
            on={copy}
            onChange={() => setCopy(true)}
            title="Also copy them to another drive"
            note={`A second copy for a backup, made in the background${found ? ` (${bytesText(found.bytes)})` : ''}. The library keeps using this folder.`}
          />
          {copy && (
            <div className="flex items-center gap-2.5 pl-7">
              <span className="min-w-0 flex-1 truncate text-[#C9C5BF]" title={copyTo ?? undefined}>
                {copyTo ? `Into ${copyTo}` : 'Choose where the copy goes'}
              </span>
              {picker ? (
                <QuietButton onClick={() => void pickFolder('Where should the copy go?').then((p) => p && setCopyTo(p))}>
                  {copyTo ? 'Change' : 'Choose'}
                </QuietButton>
              ) : (
                <input
                  aria-label="Where the copy goes"
                  placeholder="E:\Backup"
                  onChange={(e) => setCopyTo(e.target.value.trim() || null)}
                  className={cn('h-7 w-48 rounded-[7px] bg-[#1C1A18] px-2.5 shadow-[inset_0_0_0_1px_#303030]', FOCUS)}
                />
              )}
            </div>
          )}
          <label className="flex cursor-pointer items-start gap-2 pt-1">
            <input type="checkbox" checked={writeXmp} onChange={(e) => setWriteXmp(e.target.checked)} className="mt-0.5 accent-[#E09A6A]" />
            <span className="flex flex-col">
              <span className="text-[#ECEAE7]">Write stars and labels to .xmp files beside the photos</span>
              <span className="text-xs leading-4 text-[#A19D97]">Lightroom, Bridge and Photo Mechanic read them. Stars already in .xmp files come in with the photos.</span>
            </span>
          </label>
        </div>

        <div className="flex items-center gap-2 border-t border-[#303030] px-[18px] pb-4 pt-3">
          <span className="flex-1 text-xs text-[#A19D97]">Works offline. Nothing goes to Virgo until you send it.</span>
          <QuietButton onClick={onClose} disabled={adding}>Cancel</QuietButton>
          <button
            type="submit"
            disabled={!ready}
            className={cn('inline-flex h-7 items-center gap-1.5 rounded-[7px] bg-[#A85D35] px-3 font-semibold text-white hover:bg-[#B86A40] disabled:opacity-35', FOCUS)}
          >
            {adding && <Loader2 size={14} className="animate-spin" aria-hidden />}
            {found && count > 0 ? `Add ${countText(count)} photo${count === 1 ? '' : 's'}` : 'Add photos'}
          </button>
        </div>
      </form>
    </div>
  );
}
