'use client';

import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { GROUPS, changedGroups, crsGroup, type GroupKey } from '@/lib/photo-edit/presets';
import type { Recipe } from '@/lib/photo-edit/recipe';
import { cn } from '@/lib/utils';
import { FOCUS, QuietButton } from './edit-panels';
import { useEditStore } from './edit-store';

/**
 * Save these edits as a preset: a name, a group, and which parts of the edit
 * it carries. Crop and spots start off, since they rarely fit another photo.
 */
export function NewPresetDialog({
  recipe,
  groups,
  defaultGroup,
  onCreate,
  onClose,
}: {
  recipe: Recipe;
  groups: string[];
  defaultGroup: string;
  onCreate: (name: string, group: string, parts: GroupKey[], withLens: boolean) => Promise<void>;
  onClose: () => void;
}) {
  const keptText = useEditStore().presets.keptText;
  const changed = changedGroups(recipe);
  const laterHere = new Set(Object.keys(recipe.crs).map(crsGroup));
  const offered = GROUPS.filter((group) => group.drawn || laterHere.has(group.key));
  const [parts, setParts] = useState<Set<GroupKey>>(() => new Set(changed.filter((key) => key !== 'crop' && key !== 'spots')));
  const [name, setName] = useState('');
  const [group, setGroup] = useState(defaultGroup);
  const [saving, setSaving] = useState(false);
  // Off unless ticked: a preset turns lens corrections on, it never names one lens.
  const lensOn = Number(recipe.crs.LensProfileEnable ?? 0) > 0;
  const [withLens, setWithLens] = useState(false);

  useEffect(() => {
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

  const ready = name.trim() && group.trim() && parts.size > 0 && !saving;
  const save = async () => {
    if (!ready) return;
    setSaving(true);
    try {
      await onCreate(name.trim(), group.trim(), GROUPS.map((g) => g.key).filter((key) => parts.has(key)), withLens && parts.has('optics'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/55 px-4 py-7">
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="new-preset-title"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
        className="flex max-h-full w-full max-w-[460px] flex-col overflow-y-auto rounded-[14px] bg-[#212121] shadow-[0_0_0_1px_#303030,0_24px_60px_rgba(0,0,0,0.6)]"
      >
        <div className="flex items-center gap-2.5 px-5 pb-3 pt-[18px]">
          <h2 id="new-preset-title" className="flex-1 text-[17px] font-bold">New preset</h2>
          <button type="button" aria-label="Close" onClick={onClose} disabled={saving} className={cn('grid size-7 place-items-center rounded-[7px] text-[#C9C5BF] hover:bg-[#2A2A2A]', FOCUS)}>
            <X size={16} />
          </button>
        </div>
        <div className="flex flex-col gap-2.5 px-5">
          <div className="grid grid-cols-[72px_1fr] items-center gap-2">
            <label htmlFor="preset-name" className="text-[#C9C5BF]">Name</label>
            <input
              id="preset-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={120}
              autoFocus
              placeholder="Warm, soft"
              className="h-7 rounded-[7px] bg-[#2A2A2A] px-2.5 text-[#ECEAE7] outline-none placeholder:text-[#6F6B66] focus:ring-2 focus:ring-[#E09A6A]/70"
            />
          </div>
          <div className="grid grid-cols-[72px_1fr] items-center gap-2">
            <label htmlFor="preset-group" className="text-[#C9C5BF]">Group</label>
            <input
              id="preset-group"
              list="preset-groups"
              value={group}
              onChange={(event) => setGroup(event.target.value)}
              maxLength={120}
              className="h-7 rounded-[7px] bg-[#2A2A2A] px-2.5 text-[#ECEAE7] outline-none focus:ring-2 focus:ring-[#E09A6A]/70"
            />
            <datalist id="preset-groups">
              {groups.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </div>
          <fieldset className="pt-1.5">
            <legend className="pb-1 text-[11px] font-semibold uppercase tracking-[0.04em] text-[#A19D97]">It carries</legend>
            {offered.map((group) => (
              <label key={group.key} className="flex min-h-[26px] items-center gap-2 text-[#C9C5BF]">
                <input
                  type="checkbox"
                  checked={parts.has(group.key)}
                  onChange={(event) =>
                    setParts((prev) => {
                      const next = new Set(prev);
                      if (event.target.checked) next.add(group.key);
                      else next.delete(group.key);
                      return next;
                    })
                  }
                  className="accent-[#E09A6A]"
                />
                <span className="flex-1">{group.label}</span>
                <span className="text-xs text-[#A19D97]">{changed.includes(group.key) ? 'changed' : 'as it comes'}</span>
              </label>
            ))}
            {lensOn && parts.has('optics') && (
              <label className="flex min-h-[26px] items-start gap-2 pl-6 text-[#C9C5BF]">
                <input type="checkbox" checked={withLens} onChange={(event) => setWithLens(event.target.checked)} className="mt-[5px] accent-[#E09A6A]" />
                <span className="flex flex-col">
                  <span>Lens corrections</span>
                  <span className="text-xs text-[#A19D97]">Turns them on for each photo, with that photo’s own lens.</span>
                </span>
              </label>
            )}
          </fieldset>
        </div>
        <div className="mt-3 flex items-center gap-2 border-t border-[#303030] px-5 pb-4 pt-3.5">
          <span className="text-xs text-[#A19D97]">{keptText}</span>
          <span className="flex-1" />
          <QuietButton onClick={onClose} disabled={saving}>Cancel</QuietButton>
          <button
            type="submit"
            disabled={!ready}
            className={cn('inline-flex h-7 items-center rounded-[7px] bg-[#A85D35] px-3 text-[13px] font-semibold text-white hover:bg-[#B86A40] disabled:pointer-events-none disabled:opacity-35', FOCUS)}
          >
            {saving ? 'Saving…' : 'Create'}
          </button>
        </div>
      </form>
    </div>
  );
}
