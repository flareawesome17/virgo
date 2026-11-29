'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { Folder, Images, Lock, MoreHorizontal, Plus, Settings2 } from 'lucide-react';
import type { Album, AlbumStatus, Workspace } from '@/api';
import { ComingUpRows } from '@/components/home/parts';
import { Kbd, Panel, Pill } from '@/components/kit';
import { NewAlbumDialog } from '@/components/new-album-dialog';
import { ErrorState } from '@/components/states';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { useAlbums } from '@/hooks/useAlbums';
import { useScheduleEvents } from '@/hooks/useScheduleEvents';
import { isEventUpcoming } from '@/lib/calendar';
import { albumContents, firstName } from '@/lib/workspaces';
import { cn } from '@/lib/utils';
import { WorkspaceSettingsDialog } from './settings-dialog';
import { workspaceCover, workspaceHolds, workspaceTint } from './workspace-card';
import { WorkspaceUpload } from './workspace-upload';

/** Present while the pane shows an Upload: the page's Ctrl U works only then. */
export const PANE_UPLOAD_TRIGGER = '[data-pane-upload] button[aria-haspopup="menu"]';

/**
 * The pane: everything the list leaves, scrolling by itself. It is its own
 * container, so what is inside grows with the room the pane has and not with
 * the window, which the list has taken 360px of.
 */
const PANE = '@container flex min-w-0 flex-1 flex-col overflow-y-auto';

/** What the pane holds, with more air once the pane is wide. */
const PANE_BODY = 'flex flex-col gap-7 p-6 @5xl:gap-9 @5xl:px-11 @5xl:py-9';

/** The photograph: two fifths of the pane, between a size that still reads and one that does not take over. */
const COVER =
  'aspect-[16/10] w-[42%] min-w-[220px] max-w-[520px] shrink-0 overflow-hidden rounded-[14px] @5xl:rounded-[18px]';

/** Open, Upload and "…": a size up from the bar's buttons, and again once the pane is wide. */
const ACTION = 'h-[38px] rounded-[10px] text-sm font-semibold @5xl:h-[46px] @5xl:rounded-xl @5xl:text-base';

/** As many albums across as fit at 240px each. */
const ALBUMS = 'grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-x-5 gap-y-6';

/** A draft says nothing: a status is news once the album has one. */
const ALBUM_STATUS: Partial<Record<AlbumStatus, { label: string; tone: 'good' | 'warm' }>> = {
  review: { label: 'In review', tone: 'warm' },
  delivered: { label: 'Delivered', tone: 'good' },
};

/**
 * False for the first moment after mounting. The pane is made again for each
 * row chosen, and a held arrow key passes through rows faster than any of
 * them is worth asking the server about: only the one stopped on asks.
 */
function useSettled(ms = 120): boolean {
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(true), ms);
    return () => window.clearTimeout(timer);
  }, [ms]);
  return settled;
}

/** One album, led by its photograph, as the web's list leads a workspace by its own. */
function AlbumTile({ album, locked }: { album: Album; locked: boolean }) {
  const status = ALBUM_STATUS[album.status];
  return (
    <Link
      href={`/albums/${album.id}`}
      className="group flex min-w-0 flex-col gap-2.5 rounded-[14px] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
    >
      <span className="grid aspect-[16/10] place-items-center overflow-hidden rounded-[14px] bg-muted">
        {album.cover_url ? (
          // eslint-disable-next-line @next/next/no-img-element -- a signed storage URL, not an asset to optimise
          <img
            src={album.cover_url}
            alt=""
            loading="lazy"
            className="size-full object-cover transition-transform group-hover:scale-[1.02]"
          />
        ) : (
          <Images className="size-7 text-muted-foreground" strokeWidth={1.6} aria-hidden />
        )}
      </span>
      <span className="flex min-w-0 items-start gap-2">
        <span className="flex min-w-0 flex-1 flex-col gap-px">
          <span className="truncate text-sm font-semibold @5xl:text-[15px]">{album.name}</span>
          <span className="truncate text-muted-foreground">{albumContents(album)}</span>
        </span>
        {status ? (
          <Pill tone={status.tone}>{status.label}</Pill>
        ) : locked ? (
          <Lock role="img" aria-label="Private" className="mt-0.5 size-[13px] shrink-0 text-muted-foreground" />
        ) : null}
      </span>
    </Link>
  );
}

function AlbumSkeletons({ count }: { count: number }) {
  return (
    <>
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="flex flex-col gap-2.5">
          <Skeleton className="aspect-[16/10] rounded-[14px]" />
          <Skeleton className="h-3.5 w-2/5" />
          <Skeleton className="h-3 w-1/3" />
        </div>
      ))}
    </>
  );
}

/**
 * The chosen workspace's next three events, as its own page's Overview lists
 * them. Nothing at all once it is known that none is coming.
 */
function ComingUp({ workspaceId, ready }: { workspaceId: string; ready: boolean }) {
  // The query the workspace's page makes, so the two share one answer.
  const { events, isPending, loadFailed } = useScheduleEvents(
    { workspace_id: workspaceId, orderBy: 'event_date', direction: 'desc', limit: 100 },
    { enabled: ready },
  );
  // Pending, not loading: it has not asked yet while the row settles.
  if (isPending && !loadFailed) {
    return <Skeleton className="h-[124px] w-full max-w-[560px] shrink-0 rounded-[14px]" />;
  }

  const upcoming = events
    .filter((e) => isEventUpcoming(e.event_date, e.event_time))
    .sort((a, b) =>
      `${a.event_date} ${a.event_time ?? ''}`.localeCompare(`${b.event_date} ${b.event_time ?? ''}`),
    )
    .slice(0, 3);
  if (upcoming.length === 0) return null;

  return (
    // Held to a width a line of it reads at: three events are not a page.
    <Panel title="Coming up" className="w-full max-w-[560px] shrink-0">
      <ComingUpRows events={upcoming} workspaceNameById={{}} dense />
    </Panel>
  );
}

/**
 * The workspace chosen in the list, with the rest of the window: its cover,
 * what it holds, the ways into it, its albums and what is coming up.
 *
 * This is where the screen is acted from, so it is the larger half: Open and
 * Upload stand beside the photograph, and the albums are tiles to pick by
 * eye, as they are once the workspace is open.
 *
 * Mounted once for each workspace (the list keys it), so a half-chosen
 * upload or an open form never carries over to the next row.
 */
export function DesktopWorkspacePane({
  workspace,
  whose,
  listAlbums,
  uploadOpen,
  onUploadOpenChange,
}: {
  workspace: Workspace;
  /** "Yours · 3 members", or whose it is and what you are in it. */
  whose: string;
  /** The albums the list already has, for a cover before the pane's own arrive. */
  listAlbums: Album[];
  /** The Upload menu, held by the page so that Ctrl U can open it. */
  uploadOpen?: boolean;
  onUploadOpenChange?: (open: boolean) => void;
}) {
  const mine = workspace.is_owner;
  // The query the workspace's page makes, so opening it finds them loaded.
  const settled = useSettled();
  const { albums, isPending, loadFailed, refetch } = useAlbums(
    { workspace_id: workspace.id, limit: 100 },
    { enabled: settled },
  );
  // Pending, not loading: it has not asked yet while the row settles.
  const loading = isPending && !loadFailed;
  const [creatingAlbum, setCreatingAlbum] = useState(false);
  const [editing, setEditing] = useState(false);

  // As the API decides it, the same test the workspace's page makes.
  const uploadable = mine
    ? albums
    : albums.filter((a) => a.my_access === 'upload' || a.my_access === 'manage');
  // A lock only where there is somebody to keep out, as on the workspace's page.
  const hasPeople = workspace.collaborator_count + workspace.pending_count > 0;
  const cover = workspaceCover(workspace, albums.length > 0 ? albums : listAlbums);
  const about = [workspace.archived_at ? 'Archived' : null, whose, workspace.description]
    .filter(Boolean)
    .join(' · ');

  return (
    <aside aria-label={workspace.name} className={PANE}>
      <div className={PANE_BODY}>
        <div className="flex shrink-0 gap-5 @5xl:gap-9">
          <span
            className={cn(COVER, 'grid place-items-center')}
            style={{ backgroundColor: workspaceTint(workspace) }}
          >
            {cover ? (
              // eslint-disable-next-line @next/next/no-img-element -- a signed storage URL, not an asset to optimise
              <img src={cover} alt="" className="size-full object-cover" />
            ) : (
              <Folder
                aria-hidden
                className="size-12"
                strokeWidth={1.6}
                style={{ color: workspace.accent_color || 'var(--primary)' }}
              />
            )}
          </span>

          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <h2 className="text-[22px] font-bold leading-7 @5xl:text-[32px] @5xl:leading-10">
              {workspace.name}
            </h2>
            <p className="text-sm text-secondary-foreground @5xl:text-base">{workspaceHolds(workspace)}</p>
            <p className="line-clamp-3 text-muted-foreground @5xl:text-sm">{about}</p>

            {/* At the foot of the photograph, where the eye lands after the name. */}
            <div className="mt-auto flex gap-2 pt-4 @5xl:gap-3">
              <Link
                href={`/workspaces/${workspace.id}`}
                className={cn(
                  ACTION,
                  // No padding of its own: a flex item's padding is added to its share
                  // of the row, and Open would stand wider than Upload beside it.
                  'inline-flex min-w-0 max-w-[210px] flex-1 items-center justify-center gap-2 bg-foreground text-background outline-none transition-colors hover:bg-foreground/85 focus-visible:ring-3 focus-visible:ring-ring/50',
                )}
              >
                Open
                <Kbd className="bg-transparent px-0 font-medium text-background/70">Enter</Kbd>
              </Link>
              {/* The one filled button. Only with somewhere to put files: an Upload
                  that every album refuses is a button that does nothing. */}
              {(mine || uploadable.length > 0) && (
                <div data-pane-upload className="min-w-0 max-w-[210px] flex-1">
                  <WorkspaceUpload
                    workspaceId={workspace.id}
                    albums={uploadable}
                    loading={loading}
                    onNewAlbum={mine ? () => setCreatingAlbum(true) : undefined}
                    menuOpen={uploadOpen}
                    onMenuOpenChange={onUploadOpenChange}
                    className={cn(ACTION, "w-full px-3 [&_svg:not([class*='size-'])]:size-4")}
                  />
                </div>
              )}
              {/* What the workspace's own page keeps under its "…". A member's page
                  has none, so neither does a member's pane. */}
              {mine && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      variant="secondary"
                      size="icon"
                      className="size-[38px] shrink-0 rounded-[10px] @5xl:size-[46px] @5xl:rounded-xl"
                      aria-label="Workspace options"
                    >
                      <MoreHorizontal className="size-[17px]" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-52">
                    <DropdownMenuItem onSelect={() => setEditing(true)}>
                      <Settings2 />
                      Workspace settings
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </div>
          </div>
        </div>

        <section aria-label="Albums" className="flex shrink-0 flex-col gap-3.5">
          <div className="flex items-baseline gap-2">
            <h2 className="text-[15px] font-bold @5xl:text-[17px]">Albums</h2>
            {!loading && albums.length > 0 && (
              <span className="tabular-nums text-muted-foreground">{albums.length.toLocaleString()}</span>
            )}
          </div>

          {loading ? (
            <div className={ALBUMS}>
              {/* As many as the list says it has, so the page does not jump. */}
              <AlbumSkeletons count={Math.min(workspace.album_count, 6) || 1} />
            </div>
          ) : loadFailed && albums.length === 0 ? (
            <ErrorState message="Could not load these albums." onRetry={() => refetch()} />
          ) : (
            <>
              {albums.length === 0 && (
                <p className="text-muted-foreground">
                  {mine
                    ? 'No albums yet. An album holds one shoot or one delivery.'
                    : `${firstName(workspace.owner.name)} hasn’t shared an album with you yet. They appear here as soon as one is.`}
                </p>
              )}
              {(albums.length > 0 || mine) && (
                <div className={ALBUMS}>
                  {albums.map((album) => (
                    <AlbumTile
                      key={album.id}
                      album={album}
                      locked={
                        mine && hasPeople && (album.shared_with ?? 0) === 0 && (album.offered_to ?? 0) === 0
                      }
                    />
                  ))}
                  {/* In the place the next album will take. */}
                  {mine && (
                    <button
                      type="button"
                      onClick={() => setCreatingAlbum(true)}
                      className="flex aspect-[16/10] flex-col items-center justify-center gap-1.5 self-start rounded-[14px] border-[1.5px] border-dashed border-border text-sm font-semibold text-primary outline-none transition-colors hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50"
                    >
                      <Plus aria-hidden className="size-6" strokeWidth={1.75} />
                      New album
                    </button>
                  )}
                </div>
              )}
            </>
          )}
        </section>

        {/* The schedule is the owner's, on the workspace's page too. */}
        {mine && <ComingUp workspaceId={workspace.id} ready={settled} />}
      </div>

      {mine && (
        <>
          <NewAlbumDialog
            workspaceId={workspace.id}
            open={creatingAlbum}
            onOpenChange={setCreatingAlbum}
          />
          <WorkspaceSettingsDialog
            workspace={workspace}
            albums={albums}
            open={editing}
            onOpenChange={setEditing}
          />
        </>
      )}
    </aside>
  );
}

/** The pane while the list itself is loading: the same shapes, empty. */
export function DesktopWorkspacePaneSkeleton() {
  return (
    <div aria-hidden className={PANE}>
      <div className={PANE_BODY}>
        <div className="flex shrink-0 gap-5 @5xl:gap-9">
          <Skeleton className={COVER} />
          <div className="flex min-w-0 flex-1 flex-col gap-2.5">
            <Skeleton className="h-6 w-1/2" />
            <Skeleton className="h-3.5 w-2/5" />
            <Skeleton className="h-3 w-1/3" />
            <Skeleton className="mt-auto h-[38px] w-full max-w-[420px] rounded-[10px] @5xl:h-[46px]" />
          </div>
        </div>
        <div className={ALBUMS}>
          <AlbumSkeletons count={3} />
        </div>
      </div>
    </div>
  );
}
