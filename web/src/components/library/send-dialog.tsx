'use client';

/**
 * Send to Virgo (L3): which photos, which album (one you have, or a new one
 * with a section per folder), what size and quality, and how much of your
 * space that takes. Sending is queued: it starts at once when online and
 * waits for a connection when not, and carries on after quitting.
 */
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { AlertTriangle, CloudUpload, Loader2, Search, X } from 'lucide-react';
import { formatBytes, type Album, type Workspace } from '@/api';
import { useAuth } from '@/hooks/useAuth';
import { useInfiniteAlbums } from '@/hooks/useAlbums';
import { useUsage } from '@/hooks/useUsage';
import { useWorkspaces } from '@/hooks/useWorkspaces';
import { cn } from '@/lib/utils';
import { FOCUS } from '@/components/editor/edit-panels';
import {
  DEFAULT_LONG_EDGE, DEFAULT_QUALITY, estimateBytes, sectionCounts, sectionFor, SIZE_CHOICES, sizeLabel,
} from '@/lib/library/send-plan';
import type { LibraryPhoto, LibraryRoot, LibrarySend } from '@/lib/library/types';
// Sizes as the rest of Virgo counts them (the status bar, Storage, the plans),
// so the space here matches the space shown everywhere else.
import { countText } from '@/lib/library/view';
import { queueSend } from './sender';
import { useModal } from './use-modal';

type What = 'picks' | 'selected' | 'filter';
type Size = number | null | 'custom';

const CHOICES_KEY = 'virgo.library.send';

/** Yours, or one you were given Upload or Manage on: what the server lets you add to. */
function canAddTo(album: Album, meId: string | undefined): boolean {
  if (album.my_access === undefined || album.my_access === null) return album.user_id === meId;
  return album.my_access === 'owner' || album.my_access === 'upload' || album.my_access === 'manage';
}

function remembered(): { size: Size; custom: number; quality: number } {
  try {
    const saved = JSON.parse(localStorage.getItem(CHOICES_KEY) ?? 'null') as { size?: Size; custom?: number; quality?: number } | null;
    if (saved) {
      return {
        size: saved.size === null || saved.size === 'custom' || typeof saved.size === 'number' ? saved.size : DEFAULT_LONG_EDGE,
        custom: typeof saved.custom === 'number' ? saved.custom : 3000,
        quality: typeof saved.quality === 'number' ? saved.quality : DEFAULT_QUALITY,
      };
    }
  } catch {
    // Choices from an older version: the defaults.
  }
  return { size: DEFAULT_LONG_EDGE, custom: 3000, quality: DEFAULT_QUALITY };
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

function Radio({ on, onChange, title, note }: { on: boolean; onChange: () => void; title: string; note?: string }) {
  return (
    <label className="flex cursor-pointer items-start gap-2">
      <input type="radio" checked={on} onChange={onChange} className="mt-0.5 accent-[#E09A6A]" />
      <span className="flex flex-col gap-px">
        <span className={cn('font-semibold', on ? 'text-[#ECEAE7]' : 'text-[#C9C5BF]')}>{title}</span>
        {note && <span className="text-xs leading-4 text-[#A19D97]">{note}</span>}
      </span>
    </label>
  );
}

function Sub({ children }: { children: React.ReactNode }) {
  return <h3 className="pt-1 text-[11px] font-semibold uppercase tracking-[0.06em] text-[#A19D97]">{children}</h3>;
}

const INPUT = cn('h-[30px] min-w-0 rounded-[7px] bg-[#1C1A18] px-2.5 text-[#ECEAE7] shadow-[inset_0_0_0_1px_#303030]', FOCUS);

export function SendDialog({
  picks,
  selected,
  filtered,
  roots,
  suggestedName,
  onClose,
  onSent,
}: {
  picks: LibraryPhoto[];
  selected: LibraryPhoto[];
  filtered: LibraryPhoto[];
  roots: LibraryRoot[];
  /** The shoot or folder on screen, for a new album's name. */
  suggestedName: string;
  onClose: () => void;
  onSent: (send: LibrarySend) => void;
}) {
  const { user, isAuthenticated } = useAuth();
  const me = user?.id;

  const [what, setWhat] = useState<What>(() => (selected.length > 1 ? 'selected' : picks.length ? 'picks' : 'filter'));
  const [where, setWhere] = useState<'new' | 'existing'>('new');
  const [name, setName] = useState(suggestedName);
  const [chosenWorkspace, setChosenWorkspace] = useState<string | null>(null);
  const [albumId, setAlbumId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [bySection, setBySection] = useState(true);
  const [first] = useState(remembered);
  const [size, setSize] = useState<Size>(first.size);
  const [custom, setCustom] = useState(first.custom);
  const [quality, setQuality] = useState(first.quality);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const dialogRef = useModal<HTMLFormElement>(onClose, !sending);

  // Only your own workspaces can have an album made in them.
  const { workspaces: listed, isLoading: workspacesLoading } = useWorkspaces({ limit: 100, orderBy: 'name', direction: 'asc' }, { enabled: isAuthenticated });
  const workspaces = useMemo(() => listed.filter((w: Workspace) => w.is_owner), [listed]);
  const workspace = workspaces.find((w) => w.id === chosenWorkspace) ?? workspaces[0] ?? null;
  const { albums: albumList, isLoading: albumsLoading, loadFailed: albumsFailed } = useInfiniteAlbums(
    { orderBy: 'updated_at', direction: 'desc', search: search.trim() || undefined },
    { enabled: isAuthenticated && where === 'existing' },
  );
  const albums = useMemo(() => albumList.filter((a) => canAddTo(a, me)), [albumList, me]);
  const album = albums.find((a) => a.id === albumId) ?? null;
  // Albums don't carry their workspace's name; the workspaces list does.
  const workspaceName = (id: string) => listed.find((w) => w.id === id)?.name ?? null;
  const { usage, storageUsedBytes, storageLimitBytes, isAlbumLimitReached, albumLimit } = useUsage({ enabled: isAuthenticated });

  // The photos, less any whose file or drive isn't there.
  const offlineRoots = useMemo(() => new Set(roots.filter((r) => !r.online).map((r) => r.id)), [roots]);
  const chosenAll = what === 'picks' ? picks : what === 'selected' ? selected : filtered;
  const chosen = useMemo(() => chosenAll.filter((p) => !p.missing && !offlineRoots.has(p.root)), [chosenAll, offlineRoots]);
  const leftOut = chosenAll.length - chosen.length;
  const sections = useMemo(() => sectionCounts(chosen, roots), [chosen, roots]);
  const canSection = sections.length > 1;

  const longEdge = size === 'custom' ? Math.min(Math.max(Math.round(custom) || 0, 256), 30_000) : size;
  const need = estimateBytes(chosen, longEdge, quality);
  const each = (edge: number | null) => (chosen.length ? estimateBytes(chosen, edge, quality) / chosen.length : 0);

  // Whose space it takes: yours for a new album or one of yours; the owner's otherwise.
  const yours = where === 'new' || (album ? album.user_id === me : true);
  const free = storageLimitBytes == null ? Infinity : Math.max(0, storageLimitBytes - storageUsedBytes);
  const over = yours && need > free;
  const fits = SIZE_CHOICES.filter((edge): edge is number => edge !== null && edge !== longEdge && estimateBytes(chosen, edge, quality) <= free)
    .sort((a, b) => b - a)[0] ?? null;

  const workspaceFull = where === 'new' && !!workspace && isAlbumLimitReached(workspace.album_total);
  const ready =
    isAuthenticated && !!me && chosen.length > 0 && !sending &&
    (where === 'new' ? !!name.trim() && !!workspace && !workspaceFull : !!album) &&
    (!over || fits !== null);

  const send = async () => {
    if (!ready || !me) return;
    // Over: the largest size that fits instead, as the button says.
    const edge = over ? fits : longEdge;
    setSending(true);
    setProblem(null);
    try {
      localStorage.setItem(CHOICES_KEY, JSON.stringify({ size: over ? fits : size, custom, quality }));
      const made = await queueSend({
        account: me,
        albumId: where === 'existing' ? album!.id : null,
        albumName: where === 'existing' ? album!.name : name.trim(),
        workspaceId: where === 'existing' ? album!.workspace_id : workspace!.id,
        workspaceName: where === 'existing' ? workspaceName(album!.workspace_id) : workspace!.name,
        longEdge: edge,
        quality,
        sections: canSection && bySection,
        photos: chosen.map((p) => ({ id: p.id, section: canSection && bySection ? sectionFor(p, roots) : null })),
      });
      onSent(made);
    } catch (err) {
      setProblem(err instanceof Error ? err.message : 'It couldn’t be queued. Try again.');
      setSending(false);
    }
  };

  const meterUsed = storageLimitBytes ? Math.min(100, (storageUsedBytes / storageLimitBytes) * 100) : 0;
  const meterAdd = storageLimitBytes ? Math.min(100 - meterUsed, (need / storageLimitBytes) * 100) : 0;

  return (
    <div className="absolute inset-0 z-30 flex items-start justify-center overflow-y-auto bg-[rgba(10,8,7,.62)] px-4 py-6">
      <form
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="send-title"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
        className="flex w-full max-w-[560px] flex-col rounded-xl bg-[#262321] text-[13px] text-[#ECEAE7] outline-none shadow-[0_0_0_1px_#3A3431,0_18px_48px_rgba(0,0,0,.6)]"
      >
        <div className="flex items-center gap-2.5 px-[18px] pb-2 pt-4">
          <h2 id="send-title" className="flex-1 text-[17px] font-bold">Send to Virgo</h2>
          <button type="button" aria-label="Close" onClick={onClose} disabled={sending} className={cn('grid size-7 place-items-center rounded-[7px] text-[#C9C5BF] hover:bg-[#2A2A2A]', FOCUS)}>
            <X size={16} />
          </button>
        </div>

        {!isAuthenticated ? (
          <div className="flex flex-col gap-3 px-[18px] pb-5">
            <p className="leading-5 text-[#C9C5BF]">
              Sending puts copies of your edited photos into a Virgo album, for your clients and your team. Sign in to Virgo first; culling and editing go on working without it.
            </p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={onClose} className={cn('h-7 rounded-[7px] px-3 font-semibold text-[#C9C5BF] hover:bg-[#2A2A2A]', FOCUS)}>Not now</button>
              <Link href="/sign-in" className={cn('inline-flex h-7 items-center rounded-[7px] bg-[#A85D35] px-3 font-semibold text-white hover:bg-[#B86A40]', FOCUS)}>Sign in</Link>
            </div>
          </div>
        ) : (
          <>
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

              <Sub>Where</Sub>
              <Radio on={where === 'new'} onChange={() => setWhere('new')} title="A new album" />
              {where === 'new' && (
                <div className="flex flex-col gap-1.5 pb-1 pl-6">
                  <label className="grid grid-cols-[100px_1fr] items-center gap-2.5">
                    <span className="text-[#C9C5BF]">Name</span>
                    <input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} className={INPUT} aria-label="Album name" />
                  </label>
                  <label className="grid grid-cols-[100px_1fr] items-center gap-2.5">
                    <span className="text-[#C9C5BF]">Workspace</span>
                    {workspaces.length ? (
                      <select value={workspace?.id ?? ''} onChange={(e) => setChosenWorkspace(e.target.value)} className={INPUT} aria-label="Workspace">
                        {workspaces.map((w) => (
                          <option key={w.id} value={w.id}>{w.name}{isAlbumLimitReached(w.album_total) ? ' — full' : ''}</option>
                        ))}
                      </select>
                    ) : (
                      <span className="text-xs text-[#A19D97]">
                        {workspacesLoading ? 'Loading your workspaces…' : 'You need a workspace of your own first, or a connection to list yours.'}
                      </span>
                    )}
                  </label>
                  {workspaceFull && (
                    <p className="text-xs leading-4 text-[#E8A39A]">
                      {workspace?.name} has {albumLimit} albums, the most the {usage?.plan ?? 'free'} plan allows in one workspace. Choose another, or{' '}
                      <Link href="/settings/plans" className="font-semibold underline">see plans</Link>.
                    </p>
                  )}
                </div>
              )}
              <Radio on={where === 'existing'} onChange={() => setWhere('existing')} title="An album you have" note="Adds them to it, next to what’s there." />
              {where === 'existing' && (
                <div className="flex flex-col gap-1.5 pb-1 pl-6">
                  <label className={cn('flex items-center gap-2', INPUT)}>
                    <Search size={13} className="shrink-0 text-[#A19D97]" aria-hidden />
                    <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Find an album" className="min-w-0 flex-1 bg-transparent outline-none" aria-label="Find an album" />
                  </label>
                  <div role="listbox" aria-label="Albums" className="flex max-h-44 flex-col overflow-y-auto rounded-lg py-1 shadow-[inset_0_0_0_1px_#303030]">
                    {albums.map((a) => (
                      <button
                        key={a.id}
                        type="button"
                        role="option"
                        aria-selected={a.id === albumId}
                        onClick={() => setAlbumId(a.id)}
                        className={cn('flex min-h-8 items-center gap-2 px-2.5 text-left', a.id === albumId ? 'bg-[#3A2A20] text-[#F3C9A8]' : 'hover:bg-[#2A2A2A]', FOCUS)}
                      >
                        <span className="flex-1 truncate font-semibold">{a.name}</span>
                        <span className="shrink-0 truncate text-xs text-[#A19D97]">{workspaceName(a.workspace_id)}</span>
                      </button>
                    ))}
                    {!albums.length && (
                      <span className="px-2.5 py-2 text-xs text-[#A19D97]">
                        {albumsLoading ? 'Loading your albums…' : albumsFailed ? 'Your albums can’t be listed offline. Make a new one, or wait for a connection.' : search ? 'No album you can add to has that name.' : 'No albums you can add to yet.'}
                      </span>
                    )}
                  </div>
                </div>
              )}
              {canSection && (
                <label className="flex cursor-pointer items-start gap-2 pl-6">
                  <input type="checkbox" checked={bySection} onChange={(e) => setBySection(e.target.checked)} className="mt-0.5 accent-[#E09A6A]" />
                  <span className="flex flex-col">
                    <span className="text-[#ECEAE7]">A section for each folder</span>
                    <span className="text-xs leading-4 text-[#A19D97]">
                      {sections.slice(0, 6).map((s) => `${s.name} ${countText(s.count)}`).join(' · ')}
                      {sections.length > 6 ? ` and ${sections.length - 6} more` : ''}. The client link shows them as chapters.
                    </span>
                  </span>
                </label>
              )}

              <Sub>Size</Sub>
              <div className="flex flex-wrap gap-1.5">
                {SIZE_CHOICES.map((edge) => (
                  <Chip key={String(edge)} on={size === edge} onClick={() => setSize(edge)}>
                    {sizeLabel(edge)}
                    {edge !== 2048 && chosen.length > 0 ? ` · about ${formatBytes(each(edge))} each` : ''}
                  </Chip>
                ))}
                <Chip on={size === 'custom'} onClick={() => setSize('custom')}>Custom…</Chip>
              </div>
              {size === 'custom' && (
                <label className="flex items-center gap-2.5">
                  <span className="text-[#C9C5BF]">Long edge</span>
                  <input type="number" min={256} max={30000} step={1} value={custom} onChange={(e) => setCustom(Number(e.target.value))} className={cn(INPUT, 'w-24 tabular-nums')} aria-label="Long edge in pixels" />
                  <span className="text-[#A19D97]">px · about {formatBytes(each(longEdge))} each</span>
                </label>
              )}
              <label className="grid grid-cols-[100px_1fr_32px] items-center gap-2.5">
                <span className="text-[#C9C5BF]">Quality</span>
                <input type="range" min={60} max={100} step={1} value={quality} onChange={(e) => setQuality(Number(e.target.value))} className="accent-[#E09A6A]" aria-label="JPEG quality" />
                <span className="text-right tabular-nums">{quality}</span>
              </label>

              <Sub>Space on Virgo</Sub>
              {!yours ? (
                <p className="text-xs leading-4 text-[#A19D97]">About {formatBytes(need)} for these. They count against the album owner’s storage, not yours.</p>
              ) : storageLimitBytes ? (
                <>
                  <div className="flex h-2 overflow-hidden rounded-full bg-[#3A3431]" aria-hidden>
                    <div className="bg-[#8A7F78]" style={{ width: `${meterUsed}%` }} />
                    <div className={over ? 'bg-[#D9534F]' : 'bg-[#E09A6A]'} style={{ width: `${meterAdd}%` }} />
                  </div>
                  <div className="flex justify-between text-xs tabular-nums text-[#A19D97]">
                    <span>{formatBytes(storageUsedBytes)} used</span>
                    <span className={over ? 'text-[#F08A72]' : 'text-[#C9C5BF]'}>
                      {over ? `This needs ${formatBytes(need)} · ${formatBytes(free)} free` : `+ about ${formatBytes(need)} for these`}
                    </span>
                    <span>{formatBytes(storageLimitBytes)}</span>
                  </div>
                </>
              ) : (
                <p className="text-xs text-[#A19D97]">About {formatBytes(need)} for these.</p>
              )}
              {over && (
                <div className="flex gap-2 rounded-lg bg-[rgba(217,83,79,.12)] px-3 py-2.5">
                  <AlertTriangle size={14} className="mt-px shrink-0 text-[#F08A72]" aria-hidden />
                  <span className="text-xs leading-[17px] text-[#C9C5BF]">
                    {sizeLabel(longEdge)} needs more space than you have.{' '}
                    {fits !== null ? `${sizeLabel(fits)} fits (about ${formatBytes(estimateBytes(chosen, fits, quality))}). ` : ''}
                    Or send fewer photos, or{' '}
                    <Link href="/settings/plans" className="font-semibold underline">get more space</Link>.
                  </span>
                </div>
              )}
              {problem && <p role="alert" className="text-[#E8A39A]">{problem}</p>}
            </div>

            <div className="mt-2 flex items-center gap-2 border-t border-[#303030] px-[18px] pb-4 pt-3">
              <span className="flex-1 text-xs leading-4 text-[#A19D97]">Sends in the background. Quit or go offline and it picks up where it stopped.</span>
              <button type="button" onClick={onClose} disabled={sending} className={cn('h-7 rounded-[7px] px-3 font-semibold text-[#C9C5BF] hover:bg-[#2A2A2A]', FOCUS)}>Cancel</button>
              <button
                type="submit"
                disabled={!ready}
                className={cn('inline-flex h-7 items-center gap-1.5 rounded-[7px] bg-[#A85D35] px-3 font-semibold text-white hover:bg-[#B86A40] disabled:opacity-35', FOCUS)}
              >
                {sending ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <CloudUpload size={14} aria-hidden />}
                {over && fits !== null ? `Send at ${sizeLabel(fits)} instead` : `Send ${countText(chosen.length)} photo${chosen.length === 1 ? '' : 's'}`}
              </button>
            </div>
          </>
        )}
      </form>
    </div>
  );
}
