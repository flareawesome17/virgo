'use client';

/**
 * The strip above the grid for the round trip (L4): an album on Virgo with
 * how it is kept, the client's picks coming back, and sent photos edited
 * since, with the Update that replaces them in the album in place.
 */
import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Cloud, ExternalLink, Heart, Loader2, RefreshCw, Settings2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { FOCUS } from '@/components/editor/edit-panels';
import type { VirgoAlbum, VirgoAlbumChange } from '@/lib/library/types';
import { sizeLabel } from '@/lib/library/send-plan';
import { countText, type Source } from '@/lib/library/view';

function photosText(n: number): string {
  return `${countText(n)} photo${n === 1 ? '' : 's'}`;
}

function syncedText(at: number | null): string | null {
  if (!at) return null;
  return `synced ${new Date(at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`;
}

function Strip({ tone, children }: { tone: 'client' | 'changed' | 'album'; children: React.ReactNode }) {
  return (
    <div
      role="status"
      className={cn(
        'flex flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-[#303030] px-3.5 py-2 text-[13px]',
        tone === 'client' ? 'bg-[rgba(217,91,107,.1)]' : tone === 'changed' ? 'bg-[rgba(224,154,106,.1)]' : 'bg-[#1E1C1A]',
      )}
    >
      {children}
    </div>
  );
}

function StripButton({ onClick, children, strong, disabled }: { onClick: () => void; children: React.ReactNode; strong?: boolean; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={cn(
        'inline-flex h-[26px] items-center gap-1.5 rounded-[7px] px-2.5 text-xs font-semibold disabled:opacity-40',
        strong ? 'bg-[#A85D35] text-white hover:bg-[#B86A40]' : 'bg-[#2A2A2A] text-[#ECEAE7] hover:bg-[#333]',
        FOCUS,
      )}
    >
      {children}
    </button>
  );
}

function OpenAlbum({ id }: { id: string }) {
  return (
    <Link href={`/albums/${encodeURIComponent(id)}`} className={cn('inline-flex h-[26px] items-center gap-1.5 rounded-[7px] bg-[#2A2A2A] px-2.5 text-xs font-semibold text-[#ECEAE7] hover:bg-[#333]', FOCUS)}>
      <ExternalLink size={12} aria-hidden />Open the album
    </Link>
  );
}

function KeepRow({ title, note, on, disabled, onChange }: { title: string; note: string; on: boolean; disabled?: boolean; onChange: (on: boolean) => void }) {
  return (
    <div className={cn('flex items-start gap-3 border-t border-[#303030] py-2.5', disabled && 'opacity-45')}>
      <div className="min-w-0 flex-1">
        <div className="font-semibold text-[#ECEAE7]">{title}</div>
        <div className="text-xs leading-[17px] text-[#A19D97]">{note}</div>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={title}
        disabled={disabled}
        onClick={() => onChange(!on)}
        className={cn('relative mt-0.5 h-[18px] w-[30px] shrink-0 rounded-full', on ? 'bg-[#E09A6A]' : 'bg-[#3B3B3B]', FOCUS)}
      >
        <span className={cn('absolute top-0.5 size-3.5 rounded-full bg-white transition-[left]', on ? 'left-[14px]' : 'left-0.5')} />
      </button>
    </div>
  );
}

function AlbumSettings({ album, onChange, onClose }: { album: VirgoAlbum; onChange: (change: VirgoAlbumChange) => void; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && onClose();
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('pointerdown', away);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('pointerdown', away);
      window.removeEventListener('keydown', esc);
    };
  }, [onClose]);
  const noFolder = album.root == null;
  return (
    <div
      ref={box}
      role="dialog"
      aria-label={`How ${album.albumName} is kept`}
      className="absolute right-3.5 top-full z-30 mt-1 w-[320px] rounded-xl border border-[#3B3B3B] bg-[#1C1C1C] px-4 pb-3 pt-3 text-[13px] shadow-[0_12px_40px_rgba(0,0,0,.5)]"
    >
      <div className="pb-2 font-semibold">{album.albumName} on Virgo</div>
      <KeepRow
        title="Keep it in step with this folder"
        note={noFolder
          ? 'Its photos came from more than one folder, so there’s no one folder to follow.'
          : 'New picks go up on their own, and edits you change replace the photo in the album.'}
        on={album.keepInStep}
        disabled={noFolder}
        onChange={(keepInStep) => onChange({ keepInStep })}
      />
      <KeepRow
        title="Ask before replacing"
        note="Changed photos wait for Update. Off: they go up as you edit."
        on={album.askFirst}
        disabled={!album.keepInStep}
        onChange={(askFirst) => onChange({ askFirst })}
      />
      <KeepRow
        title="Rejecting a photo takes it out of the album"
        note="Off: rejected photos stay in the album until you remove them there."
        on={album.rejectRemoves}
        disabled={!album.keepInStep}
        onChange={(rejectRemoves) => onChange({ rejectRemoves })}
      />
      <KeepRow
        title="Bring client picks back as picks"
        note="A photo the client picks is picked here too, unless you rejected it."
        on={album.picksBack}
        onChange={(picksBack) => onChange({ picksBack })}
      />
      <p className="pt-1 text-xs leading-[17px] text-[#A19D97]">
        Only the edited JPEGs go up, at the album’s size ({sizeLabel(album.longEdge)}). Your RAW files stay on this computer.
      </p>
    </div>
  );
}

export function RoundTripBar({
  source,
  albums,
  changed,
  changedAlbums,
  clientCount,
  syncing,
  signedIn,
  onSource,
  onUpdate,
  onSync,
  onChange,
}: {
  source: Source;
  albums: VirgoAlbum[];
  /** Photos in this source edited since they were sent. */
  changed: number[];
  /** The albums those are in. */
  changedAlbums: string[];
  /** Photos in this source the client picked. */
  clientCount: number;
  syncing: boolean;
  signedIn: boolean;
  onSource: (source: Source) => void;
  onUpdate: (albumIds: string[], photoIds: number[]) => Promise<void>;
  onSync: () => void;
  onChange: (album: VirgoAlbum, change: VirgoAlbumChange) => void;
}) {
  const [settings, setSettings] = useState(false);
  const [updating, setUpdating] = useState(false);
  const update = async () => {
    setUpdating(true);
    try {
      await onUpdate(changedAlbums, changed);
    } finally {
      setUpdating(false);
    }
  };
  const updateButton = changed.length > 0 && (
    <StripButton strong onClick={() => void update()} disabled={updating || !signedIn}>
      {updating ? <Loader2 size={12} className="animate-spin" aria-hidden /> : <RefreshCw size={12} aria-hidden />}
      Update {countText(changed.length)} in {changedAlbums.length === 1 ? 'the album' : `${changedAlbums.length} albums`}
    </StripButton>
  );

  if (source.kind === 'album') {
    const album = albums.find((a) => a.albumId === source.album);
    if (!album) return null;
    const meta = [
      `${photosText(album.sent)} sent from here`,
      album.client ? `${countText(album.client)} client pick${album.client === 1 ? '' : 's'}` : null,
      album.waiting ? `${countText(album.waiting)} on the way` : null,
      album.keepInStep ? 'kept in step' : null,
      syncedText(album.picksSyncedAt),
    ].filter(Boolean).join(' · ');
    return (
      <div className="relative">
        <Strip tone="album">
          <Cloud size={15} className="shrink-0 text-[#E09A6A]" aria-hidden />
          <span className="font-semibold">{album.albumName} on Virgo</span>
          <span className="min-w-0 flex-1 truncate text-xs text-[#A19D97]">
            {album.gone ? 'Virgo says this album isn’t there any more, or you can’t add to it.' : meta}
          </span>
          {!album.gone && updateButton}
          {!album.gone && (
            <StripButton onClick={() => setSettings((s) => !s)}>
              <Settings2 size={12} aria-hidden />How it’s kept
            </StripButton>
          )}
          {!album.gone && <OpenAlbum id={album.albumId} />}
        </Strip>
        {settings && <AlbumSettings album={album} onChange={(c) => onChange(album, c)} onClose={() => setSettings(false)} />}
      </div>
    );
  }

  if (source.kind === 'client') {
    const picked = albums.filter((a) => a.client > 0 && !a.gone);
    const synced = Math.max(0, ...picked.map((a) => a.picksSyncedAt ?? 0)) || null;
    return (
      <Strip tone="client">
        <Heart size={15} className="shrink-0 text-[#D95B6B]" fill="#D95B6B" aria-hidden />
        <span className="min-w-0 flex-1">
          <b>The client picked {photosText(clientCount)}</b>
          {picked.length > 0 && <> on the client link for {picked.map((a) => a.albumName).join(', ')}</>}
        </span>
        <span className="text-xs text-[#A19D97]">{syncing ? 'Syncing…' : syncedText(synced) ?? 'Picks sync while you’re online'}</span>
        <StripButton onClick={onSync} disabled={syncing || !signedIn}>
          <RefreshCw size={12} className={cn(syncing && 'animate-spin')} aria-hidden />Sync now
        </StripButton>
        {picked.length === 1 && <OpenAlbum id={picked[0].albumId} />}
      </Strip>
    );
  }

  if (!changed.length) return null;
  return (
    <Strip tone="changed">
      <RefreshCw size={15} className="shrink-0 text-[#E09A6A]" aria-hidden />
      <span className="min-w-0 flex-1">
        <b>{countText(changed.length)} sent photo{changed.length === 1 ? '' : 's'} changed</b> since you sent {changed.length === 1 ? 'it' : 'them'}.
        Updating replaces {changed.length === 1 ? 'it' : 'them'} in the album in place: links and the client’s picks stay.
      </span>
      {source.kind !== 'changed' && <StripButton onClick={() => onSource({ kind: 'changed' })}>Show them</StripButton>}
      {updateButton}
    </Strip>
  );
}
