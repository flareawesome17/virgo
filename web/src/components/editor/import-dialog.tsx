'use client';

import { useEffect, useRef, useState, type DragEvent } from 'react';
import { AlertTriangle, Check, Loader2, Minus, Upload, X } from 'lucide-react';
import { readPresetFiles, type ImportResult, type ImportedPreset } from '@/lib/photo-edit/lightroom';
import { groupSpec, type GroupKey } from '@/lib/photo-edit/presets';
import { cn } from '@/lib/utils';
import { FOCUS, QuietButton } from './edit-panels';
import { useEditStore } from './edit-store';

const labels = (keys: GroupKey[]) => keys.map((key) => groupSpec(key).label.toLowerCase()).join(', ');

function rowNote(preset: ImportedPreset): string {
  const parts: string[] = [];
  if (preset.now.length) parts.push(`Shows now: ${labels(preset.now)}.`);
  if (preset.later.length) parts.push(`Kept for later: ${labels(preset.later)}.`);
  return [...parts, ...preset.notes].join(' ');
}

function rowStatus(preset: ImportedPreset): string {
  if (preset.notes.length) return 'with a note';
  if (preset.later.length) return 'part for later';
  return 'all settings';
}

/**
 * Import Lightroom presets: board 180. Files are read on this computer; only
 * the settings go to Virgo.
 */
export function ImportDialog({
  groups,
  onImport,
  onClose,
}: {
  /** The person's own groups, to offer as places to save into. */
  groups: string[];
  onImport: (presets: ImportedPreset[], group: string) => Promise<void>;
  onClose: () => void;
}) {
  const keptText = useEditStore().presets.keptText;
  const [reading, setReading] = useState(false);
  const [importing, setImporting] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [label, setLabel] = useState('');
  const [group, setGroup] = useState('');
  const [groupEdited, setGroupEdited] = useState(false);
  const [over, setOver] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const busy = reading || importing;

  useEffect(() => {
    const handle = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handle, true);
    return () => window.removeEventListener('keydown', handle, true);
  }, [busy, onClose]);

  const read = async (files: File[]) => {
    if (files.length === 0) return;
    setReading(true);
    try {
      const loaded = await Promise.all(files.map(async (file) => ({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) })));
      const next = await readPresetFiles(loaded);
      setResult(next);
      setLabel(files.length === 1 ? files[0].name : `${files.length} files`);
      if (!groupEdited) setGroup(next.suggestedGroup);
    } finally {
      setReading(false);
    }
  };

  const drop = (event: DragEvent) => {
    event.preventDefault();
    setOver(false);
    if (!busy) void read([...event.dataTransfer.files]);
  };

  const presets = result?.presets ?? [];
  const withNote = presets.filter((preset) => preset.notes.length > 0).length;
  const trimmed = group.trim();
  const start = async () => {
    if (!presets.length || !trimmed || busy) return;
    setImporting(true);
    try {
      await onImport(presets, trimmed);
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/55 px-4 py-7">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="import-presets-title"
        className="flex max-h-full w-full max-w-[620px] flex-col rounded-[14px] bg-[#212121] shadow-[0_0_0_1px_#303030,0_24px_60px_rgba(0,0,0,0.6)]"
      >
        <div className="flex items-center gap-2.5 px-5 pb-1.5 pt-[18px]">
          <h2 id="import-presets-title" className="flex-1 text-[17px] font-bold">Import presets</h2>
          <button type="button" aria-label="Close" onClick={onClose} disabled={busy} className={cn('grid size-7 place-items-center rounded-[7px] text-[#C9C5BF] hover:bg-[#2A2A2A]', FOCUS)}>
            <X size={16} />
          </button>
        </div>
        <p className="px-5 pb-3.5 leading-[19px] text-[#C9C5BF]">
          Drop Lightroom presets here: <b>.xmp</b> files, older <b>.lrtemplate</b> files, or a <b>.zip</b> of them. They are read on this computer.
          {' '}{keptText}
        </p>
        <div
          onDragOver={(event) => {
            event.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={drop}
          className={cn(
            'mx-5 flex h-[84px] shrink-0 items-center justify-center gap-2.5 rounded-[10px] border-[1.5px] border-dashed text-[#C9C5BF]',
            over ? 'border-[#E09A6A] bg-[#E09A6A]/10' : 'border-[#4A4A4A]',
          )}
        >
          {reading ? <Loader2 size={18} className="animate-spin" aria-hidden /> : <Upload size={18} aria-hidden />}
          <span>
            {reading ? 'Reading…' : 'Drop files, or '}
            {!reading && (
              <button type="button" onClick={() => inputRef.current?.click()} className={cn('font-semibold text-[#E09A6A] hover:underline', FOCUS)}>
                choose them
              </button>
            )}
          </span>
          <input
            ref={inputRef}
            type="file"
            multiple
            accept=".xmp,.lrtemplate,.zip"
            className="hidden"
            onChange={(event) => {
              const files = [...(event.target.files ?? [])];
              event.target.value = '';
              void read(files);
            }}
          />
        </div>

        {result && (
          <>
            <div className="flex flex-wrap items-baseline gap-x-2 px-5 pb-1 pt-3.5">
              <span className="font-semibold">{label}</span>
              <span className="text-[#A19D97]">
                {presets.length === 0
                  ? 'no presets found'
                  : `${presets.length} preset${presets.length === 1 ? '' : 's'}${withNote ? ` · ${withNote} with a note` : ''}`}
                {result.failures.length ? ` · ${result.failures.length} not read` : ''}
                {result.skipped.length ? ` · ${result.skipped.length} left out as copies` : ''}
              </span>
            </div>
            <ul className="min-h-0 flex-1 overflow-y-auto px-5 pb-1" aria-label="What will be imported">
              {presets.map((preset) => (
                <li key={preset.file + preset.name} className="grid grid-cols-[20px_1fr_auto] items-start gap-2.5 border-t border-[#303030] py-2.5">
                  {preset.notes.length ? (
                    <AlertTriangle size={16} className="mt-px text-[#E09A6A]" aria-label="With a note" />
                  ) : (
                    <Check size={16} strokeWidth={2.4} className="mt-px text-[#6FBF73]" aria-label="Ready" />
                  )}
                  <div className="min-w-0">
                    <div className="truncate font-semibold text-[#ECEAE7]">{preset.name}</div>
                    <div className="text-xs leading-[17px] text-[#A19D97]">{rowNote(preset)}</div>
                  </div>
                  <span className="whitespace-nowrap text-xs text-[#C9C5BF]">.{preset.kind} · {rowStatus(preset)}</span>
                </li>
              ))}
              {result.skipped.map((copy) => (
                <li key={copy.file} className="grid grid-cols-[20px_1fr] items-start gap-2.5 border-t border-[#303030] py-2.5">
                  <Minus size={16} className="mt-px text-[#A19D97]" aria-label="Left out" />
                  <div className="min-w-0">
                    <div className="truncate font-semibold text-[#C9C5BF]">{copy.file.split('/').pop()}</div>
                    <div className="text-xs leading-[17px] text-[#A19D97]">{copy.message}</div>
                  </div>
                </li>
              ))}
              {result.failures.map((failure) => (
                <li key={failure.file + failure.message} className="grid grid-cols-[20px_1fr] items-start gap-2.5 border-t border-[#303030] py-2.5">
                  <X size={16} className="mt-px text-[#F08A72]" aria-label="Not read" />
                  <div className="min-w-0">
                    <div className="truncate font-semibold text-[#C9C5BF]">{failure.file.split('/').pop()}</div>
                    <div className="text-xs leading-[17px] text-[#A19D97]">{failure.message}</div>
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}

        <div className="mt-1.5 flex flex-wrap items-center gap-2 border-t border-[#303030] px-5 pb-4 pt-3">
          <div className="grid grid-cols-[72px_220px] items-center gap-2">
            <label htmlFor="import-group" className="text-[#C9C5BF]">Save into</label>
            <input
              id="import-group"
              list="import-groups"
              value={group}
              onChange={(event) => {
                setGroup(event.target.value);
                setGroupEdited(true);
              }}
              placeholder="Imported"
              maxLength={120}
              className="h-7 rounded-[7px] bg-[#2A2A2A] px-2.5 text-[#ECEAE7] outline-none focus:ring-2 focus:ring-[#E09A6A]/70"
            />
            <datalist id="import-groups">
              {groups.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </div>
          <span className="flex-1" />
          <QuietButton onClick={onClose} disabled={busy}>Cancel</QuietButton>
          <QuietButton fill onClick={() => void start()} disabled={busy || presets.length === 0 || !trimmed}>
            {importing ? 'Importing…' : presets.length ? `Import ${presets.length}` : 'Import'}
          </QuietButton>
        </div>
      </div>
    </div>
  );
}
