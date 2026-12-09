'use client';

/**
 * The Library's side columns: where the photos come from (folders on this
 * computer, and sets), and what one photo is (its histogram, cull and details).
 */
import { useEffect, useState } from 'react';
import { Flag, FolderOpen, HardDrive, Images, MoreHorizontal, Plus, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { HistogramView } from '@/components/editor/edit-panels';
import { countPixels, type Histogram } from '@/lib/photo-edit/histogram';
import type { LibraryPhoto, LibraryRoot } from '@/lib/library/types';
import { LABELS } from '@/lib/library/xmp';
import {
  bytesText, countText, exposureText, extText, sizeText, takenText, type Source,
} from '@/lib/library/view';
import { previewUrl, thumbUrl } from './library-api';
import { CullButton } from './library-loupe';
import { LABEL_COLOURS } from './library-grid';

function GroupHead({ children, action }: { children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex items-center px-3.5 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-[.04em] text-[#A19D97]">
      <span className="flex-1">{children}</span>
      {action}
    </div>
  );
}

function SourceRow({
  label, count, on, icon, indent = 0, dim = false, badge, onClick, menu,
}: {
  label: string;
  count: string;
  on: boolean;
  icon: React.ReactNode;
  indent?: number;
  dim?: boolean;
  badge?: React.ReactNode;
  onClick: () => void;
  menu?: React.ReactNode;
}) {
  return (
    <div className={cn('group flex min-h-7 items-center rounded-[7px]', on && 'bg-[#2A2A2A]')}>
      <button
        type="button"
        aria-current={on ? 'page' : undefined}
        onClick={onClick}
        className={cn(
          'flex min-h-7 min-w-0 flex-1 items-center gap-2 pr-2.5 text-left',
          on ? 'font-semibold text-[#ECEAE7]' : dim ? 'font-medium text-[#A19D97]' : 'font-medium text-[#C9C5BF] hover:text-[#ECEAE7]',
        )}
        style={{ paddingLeft: 10 + indent * 16 }}
      >
        <span className={on ? 'text-[#E09A6A]' : 'text-[#A19D97]'}>{icon}</span>
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {badge}
        <span className="text-xs tabular-nums text-[#A19D97]">{count}</span>
      </button>
      {menu}
    </div>
  );
}

export function SourcesPanel({
  roots,
  photos,
  source,
  onSource,
  onAdd,
  onRootMenu,
}: {
  roots: LibraryRoot[];
  photos: LibraryPhoto[];
  source: Source;
  onSource: (source: Source) => void;
  onAdd: () => void;
  onRootMenu: (root: LibraryRoot, anchor: HTMLElement) => void;
}) {
  const picks = photos.reduce((n, p) => n + (p.flag === 1 && !p.missing ? 1 : 0), 0);
  const total = roots.reduce((n, r) => n + r.count, 0);
  const isRoot = (id: number, dir: string | null) => source.kind === 'root' && source.root === id && source.dir === dir;
  return (
    <nav aria-label="Sources" className="flex flex-col gap-px overflow-y-auto px-1 pb-3 pt-1 text-[13px]">
      <GroupHead
        action={
          <button type="button" aria-label="Add a folder" title="Add a folder" onClick={onAdd} className="grid size-5 place-items-center rounded text-[#A19D97] hover:text-[#ECEAE7]">
            <Plus size={14} aria-hidden />
          </button>
        }
      >
        On this computer
      </GroupHead>
      {roots.length > 1 && (
        <SourceRow label="All photos" count={countText(total)} on={source.kind === 'all'} icon={<Images size={14} aria-hidden />} onClick={() => onSource({ kind: 'all' })} />
      )}
      {roots.map((r) => (
        <div key={r.id} className="flex flex-col gap-px">
          <SourceRow
            label={r.name}
            count={countText(r.count)}
            on={isRoot(r.id, null)}
            icon={r.online ? <FolderOpen size={14} aria-hidden /> : <HardDrive size={14} aria-hidden />}
            dim={!r.online}
            badge={!r.online ? <span className="whitespace-nowrap rounded bg-[#2A2A2A] px-1.5 py-px text-[11px] font-semibold text-[#A19D97]">Drive not connected</span> : undefined}
            onClick={() => onSource({ kind: 'root', root: r.id, dir: null })}
            menu={
              <button
                type="button"
                aria-label={`More for ${r.name}`}
                onClick={(e) => onRootMenu(r, e.currentTarget)}
                className="mr-1 grid size-6 place-items-center rounded text-[#A19D97] opacity-0 hover:text-[#ECEAE7] focus-visible:opacity-100 group-hover:opacity-100"
              >
                <MoreHorizontal size={14} aria-hidden />
              </button>
            }
          />
          {r.folders.filter((f) => f.dir).map((f) => (
            <SourceRow
              key={f.dir}
              label={f.dir.split('/').pop() ?? f.dir}
              count={countText(f.count)}
              on={isRoot(r.id, f.dir)}
              icon={<FolderOpen size={14} aria-hidden />}
              indent={f.dir.split('/').length}
              dim={!r.online}
              onClick={() => onSource({ kind: 'root', root: r.id, dir: f.dir })}
            />
          ))}
        </div>
      ))}
      {roots.length === 0 && (
        <p className="px-3.5 py-1 text-xs leading-[17px] text-[#A19D97]">Add a folder of RAWs to start. They stay where they are.</p>
      )}
      <GroupHead>Sets</GroupHead>
      <SourceRow label="Picks" count={countText(picks)} on={source.kind === 'picks'} icon={<Flag size={14} aria-hidden />} onClick={() => onSource({ kind: 'picks' })} />
    </nav>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border-t border-[#303030] px-3.5 py-3">
      <h2 className="pb-2 text-[13px] font-semibold text-[#ECEAE7]">{title}</h2>
      {children}
    </section>
  );
}

/** The histogram of the photo as the grid sees it: from its thumbnail, or its preview. */
function useHistogram(photo: LibraryPhoto | null): Histogram | null {
  const [made, setMade] = useState<{ url: string; histogram: Histogram } | null>(null);
  const url = photo ? (photo.thumb ? thumbUrl(photo) : photo.pw ? previewUrl(photo) : null) : null;
  useEffect(() => {
    if (!url) return;
    let stopped = false;
    void (async () => {
      try {
        const blob = await (await fetch(url)).blob();
        const bitmap = await createImageBitmap(blob, { resizeWidth: 256, resizeQuality: 'low' });
        const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
        const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
        ctx.drawImage(bitmap, 0, 0);
        bitmap.close();
        const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        if (!stopped) setMade({ url, histogram: countPixels(new Uint8Array(pixels.buffer)) });
      } catch {
        // No histogram for a photo that will not load; the rest still shows.
      }
    })();
    return () => {
      stopped = true;
    };
  }, [url]);
  return made && made.url === url ? made.histogram : null;
}

export function PhotoPanel({
  photo,
  count,
  folderName,
  onFlag,
  onRating,
  onLabel,
}: {
  photo: LibraryPhoto | null;
  /** How many are selected, when more than one. */
  count: number;
  folderName: string | null;
  onFlag: (flag: -1 | 0 | 1) => void;
  onRating: (n: number) => void;
  onLabel: (label: string | null) => void;
}) {
  const histogram = useHistogram(photo);
  if (!photo) {
    return <div className="px-3.5 py-4 text-[13px] text-[#A19D97]">Choose a photo to see its details.</div>;
  }
  const details: [string, string | null][] = [
    ['Taken', takenText(photo.taken)],
    ['Camera', photo.camera],
    ['Lens', photo.lens],
    ['Size', sizeText(photo)],
    ['File', `${bytesText(photo.size)} · ${extText(photo.name)}`],
    ['Folder', folderName],
  ];
  return (
    <div className="text-[13px]">
      <div className="px-3.5 py-3">
        <HistogramView histogram={histogram} details={exposureText(photo)} />
      </div>
      <Section title={count > 1 ? `${countText(count)} photos selected` : 'This photo'}>
        <div className="flex flex-col gap-2">
          {count <= 1 && <div className="truncate font-semibold text-[#ECEAE7]">{photo.name}</div>}
          <div className="flex items-center gap-1.5">
            <CullButton on={photo.flag === 1} onClick={() => onFlag(photo.flag === 1 ? 0 : 1)} label="Pick" icon={<Flag size={13} aria-hidden />} />
            <CullButton on={photo.flag === -1} onClick={() => onFlag(photo.flag === -1 ? 0 : -1)} label="Reject" icon={<X size={13} aria-hidden />} iconOnly />
            <span className="flex-1" />
            <span className="flex" role="radiogroup" aria-label="Stars">
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  type="button"
                  role="radio"
                  aria-checked={photo.rating === n}
                  aria-label={`${n} star${n === 1 ? '' : 's'}`}
                  onClick={() => onRating(photo.rating === n ? 0 : n)}
                  className="px-px"
                >
                  <span className={cn('block text-[15px] leading-none', n <= photo.rating ? 'text-[#E8C36A]' : 'text-[#454545] hover:text-[#A19D97]')}>★</span>
                </button>
              ))}
            </span>
          </div>
          <div className="flex gap-1.5" role="radiogroup" aria-label="Colour label">
            {LABELS.map((l, i) => (
              <button
                key={l}
                type="button"
                role="radio"
                aria-checked={photo.label === l}
                aria-label={`${l}${i < 4 ? ` (${i + 6})` : ''}`}
                title={`${l}${i < 4 ? ` (${i + 6})` : ''}`}
                onClick={() => onLabel(photo.label === l ? null : l)}
                className={cn('size-[18px] rounded', photo.label === l ? 'shadow-[0_0_0_2px_#161311,0_0_0_3px_#ECEAE7]' : 'opacity-35 hover:opacity-70')}
                style={{ background: LABEL_COLOURS[l] }}
              />
            ))}
          </div>
        </div>
      </Section>
      <Section title="Details">
        {details.filter(([, v]) => v).map(([k, v]) => (
          <div key={k} className="grid min-h-[22px] grid-cols-[70px_1fr] gap-2">
            <span className="text-[#A19D97]">{k}</span>
            <span className="min-w-0 break-words text-[#C9C5BF]">{v}</span>
          </div>
        ))}
      </Section>
    </div>
  );
}
