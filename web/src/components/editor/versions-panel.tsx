'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { MoreHorizontal, Plus } from 'lucide-react';
import { toast } from 'sonner';
import { ApiError } from '@/api';
import type { PhotoEditVersion } from '@/api/endpoints/photoEdits';
import { freshRecipe, isDefaultRecipe, normaliseRecipe, sameRecipe, type Recipe } from '@/lib/photo-edit/recipe';
import { cn } from '@/lib/utils';
import { FOCUS } from './edit-panels';
import { useEditStore } from './edit-store';

const versionsKey = (key: string) => ['photo-edit-versions', key] as const;

/** The longest a version's name may be; the server says the same. */
const MAX_NAME = 80;

function savedAt(iso: string): string {
  const date = new Date(iso);
  const today = new Date().toDateString() === date.toDateString();
  return today
    ? `Saved ${date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
    : `Saved ${date.toLocaleDateString([], { month: 'short', day: 'numeric' })}`;
}

function problem(error: unknown, fallback: string): string {
  return error instanceof ApiError && error.status < 500 ? error.message : fallback;
}

/**
 * A photo's versions: named snapshots of its edit, above History (board 176).
 * Choosing one makes it the edit, as a history step, so it can be undone.
 * A version changes only through its menu; editing after choosing one
 * leaves it as it was saved.
 */
export function VersionsPanel({
  fileKey,
  recipe,
  onChoose,
  askNew = 0,
}: {
  /** Counts up each time Ctrl N asks for a new version, which opens the naming field. */
  askNew?: number;
  fileKey: string;
  /** The edit as it stands, committed. */
  recipe: Recipe;
  onChoose: (recipe: Recipe, label: string) => void;
}) {
  const queryClient = useQueryClient();
  const editStore = useEditStore();
  const query = useQuery({
    queryKey: versionsKey(fileKey),
    queryFn: () => editStore.versions(fileKey),
    staleTime: 60_000,
    retry: (count, error) => !(error instanceof ApiError && error.status >= 400 && error.status < 500) && count < 2,
  });
  const [adding, setAdding] = useState(false);
  // Ctrl N: the naming field opens, as the + button opens it.
  const [seenAsk, setSeenAsk] = useState(askNew);
  if (askNew !== seenAsk) {
    setSeenAsk(askNew);
    setAdding(true);
  }
  const [renaming, setRenaming] = useState<string | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const versions = useMemo(() => query.data ?? [], [query.data]);
  const recipes = useMemo(() => new Map(versions.map((version) => [version.id, normaliseRecipe(version.recipe)])), [versions]);

  useEffect(() => {
    if (!menu) return;
    const close = (event: PointerEvent) => {
      if (!(event.target as HTMLElement).closest('[data-version-menu]')) {
        setMenu(null);
        setConfirming(null);
      }
    };
    window.addEventListener('pointerdown', close);
    return () => window.removeEventListener('pointerdown', close);
  }, [menu]);

  // A server without versions answers 404: leave the list out rather than show an error.
  if (query.isError) return null;

  const store = (update: (list: PhotoEditVersion[]) => PhotoEditVersion[]) =>
    queryClient.setQueryData<PhotoEditVersion[]>(versionsKey(fileKey), (list) => update(list ?? []));

  const run = async (work: () => Promise<void>, fallback: string) => {
    setBusy(true);
    try {
      await work();
    } catch (error) {
      toast.error(problem(error, fallback));
    } finally {
      setBusy(false);
    }
  };

  const add = (name: string) =>
    run(async () => {
      const made = await editStore.addVersion(fileKey, name, recipe as unknown as Record<string, unknown>);
      store((list) => [...list, made]);
    }, 'Couldn’t save that version. Try again.');

  const change = (version: PhotoEditVersion, changes: { name?: string; recipe?: Record<string, unknown> }) =>
    run(async () => {
      const changed = await editStore.updateVersion(version.id, changes);
      store((list) => list.map((item) => (item.id === changed.id ? changed : item)));
    }, 'Couldn’t change that version. Try again.');

  const remove = (version: PhotoEditVersion) =>
    run(async () => {
      await editStore.deleteVersion(version.id);
      store((list) => list.filter((item) => item.id !== version.id));
    }, 'Couldn’t delete that version. Try again.');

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

  const nameField = (defaultValue: string, label: string, onDone: (name: string | null) => void) => (
    <form
      className="mx-2 flex min-h-[38px] items-center px-1"
      onSubmit={(event) => {
        event.preventDefault();
        const name = new FormData(event.currentTarget).get('name');
        onDone(typeof name === 'string' && name.trim() ? name.trim() : null);
      }}
    >
      <input
        name="name"
        defaultValue={defaultValue}
        maxLength={MAX_NAME}
        autoFocus
        onFocus={(event) => event.currentTarget.select()}
        aria-label={label}
        onBlur={(event) => event.currentTarget.form?.requestSubmit()}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            onDone(null);
          }
        }}
        className="h-7 w-full rounded-[7px] bg-[#2A2A2A] px-2 text-[#ECEAE7] outline-none ring-2 ring-[#E09A6A]/70"
      />
    </form>
  );

  const row = (id: string, name: string, line: string, current: boolean, onClick: () => void, extra?: ReactNode) => (
    <li key={id} className="group/v relative">
      <button
        type="button"
        aria-current={current ? 'true' : undefined}
        onClick={onClick}
        disabled={busy}
        className={cn(
          'mx-2 flex w-[calc(100%-16px)] flex-col rounded-[7px] px-2 py-1 pr-8 text-left',
          current ? 'bg-[#2A2A2A] text-[#ECEAE7]' : 'text-[#C9C5BF] hover:bg-[#262626]',
          FOCUS,
        )}
      >
        <span className={cn('truncate', current ? 'font-semibold' : 'font-medium')}>{name}</span>
        <span className="truncate text-[11px] text-[#A19D97]">{line}</span>
      </button>
      {extra}
    </li>
  );

  const original = isDefaultRecipe(recipe);

  return (
    <section aria-label="Versions" className="flex max-h-[45%] shrink-0 flex-col border-b border-[#303030] pb-2">
      <div className="flex items-center pl-3.5 pr-2 pt-3 pb-1.5">
        <h2 className="flex-1 text-xs font-semibold uppercase tracking-[0.04em] text-[#A19D97]">Versions</h2>
        <button
          type="button"
          aria-label="Save this as a version"
          title="Save this as a version"
          disabled={busy || query.isLoading}
          onClick={() => setAdding(true)}
          className={cn('grid size-6 place-items-center rounded-md text-[#A19D97] hover:bg-[#2A2A2A] hover:text-[#ECEAE7] disabled:opacity-35', FOCUS)}
        >
          <Plus size={14} />
        </button>
      </div>
      <ol className="min-h-0 flex-1 overflow-y-auto">
        {row('original', 'Original', original ? 'Editing now' : 'As it came', original, () => {
          if (!original) onChoose(freshRecipe(), 'Original');
        })}
        {versions.map((version) => {
          if (renaming === version.id) {
            return (
              <li key={version.id}>
                {nameField(version.name, 'Version name', (name) => {
                  setRenaming(null);
                  if (name && name !== version.name) void change(version, { name });
                })}
              </li>
            );
          }
          const saved = recipes.get(version.id)!;
          const current = sameRecipe(saved, recipe);
          return row(
            version.id,
            version.name,
            current ? 'Editing now' : savedAt(version.updatedAt),
            current,
            () => {
              if (!current) onChoose(saved, `Version ${version.name}`);
            },
            <div data-version-menu className="absolute right-3 top-1.5">
              <button
                type="button"
                aria-label={`More for ${version.name}`}
                aria-haspopup="menu"
                aria-expanded={menu === version.id}
                onClick={() => setMenu(menu === version.id ? null : version.id)}
                className={cn('grid size-6 place-items-center rounded-md text-[#A19D97] opacity-0 hover:bg-[#333333] focus-visible:opacity-100 group-hover/v:opacity-100', menu === version.id && 'opacity-100', FOCUS)}
              >
                <MoreHorizontal size={14} />
              </button>
              {menu === version.id && (
                <div role="menu" className="absolute right-0 top-7 z-20 w-52 rounded-lg bg-[#2A2A2A] p-1 shadow-[0_0_0_1px_#3A3A3A,0_12px_30px_rgba(0,0,0,0.5)]">
                  {menuItem('Rename', () => {
                    setMenu(null);
                    setRenaming(version.id);
                  })}
                  {!current &&
                    menuItem('Update to these edits', () => {
                      setMenu(null);
                      void change(version, { recipe: recipe as unknown as Record<string, unknown> });
                    })}
                  {confirming === version.id
                    ? menuItem('Delete it?', () => {
                        setMenu(null);
                        setConfirming(null);
                        void remove(version);
                      }, true)
                    : menuItem('Delete…', () => setConfirming(version.id), true)}
                </div>
              )}
            </div>,
          );
        })}
        {adding && (
          <li>
            {nameField(`Version ${versions.length + 1}`, 'Name for this version', (name) => {
              setAdding(false);
              if (name) void add(name);
            })}
          </li>
        )}
      </ol>
    </section>
  );
}
