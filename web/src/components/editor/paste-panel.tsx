'use client';

import { GROUPS, type GroupKey } from '@/lib/photo-edit/presets';
import { QuietButton } from './edit-panels';

/**
 * Paste to many: board 183. The photos are picked in the filmstrip; this
 * says what goes onto them.
 */
export function PastePanel({
  title,
  from,
  available,
  chosen,
  onChosen,
  count,
  busy,
  onPaste,
  onCancel,
  onPickAll,
}: {
  title: string;
  /** "From IMG_0412." or "Golden 02 at 80%." */
  from: string;
  /** Groups the source has to give. */
  available: GroupKey[];
  chosen: Set<GroupKey>;
  onChosen: (chosen: Set<GroupKey>) => void;
  count: number;
  busy: boolean;
  onPaste: () => void;
  onCancel: () => void;
  onPickAll: () => void;
}) {
  const offered = GROUPS.filter((group) => available.includes(group.key));
  return (
    <aside aria-label="Paste to many" className="flex w-[320px] shrink-0 flex-col overflow-y-auto border-l border-[#303030] bg-[#212121]">
      <div className="px-3.5 pb-1.5 pt-3.5">
        <h2 className="text-[15px] font-bold">{title}</h2>
        <p className="pt-1 text-xs leading-[17px] text-[#A19D97]">
          {from} Pick the photos in the strip below; Shift-click picks a run.{' '}
          <button type="button" onClick={onPickAll} className="font-semibold text-[#E09A6A] hover:underline">Pick all</button>
        </p>
      </div>
      <div className="flex flex-col px-3.5">
        {offered.map((group) => (
          <label key={group.key} className="flex min-h-7 items-center gap-2 text-[#C9C5BF]">
            <input
              type="checkbox"
              checked={chosen.has(group.key)}
              onChange={(event) => {
                const next = new Set(chosen);
                if (event.target.checked) next.add(group.key);
                else next.delete(group.key);
                onChosen(next);
              }}
              className="accent-[#E09A6A]"
            />
            <span className={chosen.has(group.key) ? 'flex-1 text-[#ECEAE7]' : 'flex-1'}>{group.label}</span>
            {group.key === 'crop' && !chosen.has('crop') && <span className="text-xs text-[#A19D97]">off: shapes differ</span>}
            {!group.drawn && <span className="text-xs text-[#A19D97]">kept for later</span>}
          </label>
        ))}
        {offered.length === 0 && <p className="py-1 text-[#A19D97]">There are no edits to paste yet.</p>}
      </div>
      <div className="flex gap-1.5 px-3.5 py-2.5">
        <QuietButton fill onClick={onPaste} disabled={busy || count === 0 || chosen.size === 0}>
          {busy ? 'Pasting…' : `Paste to ${count}`}
        </QuietButton>
        <QuietButton onClick={onCancel} disabled={busy}>Cancel</QuietButton>
      </div>
      <p className="px-3.5 pb-3 text-xs leading-[17px] text-[#A19D97]">Each photo keeps its own history, so one Undo takes it back.</p>
    </aside>
  );
}
