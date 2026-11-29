'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from 'react';
import { Archive, ChevronDown, Folder, FolderOpen, Plus, Search } from 'lucide-react';
import type { Album, MediaAccess, Workspace } from '@/api';
import { PageHeader } from '@/components/app-shell';
import { FilterChip, HintBar, Pill } from '@/components/kit';
import { useCreate } from '@/components/shell/create';
import { EmptyState, ErrorState } from '@/components/states';
import { WorkspaceInvitations } from '@/components/workspace-invitations';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { IS_WINDOWS } from '@/lib/desktop';
import { plural, relativeTime, roleInSentence } from '@/lib/workspaces';
import { cn } from '@/lib/utils';
import {
  DesktopWorkspacePane,
  DesktopWorkspacePaneSkeleton,
  PANE_UPLOAD_TRIGGER,
} from './desktop-workspace-pane';
import { workspaceCover, workspaceHolds, workspaceTint, yoursLine } from './workspace-card';

// The page's own two choices, as it keeps them.
type Scope = 'all' | 'yours' | 'shared';
type Sort = 'last_activity_at' | 'name' | 'created_at';

/** The orders the API can put the list in, and nothing else: by activity, by name and by age. */
const SORTS: { value: Sort; label: string }[] = [
  { value: 'last_activity_at', label: 'Last activity' },
  { value: 'name', label: 'Name' },
  { value: 'created_at', label: 'Newest' },
];

/** The list's column while the chosen workspace has the rest of the sheet. */
const LIST_BESIDE = 'w-[360px] shrink-0 border-r border-border';

/** Under this much sheet the workspace goes, and the list has the width. */
const PANE_FROM = 1000;

/** The key beside N and U, as the title bar names it beside K. */
const MOD = IS_WINDOWS ? 'Ctrl ' : '⌘';

/**
 * Anything open over the page: its keys are its own while it is. The list of
 * workspaces is a listbox too, and is the one that is not over anything.
 */
const OVERLAY =
  '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]:not([data-workspace-list])';

/** Whether a key press landed somewhere that takes typing. */
function isTyping(target: EventTarget | null): boolean {
  const el = target instanceof Element ? target : null;
  return !!el?.closest(
    'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]',
  );
}

/** Whether Enter already means something where it landed: a button or a link has its own. */
function takesEnter(target: EventTarget | null): boolean {
  const el = target instanceof Element ? target : null;
  return !!el?.closest('a[href], button, summary, [role="button"], [role="menuitem"], [role="tab"]');
}

/** Whether an element is at least this wide, kept true as the window is resized. */
function useWidthAtLeast(element: HTMLElement | null, min: number): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      if (!element) return () => {};
      const observer = new ResizeObserver(onChange);
      observer.observe(element);
      return () => observer.disconnect();
    },
    [element],
  );
  return useSyncExternalStore(
    subscribe,
    () => (element ? element.clientWidth >= min : false),
    () => false,
  );
}

/** What a member can do across the albums they were given, if it is one thing. */
function sharedAccess(workspace: Workspace, albums: Album[]): string | null {
  const mine = albums.filter(
    (a) => a.workspace_id === workspace.id && a.my_access && a.my_access !== 'owner',
  );
  if (mine.length === 0) return null;
  const levels = new Set(mine.map((a) => a.my_access as MediaAccess));
  const count = plural(mine.length, 'album');
  if (levels.size > 1) return count;
  const [level] = [...levels];
  const verb = { view: 'view', download: 'download from', upload: 'upload to', manage: 'manage' }[level];
  return `${verb} ${count}`;
}

/**
 * Whose a workspace is, in the web tile's words: "Yours · 3 members", or its
 * owner and what you are in it. The tile builds the member's half inside
 * itself, so that half is said again here, word for word.
 */
function whoseLine(workspace: Workspace, albums: Album[]): string {
  if (workspace.is_owner) return yoursLine(workspace);
  return [
    workspace.owner.name,
    `you’re ${roleInSentence(workspace.my_role, true)}`,
    sharedAccess(workspace, albums),
  ]
    .filter(Boolean)
    .join(' · ');
}

/**
 * A row's second line: what the workspace holds, after its owner's name when
 * it is somebody else's. Your own say nothing of whose they are: in a list
 * that is mostly yours, "Yours" on every row tells nothing apart, and the
 * workspace beside the list says it in full.
 */
function rowLine(workspace: Workspace): string {
  const holds = workspaceHolds(workspace);
  return workspace.is_owner ? holds : `${workspace.owner.name} · ${holds}`;
}

/** The list's order, as one small menu over it. */
function SortMenu({
  sort,
  onSort,
  onChosen,
}: {
  sort: Sort;
  onSort: (sort: Sort) => void;
  /** After an order is picked and the menu has gone: where focus should go. */
  onChosen: () => void;
}) {
  const label = SORTS.find((s) => s.value === sort)?.label ?? SORTS[0].label;
  // Whether the menu is closing because an order was picked, not put away.
  const picked = useRef(false);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`Sort by: ${label}`}
          className="inline-flex shrink-0 items-center gap-1 rounded text-foreground outline-none transition-colors hover:text-primary focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {label}
          <ChevronDown aria-hidden className="size-3.5" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="w-44"
        // Back to the list once an order is picked. Left on the menu's own
        // button, the next arrow key would open the menu again and not move
        // through the workspaces just put in order.
        onCloseAutoFocus={(event) => {
          if (!picked.current) return;
          picked.current = false;
          event.preventDefault();
          onChosen();
        }}
      >
        <DropdownMenuLabel>Sort by</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={sort}
          onValueChange={(value) => {
            picked.current = true;
            onSort(value as Sort);
          }}
        >
          {SORTS.map((s) => (
            <DropdownMenuRadioItem key={s.value} value={s.value}>
              {s.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Rows in the shape of the ones on their way. */
function RowSkeletons() {
  return (
    <>
      {[0, 1, 2, 3, 4].map((i) => (
        <div key={i} aria-hidden className="flex h-16 items-center gap-3 px-2.5">
          <Skeleton className="h-10 w-[52px] shrink-0 rounded-lg" />
          <span className="flex flex-1 flex-col gap-2">
            <Skeleton className="h-3.5 w-2/5" />
            <Skeleton className="h-3 w-3/5" />
          </span>
        </div>
      ))}
    </>
  );
}

/**
 * Workspaces in the desktop app: a short list to move through, and the one
 * chosen given the rest of the window.
 *
 * It was a table across the window with the chosen workspace in a 320px strip
 * at its far edge. Most people have a handful of workspaces, so the table was
 * mostly empty while the part they act from (Open, Upload, the albums) was
 * the smallest thing on the screen. Now each workspace is one two-line row,
 * and its photograph, its ways in and its albums have the room.
 *
 * The page keeps the queries, the filter, the order and the search; this
 * only lays them out, and keeps which row is chosen.
 */
export function DesktopWorkspaces({
  archived,
  workspaces,
  shown,
  albums,
  loading,
  failed,
  onRetry,
  scopes,
  scoped,
  scope,
  onScope,
  counts,
  sort,
  onSort,
  search,
  onSearch,
  onShowAll,
  archivedCount,
  deletedCount,
}: {
  /** The archive, not the list. */
  archived: boolean;
  /** Everything loaded, before the filter and the search. */
  workspaces: Workspace[];
  /** What the filter and the search leave: the rows. */
  shown: Workspace[];
  /** For covers, and for what a member can do in the albums shared with them. */
  albums: Album[];
  loading: boolean;
  failed: boolean;
  onRetry: () => void;
  scopes: { value: Scope; label: string }[];
  /** Whether there is anything for the chips to tell apart. */
  scoped: boolean;
  scope: Scope;
  onScope: (scope: Scope) => void;
  counts: Record<Scope, number>;
  sort: Sort;
  onSort: (sort: Sort) => void;
  search: string;
  onSearch: (search: string) => void;
  onShowAll: () => void;
  archivedCount: number;
  deletedCount: number;
}) {
  const router = useRouter();
  const create = useCreate();
  // In state, not a ref: the width is read from it while rendering.
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const roomy = useWidthAtLeast(root, PANE_FROM);

  // One row is always chosen: the one last picked while it is still listed,
  // else the first. Worked out, not stored, so a search that drops the chosen
  // row moves the choice with it and needs no effect to do so.
  const [chosenId, setChosenId] = useState<string | null>(null);
  const chosen = shown.find((w) => w.id === chosenId) ?? shown[0] ?? null;
  // Whose Upload menu is open, by workspace: moving the choice closes it.
  const [uploadFor, setUploadFor] = useState<string | null>(null);

  const openWorkspace = (id: string) => router.push(`/workspaces/${id}`);
  // Through Create, as its menu does, so the plan's limit is checked first.
  const newWorkspace = () => create.open('workspace');

  // The page's keys: the arrows move the choice, Enter opens it, and with
  // Ctrl, N starts a workspace and U an upload to the one chosen.
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented) return;
    if (isTyping(event.target) || document.querySelector(OVERLAY)) return;
    const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
    const held = event.ctrlKey || event.metaKey;

    if (held && !event.altKey && !event.shiftKey) {
      if (key === 'n') {
        event.preventDefault();
        if (!event.repeat) newWorkspace();
      } else if (key === 'u') {
        // Only where the pane shows an Upload: the key does what the button does.
        if (!chosen || !root?.querySelector(PANE_UPLOAD_TRIGGER)) return;
        event.preventDefault();
        if (!event.repeat) setUploadFor(chosen.id);
      }
      return;
    }
    if (held || event.altKey || event.shiftKey || !chosen) return;

    if (key === 'ArrowDown' || key === 'ArrowUp') {
      event.preventDefault();
      const at = shown.findIndex((w) => w.id === chosen.id) + (key === 'ArrowDown' ? 1 : -1);
      const next = shown[Math.min(shown.length - 1, Math.max(0, at))];
      setChosenId(next.id);
      const row = root?.querySelector<HTMLElement>(`[data-row="${CSS.escape(next.id)}"]`);
      if (!row) return;
      // Focus goes along only when a row had it: a press from anywhere else
      // on the page moves the choice without taking focus from where it was.
      if (document.activeElement?.hasAttribute('data-row')) row.focus({ preventScroll: true });
      row.scrollIntoView({ block: 'nearest' });
    } else if (key === 'Enter' && !event.repeat && !takesEnter(event.target)) {
      event.preventDefault();
      openWorkspace(chosen.id);
    }
  });

  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKey(event);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);

  const firstLoad = loading && workspaces.length === 0;
  const query = search.trim();
  const listed = firstLoad || shown.length > 0;
  // The workspace is beside the list only with a list to choose from: an
  // empty page or a failed one says so across the whole sheet.
  const beside = roomy && listed;

  return (
    <>
      <PageHeader
        // No way back drawn here: the title bar has back and forward.
        title={archived ? 'Archived' : 'Workspaces'}
        beside={
          scoped ? (
            <div role="group" aria-label="Show" className="flex items-center gap-2">
              {scopes.map(({ value, label }) => (
                <FilterChip
                  key={value}
                  dense
                  on={scope === value}
                  // With how many each holds, so the choice is not a guess.
                  count={counts[value]}
                  onClick={() => onScope(value)}
                >
                  {label}
                </FilterChip>
              ))}
            </div>
          ) : undefined
        }
        actions={
          <>
            {/* At the height of the shell's Create, which they sit beside. */}
            <div className="relative w-40 min-[1100px]:w-[220px]">
              <Search
                aria-hidden
                className="pointer-events-none absolute left-2.5 top-1/2 size-[13px] -translate-y-1/2 text-muted-foreground"
              />
              <Input
                id="workspace-search"
                type="search"
                value={search}
                onChange={(e) => onSearch(e.target.value)}
                placeholder="Search workspaces"
                aria-label="Search workspaces"
                className="h-7 rounded-lg bg-card pl-8 text-[13px] md:text-[13px]"
              />
            </div>
            {/* Quiet: the filled one in this bar is the shell's Create. */}
            <Button variant="secondary" size="sm" onClick={newWorkspace}>
              <Plus />
              New workspace
            </Button>
          </>
        }
      />

      <div ref={setRoot} className="flex h-full min-h-0 flex-col text-[13px]">
        <div className="flex min-h-0 flex-1">
          <div
            className={cn(
              'flex flex-col overflow-y-auto overflow-x-hidden px-2 pb-2',
              beside ? LIST_BESIDE : 'min-w-0 flex-1',
            )}
          >
            {/* Above the list on purpose: an invitation is the one thing
                here that expires on someone else's patience. */}
            {!archived && (
              <div className="px-1 pt-3 empty:hidden">
                <WorkspaceInvitations />
              </div>
            )}

            {failed && workspaces.length === 0 && !firstLoad ? (
              // Not "No workspaces yet": that would tell someone their own
              // work is gone when the request simply never arrived.
              <div className="p-3">
                <ErrorState message="Could not load your workspaces." onRetry={onRetry} />
              </div>
            ) : !listed ? (
              <div className="grid flex-1 place-items-center">
                {workspaces.length > 0 ? (
                  // Narrowed down to nothing, which is not the same as having none.
                  <EmptyState
                    icon={Search}
                    title="Nothing matches"
                    description={query ? `No workspace matches “${query}”.` : 'Nothing here yet.'}
                    action={
                      <Button variant="secondary" onClick={onShowAll}>
                        Show all
                      </Button>
                    }
                  />
                ) : (
                  <EmptyState
                    icon={archived ? Archive : FolderOpen}
                    title={archived ? 'Nothing archived' : 'No workspaces yet'}
                    description={
                      archived
                        ? 'Archive a workspace from its settings when the job is done.'
                        : 'A workspace holds the albums, schedule and people for one client.'
                    }
                    action={
                      archived ? undefined : (
                        // Quiet here: the filled button on this screen is Create, in the bar.
                        <Button variant="secondary" onClick={newWorkspace}>
                          <Plus className="size-4" />
                          Create your first workspace
                        </Button>
                      )
                    }
                  />
                )}
              </div>
            ) : (
              <>
                {/* How many, and the order they are in: what the table's
                    headings said, in one line. */}
                <div className="sticky top-0 z-[1] flex h-10 shrink-0 items-center gap-2 bg-background px-2.5 pt-1 text-xs font-semibold text-muted-foreground">
                  <span className="min-w-0 flex-1 truncate">
                    {firstLoad ? (
                      <Skeleton className="h-3 w-24" />
                    ) : (
                      plural(shown.length, archived ? 'archived workspace' : 'workspace')
                    )}
                  </span>
                  <SortMenu
                    sort={sort}
                    onSort={onSort}
                    onChosen={() =>
                      root
                        ?.querySelector<HTMLElement>('[data-row][aria-selected="true"]')
                        ?.focus({ preventScroll: true })
                    }
                  />
                </div>

                <div
                  role="listbox"
                  data-workspace-list
                  aria-label={archived ? 'Archived workspaces' : 'Workspaces'}
                  aria-busy={firstLoad}
                  className="flex flex-col gap-0.5"
                >
                  {firstLoad ? (
                    <RowSkeletons />
                  ) : (
                    shown.map((workspace) => {
                      const on = workspace.id === chosen?.id;
                      const cover = workspaceCover(workspace, albums);
                      return (
                        <div
                          key={workspace.id}
                          role="option"
                          aria-selected={on}
                          // The chosen row is the list's one stop for Tab.
                          tabIndex={on ? 0 : -1}
                          data-row={workspace.id}
                          onClick={() => setChosenId(workspace.id)}
                          onDoubleClick={() => openWorkspace(workspace.id)}
                          className={cn(
                            // The margins keep a row the arrows reach clear of the line above.
                            'flex min-h-16 cursor-default select-none scroll-mb-2 scroll-mt-10 items-center gap-3 rounded-[10px] px-2.5 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/60',
                            on ? 'bg-muted' : 'hover:bg-muted/50',
                          )}
                        >
                          <span
                            aria-hidden
                            className="grid h-10 w-[52px] shrink-0 place-items-center overflow-hidden rounded-lg"
                            style={{ backgroundColor: workspaceTint(workspace) }}
                          >
                            {cover ? (
                              // eslint-disable-next-line @next/next/no-img-element -- a signed storage URL, not an asset to optimise
                              <img src={cover} alt="" loading="lazy" className="size-full object-cover" />
                            ) : (
                              <Folder
                                className="size-[18px]"
                                style={{ color: workspace.accent_color || 'var(--primary)' }}
                              />
                            )}
                          </span>
                          <span className="flex min-w-0 flex-1 flex-col gap-px">
                            <span className="flex items-baseline gap-2">
                              <span className="flex min-w-0 flex-1 items-center gap-2">
                                <span className="truncate text-sm font-semibold">{workspace.name}</span>
                                {workspace.archived_at && <Pill>Archived</Pill>}
                              </span>
                              <time
                                dateTime={workspace.last_activity_at}
                                className="shrink-0 text-xs text-muted-foreground"
                              >
                                {relativeTime(workspace.last_activity_at)}
                              </time>
                            </span>
                            <span className="truncate text-[12.5px] text-muted-foreground">
                              {rowLine(workspace)}
                            </span>
                          </span>
                        </div>
                      );
                    })
                  )}
                </div>
              </>
            )}

            {/* Places to go, not work: two quiet words under the last row. */}
            {!archived && (archivedCount > 0 || deletedCount > 0) && (
              <nav
                aria-label="Archived and deleted"
                className="flex flex-wrap gap-x-4 gap-y-1 px-2.5 pb-1 pt-3 text-xs"
              >
                {archivedCount > 0 && (
                  <Link
                    href="/workspaces?archived=1"
                    className="font-semibold text-secondary-foreground hover:text-foreground hover:underline"
                  >
                    Archived · {archivedCount.toLocaleString()}
                  </Link>
                )}
                {deletedCount > 0 && (
                  <Link
                    href="/workspaces/deleted"
                    className="font-semibold text-secondary-foreground hover:text-foreground hover:underline"
                  >
                    Recently deleted · {deletedCount.toLocaleString()}
                  </Link>
                )}
              </nav>
            )}
          </div>

          {/* Its own albums and schedule load inside it: the list never waits. */}
          {beside &&
            (chosen ? (
              <DesktopWorkspacePane
                key={chosen.id}
                workspace={chosen}
                whose={whoseLine(chosen, albums)}
                listAlbums={albums}
                uploadOpen={uploadFor === chosen.id}
                onUploadOpenChange={(open) => setUploadFor(open ? chosen.id : null)}
              />
            ) : (
              <DesktopWorkspacePaneSkeleton />
            ))}
        </div>

        <HintBar
          className="shrink-0"
          hints={[
            ['↑ ↓', 'Move'],
            ['Enter', 'Open'],
            [`${MOD}N`, 'New workspace'],
            // The upload is the pane's, so its key goes when the pane does.
            ...(beside ? ([[`${MOD}U`, 'Upload to the one chosen']] as [string, string][]) : []),
          ]}
        />
      </div>
    </>
  );
}
