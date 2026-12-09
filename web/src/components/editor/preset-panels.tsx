'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, ChevronDown, ChevronRight, Clock, MoreHorizontal, Plus, Search, Upload } from 'lucide-react';
import type { Histogram } from '@/lib/photo-edit/engine';
import { describeSettings, type ApplyChoices, type Preset } from '@/lib/photo-edit/presets';
import { cn } from '@/lib/utils';
import styles from './editor.module.css';
import { FOCUS, HistogramView, QuietButton, Section } from './edit-panels';
import { OWN_GROUP, type PresetsStatus } from './use-presets';

/** Amount, 0–200%: how strongly a preset goes on. Double-click puts it back to 100. */
export function AmountRow({
  value,
  onDraft,
  onCommit,
}: {
  value: number;
  onDraft: (value: number) => void;
  onCommit: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const commitRef = useRef(onCommit);
  useLayoutEffect(() => {
    commitRef.current = onCommit;
  });
  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    const done = () => commitRef.current();
    input.addEventListener('change', done);
    return () => input.removeEventListener('change', done);
  }, []);
  const reset = () => {
    onDraft(100);
    window.setTimeout(() => commitRef.current(), 0);
  };
  return (
    <div className="grid min-h-6 grid-cols-[64px_1fr_46px] items-center gap-2">
      <label htmlFor="preset-amount" onDoubleClick={reset} className="font-semibold text-[#ECEAE7]">Amount</label>
      <input
        ref={inputRef}
        id="preset-amount"
        type="range"
        min={0}
        max={200}
        step={1}
        value={value}
        onChange={(event) => onDraft(Number(event.target.value))}
        onDoubleClick={reset}
      />
      <span className="text-right tabular-nums text-[#ECEAE7]">{value}</span>
    </div>
  );
}

interface Group {
  name: string;
  presets: Preset[];
  own: boolean;
}

function grouped(presets: Preset[], filter: string): Group[] {
  const needle = filter.trim().toLowerCase();
  const map = new Map<string, Group>();
  for (const preset of presets) {
    if (needle && !preset.name.toLowerCase().includes(needle) && !preset.group.toLowerCase().includes(needle)) continue;
    let group = map.get(preset.group);
    if (!group) {
      group = { name: preset.group, presets: [], own: !preset.builtIn };
      map.set(preset.group, group);
    }
    group.presets.push(preset);
  }
  const rank = (group: Group) => (group.name === OWN_GROUP ? 0 : group.own ? 1 : 2);
  return [...map.values()].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

/** The left column on the Presets tool: find, Amount, the groups. */
export function PresetList({
  presets,
  status,
  appliedId,
  selectedId,
  amount,
  onAmountDraft,
  onAmountCommit,
  onHover,
  onApply,
  onNew,
  onImport,
  onRename,
  onDelete,
}: {
  presets: Preset[];
  status: PresetsStatus;
  appliedId: string | null;
  selectedId: string | null;
  amount: number;
  onAmountDraft: (value: number) => void;
  onAmountCommit: () => void;
  onHover: (preset: Preset | null) => void;
  onApply: (preset: Preset) => void;
  onNew: () => void;
  onImport: () => void;
  onRename: (preset: Preset, name: string) => void;
  onDelete: (presets: Preset[], what: string) => void;
}) {
  const [filter, setFilter] = useState('');
  const [closed, setClosed] = useState<Set<string>>(() => new Set());
  const [menu, setMenu] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const groups = useMemo(() => grouped(presets, filter), [presets, filter]);
  const keeps = status !== 'off';

  useEffect(() => {
    if (!menu) return;
    const close = (event: PointerEvent) => {
      if (!(event.target as HTMLElement).closest('[data-preset-menu]')) {
        setMenu(null);
        setConfirming(null);
      }
    };
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [menu]);

  const toggle = (name: string) =>
    setClosed((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });

  const menuItem = (label: string, onClick: () => void, danger = false) => (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      className={cn('flex h-7 w-full items-center rounded-md px-2.5 text-left hover:bg-[#333333]', danger && 'text-[#F08A72]', FOCUS)}
    >
      {label}
    </button>
  );

  return (
    <aside aria-label="Presets" className="flex w-[280px] shrink-0 flex-col border-r border-[#303030]">
      <div className="flex gap-1.5 px-3.5 pb-2 pt-3">
        <label className="flex h-[30px] min-w-0 flex-1 items-center gap-2 rounded-[7px] bg-[#2A2A2A] px-2.5 focus-within:ring-2 focus-within:ring-[#E09A6A]/70">
          <Search size={14} className="shrink-0 text-[#A19D97]" aria-hidden />
          <input
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            placeholder="Find a preset"
            aria-label="Find a preset"
            className="min-w-0 flex-1 bg-transparent text-[#ECEAE7] outline-none placeholder:text-[#A19D97]"
          />
        </label>
        <QuietButton label="Import presets" title="Import presets (Ctrl Shift I)" onClick={onImport} disabled={!keeps} className="w-[30px] px-0">
          <Upload size={14} aria-hidden />
        </QuietButton>
      </div>
      <div className="px-3.5 pb-2">
        <AmountRow value={amount} onDraft={onAmountDraft} onCommit={onAmountCommit} />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto pb-2" onMouseLeave={() => onHover(null)}>
        {status === 'loading' && <p className="px-3.5 py-2 text-xs text-[#A19D97]">Loading your presets…</p>}
        {status === 'error' && <p className="px-3.5 py-2 text-xs text-[#E09A6A]">Couldn’t load your presets. Virgo’s own are below.</p>}
        {status === 'off' && <p className="px-3.5 py-2 text-xs leading-[17px] text-[#E09A6A]">This server can’t keep presets yet. Virgo’s own still work.</p>}
        {groups.length === 0 && filter && <p className="px-3.5 py-2 text-xs text-[#A19D97]">No presets called “{filter.trim()}”.</p>}
        {groups.map((group) => {
          const open = !closed.has(group.name) || !!filter.trim();
          const groupMenu = `group:${group.name}`;
          return (
            <div key={group.name} className="group/g">
              <div className="relative flex items-center pr-2">
                <button
                  type="button"
                  aria-expanded={open}
                  onClick={() => toggle(group.name)}
                  className={cn('flex h-[30px] min-w-0 flex-1 items-center gap-1.5 px-3.5 font-semibold text-[#ECEAE7]', FOCUS)}
                >
                  {open ? <ChevronDown size={13} className="shrink-0 text-[#A19D97]" /> : <ChevronRight size={13} className="shrink-0 text-[#A19D97]" />}
                  <span className="min-w-0 flex-1 truncate text-left">{group.name}</span>
                  <span className="text-xs font-medium tabular-nums text-[#A19D97]">{group.presets.length}</span>
                </button>
                {group.own && keeps && (
                  <div data-preset-menu className="relative">
                    <button
                      type="button"
                      aria-label={`More for ${group.name}`}
                      aria-haspopup="menu"
                      aria-expanded={menu === groupMenu}
                      onClick={() => setMenu(menu === groupMenu ? null : groupMenu)}
                      className={cn('grid size-6 place-items-center rounded-md text-[#A19D97] opacity-0 hover:bg-[#2A2A2A] focus-visible:opacity-100 group-hover/g:opacity-100', menu === groupMenu && 'opacity-100', FOCUS)}
                    >
                      <MoreHorizontal size={14} />
                    </button>
                    {menu === groupMenu && (
                      <div role="menu" className="absolute right-0 top-7 z-20 w-48 rounded-lg bg-[#2A2A2A] p-1 shadow-[0_0_0_1px_#3A3A3A,0_12px_30px_rgba(0,0,0,0.5)]">
                        {confirming === groupMenu
                          ? menuItem(`Delete all ${group.presets.length}?`, () => {
                              setMenu(null);
                              setConfirming(null);
                              onDelete(group.presets, group.name);
                            }, true)
                          : menuItem('Delete group…', () => setConfirming(groupMenu), true)}
                      </div>
                    )}
                  </div>
                )}
              </div>
              {open &&
                group.presets.map((preset) => {
                  const applied = preset.id === appliedId;
                  const selected = preset.id === selectedId;
                  if (renaming === preset.id) {
                    return (
                      <form
                        key={preset.id}
                        className="mx-2 flex min-h-[30px] items-center px-1"
                        onSubmit={(event) => {
                          event.preventDefault();
                          const name = new FormData(event.currentTarget).get('name');
                          setRenaming(null);
                          if (typeof name === 'string' && name.trim() && name.trim() !== preset.name) onRename(preset, name.trim());
                        }}
                      >
                        <input
                          name="name"
                          defaultValue={preset.name}
                          maxLength={120}
                          autoFocus
                          aria-label="Preset name"
                          onBlur={(event) => event.currentTarget.form?.requestSubmit()}
                          onKeyDown={(event) => {
                            if (event.key === 'Escape') {
                              event.preventDefault();
                              event.stopPropagation();
                              setRenaming(null);
                            }
                          }}
                          className="h-7 w-full rounded-[7px] bg-[#2A2A2A] px-2 text-[#ECEAE7] outline-none ring-2 ring-[#E09A6A]/70"
                        />
                      </form>
                    );
                  }
                  return (
                    <div key={preset.id} className="group/p relative mx-2 flex items-center">
                      <button
                        type="button"
                        aria-current={applied ? 'true' : undefined}
                        onMouseEnter={() => onHover(preset)}
                        onFocus={() => onHover(preset)}
                        onBlur={() => onHover(null)}
                        onClick={() => onApply(preset)}
                        className={cn(
                          'flex min-h-[30px] min-w-0 flex-1 items-center gap-2 rounded-[7px] py-1 pl-2.5 pr-8 text-left',
                          selected ? 'bg-[#2A2A2A] font-semibold text-[#ECEAE7]' : 'font-medium text-[#C9C5BF] hover:bg-[#262626]',
                          FOCUS,
                        )}
                      >
                        <span className="min-w-0 flex-1 truncate">{preset.name}</span>
                        {applied && (
                          <span className={cn('flex shrink-0 items-center gap-1 text-[11px] font-semibold text-[#6FBF73]', styles.presetApplied)}>
                            <Check size={12} strokeWidth={2.6} aria-hidden />
                            Applied
                          </span>
                        )}
                        {!applied && preset.source?.notes.length ? (
                          <AlertTriangle size={12} className="shrink-0 text-[#E09A6A]" aria-label="Imported with a note" />
                        ) : null}
                      </button>
                      {!preset.builtIn && keeps && (
                        <div data-preset-menu className="absolute right-1">
                          <button
                            type="button"
                            aria-label={`More for ${preset.name}`}
                            aria-haspopup="menu"
                            aria-expanded={menu === preset.id}
                            onClick={() => setMenu(menu === preset.id ? null : preset.id)}
                            className={cn('grid size-6 place-items-center rounded-md text-[#A19D97] opacity-0 hover:bg-[#333333] focus-visible:opacity-100 group-hover/p:opacity-100', menu === preset.id && 'opacity-100', FOCUS)}
                          >
                            <MoreHorizontal size={14} />
                          </button>
                          {menu === preset.id && (
                            <div role="menu" className="absolute right-0 top-7 z-20 w-40 rounded-lg bg-[#2A2A2A] p-1 shadow-[0_0_0_1px_#3A3A3A,0_12px_30px_rgba(0,0,0,0.5)]">
                              {menuItem('Rename', () => {
                                setMenu(null);
                                setRenaming(preset.id);
                              })}
                              {confirming === preset.id
                                ? menuItem('Delete it?', () => {
                                    setMenu(null);
                                    setConfirming(null);
                                    onDelete([preset], preset.name);
                                  }, true)
                                : menuItem('Delete…', () => setConfirming(preset.id), true)}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
            </div>
          );
        })}
      </div>
      <div className="flex gap-1.5 border-t border-[#303030] px-3.5 py-2.5">
        <QuietButton onClick={onNew} disabled={!keeps} title="Save these edits as a preset (Ctrl Shift N)">
          <Plus size={14} aria-hidden />
          New preset
        </QuietButton>
        <QuietButton onClick={onImport} disabled={!keeps} title="Import presets (Ctrl Shift I)">
          <Upload size={14} aria-hidden />
          Import
        </QuietButton>
      </div>
    </aside>
  );
}

function sourceLine(preset: Preset): string {
  if (preset.builtIn) return 'One of Virgo’s own';
  if (!preset.source) return 'Made in Virgo';
  const file = preset.source.file.split('/').pop() ?? preset.source.file;
  const when = preset.source.importedAt ? new Date(preset.source.importedAt) : null;
  const date = when && !Number.isNaN(when.getTime()) ? ` · imported ${when.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}` : '';
  return `From ${file}${date}`;
}

/** The right column on the Presets tool: what the chosen preset does. */
export function PresetDetail({
  preset,
  histogram,
  details,
  choices,
  onChoices,
  applied,
  onApply,
  onApplyMany,
  canApplyMany,
}: {
  preset: Preset | null;
  /** The preset shown is the one on the photo now, at this amount. */
  applied: boolean;
  histogram: Histogram | null;
  details: string;
  choices: ApplyChoices;
  onChoices: (choices: ApplyChoices) => void;
  onApply: () => void;
  onApplyMany: () => void;
  canApplyMany: boolean;
}) {
  const [open, setOpen] = useState({ changes: true, apply: true });
  const changes = preset ? describeSettings(preset.settings) : [];
  const later = changes.filter((change) => !change.drawn);
  const tick = (label: string, key: 'keepCrop' | 'keepWhiteBalance' | 'keepExposure') => (
    <label className="flex min-h-[26px] items-center gap-2 text-[#C9C5BF]">
      <input type="checkbox" checked={choices[key]} onChange={(event) => onChoices({ ...choices, [key]: event.target.checked })} className="accent-[#E09A6A]" />
      {label}
    </label>
  );
  return (
    <aside aria-label="Preset" className="flex w-[320px] shrink-0 flex-col overflow-y-auto border-l border-[#303030] bg-[#212121]">
      <div className="px-3.5 py-3">
        <HistogramView histogram={histogram} details={details} />
      </div>
      {!preset ? (
        <p className="px-3.5 pb-4 leading-[19px] text-[#A19D97]">
          Point at a preset to see it on this photo; click to apply it. Amount sets how strongly it goes on.
        </p>
      ) : (
        <>
          <div className="px-3.5 pb-2">
            <h2 className="text-sm font-semibold text-[#ECEAE7]">{preset.name}</h2>
            <p className="pt-0.5 text-xs text-[#A19D97]">{sourceLine(preset)}</p>
          </div>
          <Section title="What it changes" open={open.changes} onToggle={() => setOpen((o) => ({ ...o, changes: !o.changes }))}>
            {changes.map((change) => (
              <div key={change.group} className="flex min-h-6 items-center gap-2 text-[#C9C5BF]">
                {change.drawn ? (
                  <Check size={13} strokeWidth={2.6} className="shrink-0 text-[#6FBF73]" aria-label="Shows now" />
                ) : (
                  <Clock size={13} className="shrink-0 text-[#A19D97]" aria-label="Kept for later" />
                )}
                <span className="min-w-0 flex-1 truncate">
                  {change.label} <span className="text-[#A19D97]">· {change.detail}</span>
                </span>
              </div>
            ))}
            {later.length > 0 && (
              <p className="pt-1 text-xs leading-[17px] text-[#A19D97]">
                Settings with a clock are kept with the photo and show once those panels arrive in the editor.
              </p>
            )}
            {preset.source?.notes.map((note) => (
              <div key={note} className="flex items-start gap-2 pt-1 text-[#C9C5BF]">
                <AlertTriangle size={13} className="mt-[3px] shrink-0 text-[#E09A6A]" aria-hidden />
                <span className="leading-[18px]">{note}</span>
              </div>
            ))}
          </Section>
          <Section title="When you apply it" open={open.apply} onToggle={() => setOpen((o) => ({ ...o, apply: !o.apply }))}>
            {tick('Keep my crop', 'keepCrop')}
            {tick('Keep my white balance', 'keepWhiteBalance')}
            {tick('Keep my exposure', 'keepExposure')}
          </Section>
        </>
      )}
      <span className="flex-1" />
      <div className="flex gap-1.5 border-t border-[#303030] px-3.5 py-3">
        {applied ? (
          <span role="status" className={cn('flex h-[30px] flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-[7px] bg-[#2A2A2A] px-3 font-semibold text-[#6FBF73]', styles.presetApplied)}>
            <Check size={14} strokeWidth={2.6} aria-hidden />
            Applied
          </span>
        ) : (
          <QuietButton fill onClick={onApply} disabled={!preset}>Apply to this photo</QuietButton>
        )}
        <QuietButton onClick={onApplyMany} disabled={!preset || !canApplyMany}>Apply to many…</QuietButton>
      </div>
    </aside>
  );
}
