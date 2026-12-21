'use client';

/**
 * The Library (desktop app only): a shoot's RAWs straight from the drive they
 * are on, culled with the keys photographers already know from Lightroom.
 * Everything here works offline; it talks only to the app's own local server.
 */
import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { toast } from 'sonner';
import {
  AlertTriangle, ArrowLeft, Clock, CloudUpload, Columns2, FolderDown, FolderSearch, LayoutGrid, Loader2, Maximize2, Plus, Search, SlidersHorizontal, Smartphone, Undo2,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { FOCUS, QuietButton } from '@/components/editor/edit-panels';
import { pickFolder, canPickFolder, revealInFolder } from '@/lib/desktop';
import type { Flag, LibraryPhoto, LibraryRoot, PhoneEditNote, VirgoAlbum, VirgoAlbumChange } from '@/lib/library/types';
import { LABELS } from '@/lib/library/xmp';
import {
  burstAround, countText, flagCounts, inSource, knownSource, NO_FILTERS, timeLeftText, timeText, visiblePhotos,
  type FlagFilter, type Filters, type Source,
} from '@/lib/library/view';
import { libraryApi } from './library-api';
import { useLibrary, type CullChange } from './use-library';
import { LibraryGrid } from './library-grid';
import { Filmstrip, Flash, LibraryCompare, LibraryLoupe, NO_ZOOM, usePrefetch, type Zoom } from './library-loupe';
import { PhotoPanel, SourcesPanel } from './library-panels';
import { AddShootDialog } from './add-shoot-dialog';
import { PreviewMaker } from './preview-maker';
import { EditStoreProvider } from '@/components/editor/edit-store';
import { PhotoEditor, type Cull } from '@/components/editor/photo-editor';
import { localEditStore, localFile, localId, localKey } from './local-edit-store';
import { SendDialog } from './send-dialog';
import { ExportDialog } from './export-dialog';
import { useExport } from './exporter';
import { useModal } from './use-modal';
import { SendingView, sendingLabel } from './sending-view';
import { useSender, wakeSender } from './sender';
import { refreshAlbums, stepSoon, syncPicksSoon, useRoundTrip } from './round-trip';
import { RoundTripBar } from './round-trip-bar';
import { useCameraFitting, type Fitting } from './camera-fitting';
import { phoneEditsSeen, usePhoneSync, wakePhoneSync } from './phone-sync';
import { PhoneBanner, PhoneEditSection, phoneLabel, PhonePanel, PhoneStartDialog } from './phone-dialogs';
import { inField, isKey, isMac, keyHint, pressedDigit, shortcut, shownKeys, type ShortcutId } from '@/lib/keymap';
import { useKeyScope } from '@/components/keyboard/keyboard-sheet';

type View = 'grid' | 'loupe' | 'compare';

const THUMB_KEY = 'virgo.library.thumb';
const SOURCE_KEY = 'virgo.library.source';

const THUMB_MIN = 90;
const THUMB_MAX = 320;

/** The flag after `from`, for ` (none → pick → reject → none) and Ctrl ↑ ↓. */
function nextFlag(from: Flag, how: 'cycle' | 'up' | 'down'): Flag {
  if (how === 'cycle') return from === 0 ? 1 : from === 1 ? -1 : 0;
  if (how === 'up') return Math.min(1, from + 1) as Flag;
  return Math.max(-1, from - 1) as Flag;
}

function toggleFullScreen() {
  // The app turns a page's full screen into the window's (see lib.rs).
  if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
  else void document.documentElement.requestFullscreen?.().catch(() => toast('Full screen isn’t available here.'));
}

export function LibraryScreen() {
  const lib = useLibrary();
  const all = useMemo(() => lib.photos ?? [], [lib.photos]);
  const roots = useMemo(() => lib.roots ?? [], [lib.roots]);

  const [chosenSource, setSource] = useState<Source>(() => {
    try {
      const s = typeof window === 'undefined' ? null : knownSource(JSON.parse(localStorage.getItem(SOURCE_KEY) ?? 'null'));
      if (s) return s;
    } catch {
      // A source from an older version: start at all photos.
    }
    return { kind: 'all' };
  });
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [view, setView] = useState<View>('grid');
  // The photo in hand, and where it was in the list: if a filter drops it
  // (picking with Unflagged on), the one that takes its place is current.
  const [at, setAt] = useState<{ id: number | null; index: number }>({ id: null, index: 0 });
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const anchor = useRef<number | null>(null);
  const [columns, setColumns] = useState(6);
  // Read during the first render: it only shows once the photos have loaded, so
  // the server's render (a spinner) never differs from the page's.
  const [thumb, setThumb] = useState(() => {
    const t = typeof window === 'undefined' ? 0 : Number(localStorage.getItem(THUMB_KEY));
    return t >= THUMB_MIN && t <= THUMB_MAX ? t : 150;
  });
  // What the screen shows, by key: photo details (I), the side panels (Tab),
  // the lights (L), the filter bar (\).
  const [info, setInfo] = useState<'basic' | 'full' | 'none'>('basic');
  const [panelsHidden, setPanelsHidden] = useState(false);
  const [lights, setLights] = useState<0 | 1 | 2>(0);
  const [filtersShown, setFiltersShown] = useState(true);
  const searchRef = useRef<HTMLInputElement>(null);
  const openKeys = useKeyScope('library');
  const [zoom, setZoom] = useState<Zoom>(NO_ZOOM);
  const [flash, setFlash] = useState<{ text: string; key: number } | null>(null);
  const [capsLock, setCapsLock] = useState(false);
  const [adding, setAdding] = useState<{ path: string | null } | null>(null);
  // Send to Virgo (L3): its dialog, and the view of a send under way.
  const [sendOpen, setSendOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const exporting = useExport();
  const [showSending, setShowSending] = useState(false);
  const sender = useSender();
  const sendState = sendingLabel(sender);
  // The round trip (L4): albums sent to, client picks, updates.
  const trip = useRoundTrip();
  // From the computer: shoots also edited on the phone.
  const phone = usePhoneSync();
  const [phoneOpen, setPhoneOpen] = useState<'start' | 'panel' | null>(null);
  const [phoneNotesFor, setPhoneNotes] = useState<{ key: string; notes: PhoneEditNote[] } | null>(null);
  const [menu, setMenu] = useState<{ root: LibraryRoot; x: number; y: number } | null>(null);
  const [removing, setRemoving] = useState<LibraryRoot | null>(null);
  const [keeperId, setKeeperId] = useState<number | null>(null);
  // The editor (L2a, D as in Lightroom's Develop): the photos it steps through,
  // fixed as they were when it opened, so a pick with a filter on doesn't pull
  // the open photo out from under it.
  const [developing, setDeveloping] = useState<{ photos: LibraryPhoto[]; selection: string[] | undefined; from: View } | null>(null);
  const [developAt, setDevelopAt] = useState(0);

  useEffect(() => localStorage.setItem(THUMB_KEY, String(thumb)), [thumb]);

  // Opening the Library reads the client's picks now; picks that came back
  // as picks here reload the photos.
  useEffect(() => syncPicksSoon(), []);
  const reload = lib.reload;
  useEffect(() => {
    if (trip.photosChangedAt) void reload();
  }, [trip.photosChangedAt, reload]);
  // Edits and marks from the phone reload the photos too; a cull here is a round of keeping the phone in step.
  useEffect(() => {
    if (phone.photosChangedAt) void reload();
  }, [phone.photosChangedAt, reload]);
  useEffect(() => {
    const t = setTimeout(wakePhoneSync, 3000);
    return () => clearTimeout(t);
  }, [all]);
  // A cull or an edit: the album counts again, and a round of keeping in step.
  useEffect(() => {
    const t = setTimeout(() => {
      void refreshAlbums();
      stepSoon();
    }, 1500);
    return () => clearTimeout(t);
  }, [all]);

  const updateInAlbums = useCallback(async (albumIds: string[], photoIds: number[]) => {
    const account = trip.account;
    if (!account) {
      toast.error('Sign in to Virgo to update the album.');
      return;
    }
    let queued = 0;
    try {
      for (const id of albumIds) queued += (await libraryApi.queueUpdates(account, id, photoIds)).queued;
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'The Library couldn’t do that. Try again.');
      return;
    }
    wakeSender();
    void refreshAlbums();
    void reload();
    if (queued) toast.success(`Updating ${countText(queued)} photo${queued === 1 ? '' : 's'} on Virgo`, { description: 'They replace the copies in the album as they go up.' });
    else toast('Those are up to date already.');
  }, [trip.account, reload]);

  const changeAlbum = useCallback(async (album: VirgoAlbum, change: VirgoAlbumChange) => {
    try {
      await libraryApi.changeVirgoAlbum(album.account, album.albumId, change);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'The Library couldn’t do that. Try again.');
      return;
    }
    await refreshAlbums();
    if (change.keepInStep || change.askFirst === false || change.rejectRemoves) stepSoon();
  }, []);
  useEffect(() => localStorage.setItem(SOURCE_KEY, JSON.stringify(chosenSource)), [chosenSource]);

  // A folder taken out since it was chosen: land somewhere that exists.
  const source = useMemo<Source>(() => {
    const gone = chosenSource.kind === 'root' && lib.roots && !lib.roots.some((r) => r.id === chosenSource.root);
    if (!gone || !lib.roots) return chosenSource;
    return lib.roots.length === 1 ? { kind: 'root', root: lib.roots[0].id, dir: null } : { kind: 'all' };
  }, [chosenSource, lib.roots]);

  const visible = useMemo(() => visiblePhotos(all, source, filters), [all, source, filters]);
  // Sent photos edited since, here, and the albums they're in; and client picks here.
  const { changedHere, changedAlbums, clientHere } = useMemo(() => {
    const ids: number[] = [];
    const albums = new Set<string>();
    let client = 0;
    for (const p of all) {
      if (p.missing || !inSource(p, source)) continue;
      if (p.client) client += 1;
      if (!p.changed) continue;
      ids.push(p.id);
      for (const a of p.albums) if (source.kind !== 'album' || a === source.album) albums.add(a);
    }
    return { changedHere: ids, changedAlbums: [...albums], clientHere: client };
  }, [all, source]);
  const counts = useMemo(() => flagCounts(all, source, filters), [all, source, filters]);
  const indexOf = useMemo(() => new Map(visible.map((p, i) => [p.id, i])), [visible]);
  // Files moved or deleted outside Virgo: out of the grid, their cull kept in case they come back.
  const missingHere = useMemo(() => all.filter((p) => p.missing && inSource(p, source)).length, [all, source]);

  const currentIndex = at.id != null && indexOf.has(at.id)
    ? indexOf.get(at.id)!
    : visible.length ? Math.min(at.index, visible.length - 1) : -1;
  const current = currentIndex >= 0 ? visible[currentIndex] : null;
  const currentId = current?.id ?? null;
  const setCurrentId = useCallback(
    (id: number) => setAt({ id, index: indexOf.get(id) ?? 0 }),
    [indexOf],
  );

  // ---------------------------------------------------------------- thumbnails

  const maker = useRef<PreviewMaker | null>(null);
  const { thumbMade } = lib;
  useEffect(() => {
    maker.current = new PreviewMaker(thumbMade);
    return () => maker.current?.stop();
  }, [thumbMade]);
  const online = useMemo(() => new Set(roots.filter((r) => r.online).map((r) => r.id)), [roots]);
  useEffect(() => {
    // In the order the grid shows them, the rest of the library after.
    const shownFirst = new Set(visible.map((p) => p.id));
    const wanted = [...visible, ...all.filter((p) => !shownFirst.has(p.id))]
      .filter((p) => !p.thumb && p.pw && p.ph && !p.missing && online.has(p.root))
      .map((p) => ({ id: p.id, v: p.v, width: p.pw!, height: p.ph! }));
    maker.current?.want(wanted);
  }, [all, visible, online]);
  const onShowing = useCallback((ids: number[]) => maker.current?.showing(ids), []);

  // ---------------------------------------------------------------- moving

  const go = useCallback((id: number, { extend = false } = {}) => {
    setCurrentId(id);
    setZoom(NO_ZOOM);
    if (extend && anchor.current != null) {
      const a = indexOf.get(anchor.current) ?? 0;
      const b = indexOf.get(id) ?? 0;
      setSelected(new Set(visible.slice(Math.min(a, b), Math.max(a, b) + 1).map((p) => p.id)));
    } else {
      anchor.current = id;
      setSelected(new Set([id]));
    }
  }, [indexOf, setCurrentId, visible]);

  const step = useCallback((by: number, opts?: { extend?: boolean }) => {
    if (!visible.length) return;
    const at = Math.max(0, Math.min(visible.length - 1, (currentIndex < 0 ? 0 : currentIndex) + by));
    go(visible[at].id, opts);
  }, [currentIndex, go, visible]);

  const pick = useCallback((id: number, event: MouseEvent) => {
    if (event.button !== 0) return;
    if (event.shiftKey) return go(id, { extend: true });
    if (event.ctrlKey || event.metaKey) {
      setCurrentId(id);
      anchor.current = id;
      setSelected((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
      return;
    }
    go(id);
  }, [go, setCurrentId]);

  // ---------------------------------------------------------------- compare

  const burst = useMemo(() => {
    if (view !== 'compare' || currentIndex < 0) return [];
    if (selected.size > 1) return visible.filter((p) => selected.has(p.id));
    const keeperIndex = keeperId != null ? indexOf.get(keeperId) ?? currentIndex : currentIndex;
    return burstAround(visible, keeperIndex);
    // Fixed when compare opens and as the keeper changes, not as the candidate moves.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, keeperId, selected, visible]);
  const keeper = burst.find((p) => p.id === keeperId) ?? null;
  const candidate = current && current.id !== keeperId ? current : null;

  const openCompare = useCallback(() => {
    if (!current) return;
    const group = selected.size > 1 ? visible.filter((p) => selected.has(p.id)) : burstAround(visible, currentIndex);
    const first = group[0]?.id === current.id || selected.size <= 1 ? current : group[0];
    setKeeperId(first.id);
    const other = group.find((p) => p.id !== first.id);
    if (other) setCurrentId(other.id);
    setZoom(NO_ZOOM);
    setView('compare');
  }, [current, currentIndex, selected, setCurrentId, visible]);

  const stepBurst = useCallback((by: number) => {
    const others = burst.filter((p) => p.id !== keeperId);
    if (!others.length) return;
    const at = others.findIndex((p) => p.id === currentId);
    const next = others[Math.max(0, Math.min(others.length - 1, (at < 0 ? 0 : at) + by))];
    setCurrentId(next.id);
  }, [burst, currentId, keeperId, setCurrentId]);

  // ---------------------------------------------------------------- culling

  const showFlash = useCallback((text: string) => {
    setFlash({ text, key: Date.now() });
  }, []);
  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(null), 700);
    return () => clearTimeout(t);
  }, [flash]);

  /** The photos a key acts on: the selection in the grid, the photo in view elsewhere. */
  const targets = useCallback((): number[] => {
    if (!current) return [];
    if (view === 'grid' && selected.size > 1 && selected.has(current.id)) return [...selected];
    return [current.id];
  }, [current, selected, view]);

  const cull = useCallback((patch: CullChange, label: string, ids = targets(), { advance = capsLock } = {}) => {
    if (!ids.length) return;
    lib.change([{ ids, patch }], label);
    if (view !== 'grid') showFlash(advance && view === 'loupe' ? `${label} · next photo` : label);
    if (advance && ids.length === 1) {
      if (view === 'compare') stepBurst(1);
      else step(1);
    }
  }, [capsLock, lib, showFlash, step, stepBurst, targets, view]);

  const setFlag = useCallback((flag: Flag, ids?: number[], advance?: boolean) => {
    cull({ flag }, flag === 1 ? 'Picked' : flag === -1 ? 'Rejected' : 'Unflagged', ids, advance === undefined ? undefined : { advance });
  }, [cull]);

  const keepOne = useCallback(() => {
    if (!keeper) return;
    const rest = burst.filter((p) => p.id !== keeper.id).map((p) => p.id);
    lib.change([{ ids: [keeper.id], patch: { flag: 1 } }, { ids: rest, patch: { flag: -1 } }], 'Picked the keeper');
    showFlash(`Picked the keeper · ${rest.length} rejected`);
  }, [burst, keeper, lib, showFlash]);

  const undo = useCallback(() => {
    const what = lib.undo();
    if (what) toast(`Undid “${what}”`, { id: 'library-undo', duration: 2500 });
  }, [lib]);

  // ---------------------------------------------------------------- editing

  const openEditor = useCallback(() => {
    if (!current) return;
    setDeveloping({
      photos: visible,
      selection: selected.size > 1 ? [...selected].map(localKey) : undefined,
      from: view === 'compare' ? 'loupe' : view,
    });
    setDevelopAt(currentIndex);
  }, [current, currentIndex, selected, view, visible]);

  const developFiles = useMemo(() => (developing ? developing.photos.map(localFile) : []), [developing]);
  const flagsByKey = useMemo(
    () => (developing ? new Map(all.map((p) => [localKey(p.id), p.flag])) : new Map<string, Flag>()),
    [all, developing],
  );
  const labelsByKey = useMemo(
    () => (developing ? new Map(all.map((p) => [localKey(p.id), p.label])) : new Map<string, string | null>()),
    [all, developing],
  );
  const editorCull = useMemo<Cull>(() => ({
    flags: flagsByKey,
    flag: (key, flag) => {
      const label = flag === 1 ? 'Picked' : flag === -1 ? 'Rejected' : 'Unflagged';
      lib.change([{ ids: [localId(key)], patch: { flag } }], label);
      toast(label, { id: 'library-cull', duration: 1200 });
    },
    rate: (key, stars) => {
      const label = stars ? `${stars} star${stars === 1 ? '' : 's'}` : 'No stars';
      lib.change([{ ids: [localId(key)], patch: { rating: stars } }], label);
      toast(label, { id: 'library-cull', duration: 1200 });
    },
    labels: labelsByKey,
    label: (key, colour) => {
      lib.change([{ ids: [localId(key)], patch: { label: colour } }], colour ?? 'No label');
      toast(colour ?? 'No label', { id: 'library-cull', duration: 1200 });
    },
  }), [flagsByKey, labelsByKey, lib]);

  const closeEditor = useCallback(() => {
    if (!developing) return;
    const last = developing.photos[developAt];
    setDeveloping(null);
    setView(developing.from);
    if (last) setCurrentId(last.id);
    // The grid's "edited" marks.
    void lib.reload();
  }, [developAt, developing, lib, setCurrentId]);

  // ---------------------------------------------------------------- keys

  // The Sending view counts too: culling keys would act on a photo not on screen.
  const dialogOpen = !!adding || !!removing || !!menu || sendOpen || exportOpen || showSending || !!phoneOpen;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const caps = e.getModifierState?.('CapsLock') ?? false;
      setCapsLock(caps);
      if (e.defaultPrevented || dialogOpen || developing || inField(e.target, e.key)) return;
      const is = (id: ShortcutId, anyShift = false) => isKey(e, id, { anyShift });
      // Shift with a cull key moves on, as Caps Lock does for every one.
      const advance = caps || e.shiftKey;
      const label6 = (n: number) => {
        const label = LABELS[n - 6];
        const off = current?.label === label;
        cull({ label: off ? null : label }, off ? 'No label' : label, undefined, { advance });
      };
      const zoomToggle = () => setZoom((z) => (z.on ? NO_ZOOM : { on: true, x: 0.5, y: 0.5 }));
      const toGrid = () => {
        setView('grid');
        setZoom(NO_ZOOM);
      };
      const toLoupe = () => {
        if (!current) return;
        setView('loupe');
        setZoom(NO_ZOOM);
      };
      const onPhotos = document.activeElement === document.body || !!(e.target as HTMLElement | null)?.closest?.('[role=grid]');
      let handled = true;
      // ---- choosing, undo, export
      if (is('lib.undo')) undo();
      else if (is('lib.all') && view === 'grid') setSelected(new Set(visible.map((p) => p.id)));
      else if (is('lib.none') && view === 'grid') setSelected(new Set());
      else if (is('lib.only') && view === 'grid') setSelected(current ? new Set([current.id]) : new Set());
      else if (is('lib.export') && roots.length) setExportOpen(true);
      else if (is('lib.clientPicks')) {
        setSource({ kind: 'client' });
        toGrid();
      } else if (is('lib.search')) {
        toGrid();
        setFiltersShown(true);
        requestAnimationFrame(() => searchRef.current?.focus());
      } else if (is('app.library')) toGrid();
      else if (is('app.editor') && current) openEditor();
      // ---- culling
      else if (is('lib.pick', true)) setFlag(1, undefined, advance);
      else if (is('lib.reject', true)) setFlag(-1, undefined, advance);
      else if (is('lib.unflag', true)) setFlag(0, undefined, advance);
      else if (is('lib.cycleFlag') && current) setFlag(nextFlag(current.flag, 'cycle'), undefined, false);
      else if (is('lib.flagStep') && current) setFlag(nextFlag(current.flag, e.key === 'ArrowUp' ? 'up' : 'down'), undefined, false);
      else if (is('lib.stars', true) || is('lib.noStars', true)) {
        const n = pressedDigit(e) ?? 0;
        cull({ rating: n }, n ? `${n} star${n === 1 ? '' : 's'}` : 'No stars', undefined, { advance });
      } else if (is('lib.starStep') && current) {
        const n = Math.max(0, Math.min(5, current.rating + (e.key === ']' ? 1 : -1)));
        cull({ rating: n }, n ? `${n} star${n === 1 ? '' : 's'}` : 'No stars', undefined, { advance: false });
      } else if (is('lib.label', true)) label6(pressedDigit(e) ?? 6);
      // ---- compare
      else if (view === 'compare' && is('lib.keeper')) {
        if (!candidate) handled = false;
        else {
          setKeeperId(candidate.id);
          stepBurst(1);
        }
      } else if (view === 'compare' && is('lib.swap')) {
        if (!candidate || !keeper) handled = false;
        else {
          setKeeperId(candidate.id);
          setCurrentId(keeper.id);
        }
      }
      // ---- seeing
      else if (is('lib.grid')) toGrid();
      else if (is('lib.escape')) {
        if (view !== 'grid') toGrid();
        else setSelected(current ? new Set([current.id]) : new Set());
      } else if (is('lib.loupe')) toLoupe();
      else if (is('lib.space')) {
        if (view === 'grid') toLoupe();
        else zoomToggle();
      } else if (is('lib.compare') && current) openCompare();
      else if (is('lib.edit') && current) openEditor();
      else if (is('lib.zoom') && view !== 'grid') zoomToggle();
      else if (is('lib.info')) setInfo((i) => (i === 'basic' ? 'full' : i === 'full' ? 'none' : 'basic'));
      else if (is('lib.fullScreen')) toggleFullScreen();
      else if (is('lib.panels') && onPhotos) setPanelsHidden((h) => !h);
      else if (is('lib.lights')) setLights((l) => ((l + 1) % 3) as 0 | 1 | 2);
      // ---- moving
      else if (is('lib.prevNext') || (is('lib.extend') && (e.key === 'ArrowLeft' || e.key === 'ArrowRight'))) {
        const by = e.key === 'ArrowRight' ? 1 : -1;
        if (view === 'compare') stepBurst(by);
        else step(by, { extend: e.shiftKey && view === 'grid' });
      } else if ((is('lib.firstLast') || (is('lib.extend') && (e.key === 'Home' || e.key === 'End'))) && view !== 'compare' && visible.length) {
        go(visible[e.key === 'Home' ? 0 : visible.length - 1].id, { extend: e.shiftKey && view === 'grid' });
      } else if ((is('lib.rows') || is('lib.extend')) && view === 'grid') step(e.key === 'ArrowDown' ? columns : -columns, { extend: e.shiftKey });
      else if (is('lib.leaveOut') && current && selected.size > 1 && selected.has(current.id)) {
        // Out of the choice, and on to the next photo still in it.
        const rest = visible.filter((p) => selected.has(p.id) && p.id !== current.id);
        const after = rest.find((p) => (indexOf.get(p.id) ?? 0) > currentIndex) ?? rest[rest.length - 1];
        setSelected(new Set(rest.map((p) => p.id)));
        if (after) setCurrentId(after.id);
      }
      // ---- the Library
      else if (is('lib.thumbs') && view === 'grid') setThumb((t) => Math.max(THUMB_MIN, Math.min(THUMB_MAX, t + (e.key === '-' || e.code === 'Minus' || e.code === 'NumpadSubtract' ? -20 : 20))));
      else if (is('lib.filters') && view === 'grid') setFiltersShown((s) => !s);
      else handled = false;
      if (handled) e.preventDefault();
    };
    const onCaps = (e: KeyboardEvent) => setCapsLock(e.getModifierState?.('CapsLock') ?? false);
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onCaps);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onCaps);
    };
  }, [candidate, columns, cull, current, currentIndex, developing, dialogOpen, go, indexOf, keeper, openCompare, openEditor, roots.length, selected, setCurrentId, setFlag, step, stepBurst, undo, view, visible]);

  // The next photos' previews, so moving on is instant.
  const ahead = useMemo(
    () => (view === 'grid' || currentIndex < 0 ? [] : visible.slice(currentIndex + 1, currentIndex + 3)),
    [currentIndex, view, visible],
  );
  usePrefetch(ahead);

  // ---------------------------------------------------------------- folders

  const startAdd = useCallback(async () => {
    if (!canPickFolder()) return setAdding({ path: null });
    const path = await pickFolder('Choose the folder with the shoot');
    if (path) setAdding({ path });
  }, []);

  const added = useCallback((id: number, name: string) => {
    setAdding(null);
    setSource({ kind: 'root', root: id, dir: null });
    setFilters(NO_FILTERS);
    toast.success(`Adding “${name}”. You can start culling as the photos come in.`, { duration: 5000 });
    void lib.afterAdd();
  }, [lib]);

  // ---------------------------------------------------------------- reading out

  // A new album's name, suggested: the shoot on screen, or the only one there is.
  const sendName = source.kind === 'root'
    ? roots.find((r) => r.id === source.root)?.name ?? ''
    : roots.length === 1 ? roots[0].name : '';

  const sourceName = source.kind === 'all'
    ? 'All photos'
    : source.kind === 'picks'
      ? 'Picks'
      : source.kind === 'client'
        ? 'Client picks'
        : source.kind === 'changed'
          ? 'Changed since sent'
          : source.kind === 'album'
            ? trip.albums.find((a) => a.albumId === source.album)?.albumName ?? 'Album on Virgo'
            : source.kind === 'phone'
              ? 'Edited on your phone'
              : (() => {
        const r = roots.find((x) => x.id === source.root);
        return source.dir ? source.dir.split('/').pop() ?? source.dir : r?.name ?? 'Library';
      })();
  const rootOf = (p: LibraryPhoto) => roots.find((r) => r.id === p.root);
  const folderName = current ? (current.dir ? current.dir.split('/').pop() ?? current.dir : rootOf(current)?.name ?? null) : null;

  const picks = counts.picks;
  // The shoot on screen, for Edit on my phone: the folder chosen, or the only one there is.
  const phoneRoot = source.kind === 'root' || source.kind === 'phone' ? source.root : roots.length === 1 ? roots[0].id : null;
  const phoneShoot = phone.shoots.find((s) => s.root === phoneRoot) ?? null;
  const phoneRoots = useMemo(() => new Set(phone.shoots.map((s) => s.root)), [phone.shoots]);
  const phoneUploading = phone.shoots.find((s) => s.waiting > 0 && !s.problem && !s.stopping) ?? null;
  const phoneFinding = phone.shoots.find((s) => s.findMattes && s.waiting === 0 && !s.problem && !s.stopping && s.mattesDone + s.mattesFailed < s.sent) ?? null;
  const phoneAccount = phone.account;
  const phoneEdited = phoneShoot?.phoneEdited ?? 0;
  const notesKey = phoneAccount && phoneRoot != null && phoneEdited ? `${phoneAccount}:${phoneRoot}` : null;
  useEffect(() => {
    if (!notesKey || !phoneAccount || phoneRoot == null) return;
    let live = true;
    libraryApi.phoneNotes(phoneAccount, phoneRoot).then((notes) => live && setPhoneNotes({ key: notesKey, notes }), () => undefined);
    return () => {
      live = false;
    };
  }, [notesKey, phoneAccount, phoneRoot, phoneEdited, all]);
  const phoneNotes = useMemo(() => (notesKey && phoneNotesFor?.key === notesKey ? phoneNotesFor.notes : []), [notesKey, phoneNotesFor]);
  const currentNote = current?.phone === 2 ? phoneNotes.find((n) => n.photoId === current.id) ?? null : null;
  // Camera Matching is fitted behind everything else: no folder being read, every preview made.
  const fitting = useCameraFitting(lib.photos !== null && !lib.status.jobs.some((j) => j.kind === 'scan' || j.kind === 'copy') && lib.status.thumbsLeft === 0);
  const progress = useProgress(lib.status, lib.previewsFrom, all, online, fitting);

  if (lib.failed) {
    return (
      <Shell>
        <div className="grid flex-1 place-items-center px-6 text-center">
          <div className="flex max-w-sm flex-col items-center gap-3">
            <p className="text-[#C9C5BF]">{lib.failed}</p>
            <QuietButton onClick={() => void lib.reload()}>Try again</QuietButton>
          </div>
        </div>
      </Shell>
    );
  }

  if (!lib.roots || !lib.photos) {
    return (
      <Shell>
        <div className="grid flex-1 place-items-center"><Loader2 className="animate-spin text-[#E09A6A]" aria-label="Opening the Library" /></div>
      </Shell>
    );
  }

  // The footer's reminders, written from the keymap so they say what the keys do.
  const caps: [ShortcutId, string] = ['lib.capsLock', `Move on after each${capsLock ? ': on' : ''}`];
  const hintIds: [ShortcutId, string][] = view === 'grid'
    ? [['lib.pick', 'Pick'], ['lib.reject', 'Reject'], ['lib.unflag', 'Unflag'], ['lib.stars', 'Stars'], ['lib.label', 'Colour'], caps, ['lib.loupe', 'Loupe'], ['lib.compare', 'Compare'], ['lib.edit', 'Edit'], ['lib.undo', 'Undo']]
    : view === 'loupe'
      ? [['lib.pick', 'Pick'], ['lib.reject', 'Reject'], ['lib.unflag', 'Unflag'], ['lib.stars', 'Stars'], caps, ['lib.zoom', 'Zoom to 100%'], ['lib.prevNext', 'Previous, next'], ['lib.edit', 'Edit'], ['lib.grid', 'Grid']]
      : [['lib.prevNext', 'Next in the burst'], ['lib.keeper', 'Make this the keeper'], ['lib.swap', 'Swap'], ['lib.pick', 'Pick'], ['lib.reject', 'Reject'], ['lib.zoom', 'Zoom both to 100%'], ['lib.escape', 'Back to the grid']];
  const mac = isMac();
  const hints = hintIds.map(([id, label]) => [shownKeys(shortcut(id), mac)[0] ?? '', label] as const);

  return (
    <Shell>
      {/* The bar */}
      <header className="flex min-h-12 flex-wrap items-center gap-2.5 border-b border-[#303030] py-2 pl-4 pr-3.5">
        <Link href="/" className={cn('flex items-center gap-1.5 font-medium text-[#A19D97] hover:text-[#ECEAE7]', FOCUS)}>
          <ArrowLeft size={14} aria-hidden />Virgo
        </Link>
        <span className="text-[#454545]">/</span>
        <h1 className="text-sm font-semibold">{sourceName}</h1>
        <span className="text-xs tabular-nums text-[#A19D97]">
          {view === 'compare' && burst.length ? `Burst of ${burst.length}` : view === 'loupe' && current ? `${countText(currentIndex + 1)} of ${countText(visible.length)}` : `${countText(counts.all)} photo${counts.all === 1 ? '' : 's'}`}
        </span>
        <span className="flex-1" />
        <nav aria-label="Views" className="flex gap-0.5 rounded-[9px] bg-[#212121] p-[3px]">
          {([['grid', 'Grid', LayoutGrid, 'G'], ['loupe', 'Loupe', Maximize2, 'E'], ['compare', 'Compare', Columns2, 'C']] as const).map(([v, label, Icon, key]) => (
            <button
              key={v}
              type="button"
              aria-current={view === v ? 'page' : undefined}
              title={`${label} (${key})`}
              disabled={!current && v !== 'grid'}
              onClick={() => {
                if (v === 'compare') return openCompare();
                setView(v);
                setZoom(NO_ZOOM);
              }}
              className={cn('flex h-7 items-center gap-1.5 rounded-[7px] pl-[9px] pr-[11px] font-semibold disabled:opacity-35', FOCUS, view === v ? 'bg-[#2A2A2A] text-[#ECEAE7]' : 'text-[#A19D97] hover:text-[#ECEAE7]')}
            >
              <Icon size={14} className={view === v ? 'text-[#E09A6A]' : undefined} aria-hidden />
              {label}
            </button>
          ))}
        </nav>
        <span className="flex-1" />
        <QuietButton onClick={openEditor} disabled={!current} title="Edit this photo (D)">
          <SlidersHorizontal size={14} aria-hidden />Edit
        </QuietButton>
        <QuietButton onClick={undo} label={`Undo (${keyHint('lib.undo')})`}><Undo2 size={14} aria-hidden /></QuietButton>
        <QuietButton onClick={() => void startAdd()}><Plus size={14} aria-hidden />Add photos</QuietButton>
        <QuietButton
          onClick={() => setExportOpen(true)}
          disabled={roots.length === 0 || exporting.running}
          title={`Export JPEGs with their edits to a folder (${keyHint('lib.export')})`}
        >
          {exporting.running ? <Loader2 size={14} className="animate-spin text-[#E09A6A]" aria-hidden /> : <FolderDown size={14} aria-hidden />}
          {exporting.running ? `Exporting ${Math.min(exporting.done + exporting.failed + 1, exporting.total)} of ${exporting.total}` : 'Export'}
        </QuietButton>
        <QuietButton
          onClick={() => setPhoneOpen(phoneShoot ? 'panel' : 'start')}
          disabled={roots.length === 0}
          pressed={!!phoneOpen}
          title={phoneShoot ? 'This shoot on your phone' : 'Also edit this shoot on your phone, through Virgo'}
        >
          {phoneShoot?.problem ? <AlertTriangle size={14} className="text-[#F08A72]" aria-hidden />
            : <Smartphone size={14} className={phoneShoot ? 'text-[#E09A6A]' : undefined} aria-hidden />}
          {phoneLabel(phoneShoot)}
        </QuietButton>
        {sendState ? (
          <QuietButton onClick={() => setShowSending(true)} pressed={showSending}>
            {sendState.tone === 'going' ? <CloudUpload size={14} className="text-[#E09A6A]" aria-hidden />
              : sendState.tone === 'stopped' ? <AlertTriangle size={14} className="text-[#F08A72]" aria-hidden />
                : <Clock size={14} className="text-[#E09A6A]" aria-hidden />}
            {sendState.text}
          </QuietButton>
        ) : (
          <button
            type="button"
            onClick={() => setSendOpen(true)}
            disabled={roots.length === 0}
            className={cn('inline-flex h-7 items-center gap-1.5 rounded-[7px] bg-[#A85D35] px-3 font-semibold text-white hover:bg-[#B86A40] disabled:opacity-35', FOCUS)}
          >
            <CloudUpload size={14} aria-hidden />Send to Virgo
          </button>
        )}
      </header>

      {progress && (
        <div className="flex items-center gap-2.5 border-b border-[#303030] bg-[#1E1C1A] px-3.5 py-2" role="status">
          <Clock size={14} className="shrink-0 text-[#E09A6A]" aria-hidden />
          <span className="flex-none font-semibold">{progress.title}</span>
          {progress.share != null && (
            <div className="h-1.5 w-full max-w-[260px] flex-1 overflow-hidden rounded-full bg-[#454545]">
              <div className="h-full bg-[#E09A6A] transition-[width] duration-500" style={{ width: `${Math.round(progress.share * 100)}%` }} />
            </div>
          )}
          <span className="min-w-0 truncate text-xs tabular-nums text-[#A19D97]">{progress.detail}</span>
        </div>
      )}

      {view === 'grid' && roots.length > 0 && filtersShown && (
        <FilterBar filters={filters} counts={counts} onFilters={setFilters} searchRef={searchRef} />
      )}
      {view === 'grid' && roots.length > 0 && !showSending && phoneShoot && phoneShoot.unseen > 0 && phone.account && (
        <PhoneBanner
          count={phoneShoot.unseen}
          since={phoneNotes.length ? Math.min(...phoneNotes.map((n) => n.at)) : null}
          onShow={() => setSource({ kind: 'phone', root: phoneShoot.root })}
          onClose={() => void phoneEditsSeen(phoneShoot.account, phoneShoot.root)}
        />
      )}
      {view === 'grid' && roots.length > 0 && !showSending && (
        <RoundTripBar
          source={source}
          albums={trip.albums}
          changed={changedHere}
          changedAlbums={changedAlbums}
          clientCount={clientHere}
          syncing={trip.syncing}
          signedIn={!!trip.account}
          onSource={(s) => setSource(s)}
          onUpdate={updateInAlbums}
          onSync={syncPicksSoon}
          onChange={(album, change) => void changeAlbum(album, change)}
        />
      )}

      <div className="relative flex min-h-0 flex-1">
        {view !== 'compare' && !panelsHidden && (
          <aside className="w-60 flex-none overflow-y-auto border-r border-[#303030]">
            <SourcesPanel
              roots={roots}
              photos={all}
              albums={trip.albums}
              source={source}
              onSource={(s) => {
                setSource(s);
                setView('grid');
                setShowSending(false);
              }}
              onAdd={() => void startAdd()}
              phoneRoots={phoneRoots}
              onRootMenu={(root, el) => {
                const r = el.getBoundingClientRect();
                setMenu({ root, x: r.right, y: r.bottom });
              }}
            />
          </aside>
        )}

        <main className={cn('flex min-w-0 flex-1 flex-col', lights > 0 && 'relative z-[26]')}>
          {showSending ? (
            <SendingView
              onBack={() => setShowSending(false)}
              onSendMore={() => setSendOpen(true)}
            />
          ) : roots.length === 0 ? (
            <Welcome onAdd={() => void startAdd()} />
          ) : view === 'grid' ? (
            visible.length === 0 ? (
              <Nothing source={source} filters={filters} onClear={() => setFilters(NO_FILTERS)} scanning={lib.status.jobs.some((j) => j.kind === 'scan')} />
            ) : (
              <>
                <LibraryGrid
                  photos={visible}
                  currentId={currentId}
                  selected={selected}
                  thumb={thumb}
                  onPick={pick}
                  onOpen={(id) => {
                    go(id);
                    setView('loupe');
                  }}
                  onShowing={onShowing}
                  onColumns={setColumns}
                />
                <div className="flex items-center gap-3 border-t border-[#303030] px-3.5 py-2 text-xs text-[#A19D97]">
                  <span className="min-w-0 truncate">
                    {selected.size > 1 ? `${countText(selected.size)} selected` : current ? [folderName, timeText(current.taken)].filter(Boolean).join(' · ') : ''}
                  </span>
                  {missingHere > 0 && (
                    <span className="truncate text-[#E8B27A]" title="Moved, renamed or deleted outside Virgo. Put a file back and its stars and picks come back with it.">
                      {countText(missingHere)} {missingHere === 1 ? 'photo isn’t' : 'photos aren’t'} where {missingHere === 1 ? 'it was' : 'they were'}
                    </span>
                  )}
                  <span className="flex-1" />
                  <label className="flex items-center gap-2">
                    Thumbnail size
                    <input type="range" min={90} max={320} step={10} value={thumb} onChange={(e) => setThumb(Number(e.target.value))} className="w-[120px] accent-[#E09A6A]" />
                  </label>
                </div>
              </>
            )
          ) : current && view === 'loupe' ? (
            <>
              <LibraryLoupe photo={current} zoom={zoom} onZoom={setZoom} flash={flash} info={info} />
              <Filmstrip photos={visible} currentId={current.id} onGo={(id) => go(id)} />
            </>
          ) : current && keeper ? (
            <>
              <div className="flex flex-wrap items-center gap-2.5 border-b border-[#303030] px-4 py-2.5 text-xs text-[#A19D97]">
                <span>Zoom and move together. The keeper is on the left; the right one changes as you go through the burst.</span>
                <span className="flex-1" />
                <QuietButton onClick={() => candidate && setKeeperId(candidate.id)} disabled={!candidate}>Make the right one the keeper</QuietButton>
                <QuietButton onClick={keepOne} disabled={burst.length < 2}>Pick the keeper, reject the rest</QuietButton>
              </div>
              <div className="relative flex min-h-0 flex-1">
                <LibraryCompare
                  keeper={keeper}
                  candidate={candidate}
                  zoom={zoom}
                  onZoom={setZoom}
                  onPick={(p) => setFlag(p.flag === 1 ? 0 : 1, [p.id])}
                  onReject={(p) => setFlag(p.flag === -1 ? 0 : -1, [p.id])}
                />
                {flash && <Flash key={flash.key} text={flash.text} />}
              </div>
              <Filmstrip photos={burst} currentId={current.id} marked={keeper.id} onGo={(id) => (id === keeper.id ? undefined : setCurrentId(id))} />
            </>
          ) : (
            <div className="grid flex-1 place-items-center text-sm text-[#A19D97]">Choose a photo in the grid first.</div>
          )}
        </main>

        {view !== 'compare' && roots.length > 0 && !panelsHidden && (
          <aside className="w-[280px] flex-none overflow-y-auto border-l border-[#303030] bg-[#212121]">
            <PhotoPanel
              photo={current}
              count={view === 'grid' ? selected.size : 1}
              folderName={folderName}
              albums={trip.albums}
              onUpdate={(p) => void updateInAlbums(p.albums, [p.id])}
              onFlag={(flag) => setFlag(flag)}
              onRating={(n) => cull({ rating: n }, n ? `${n} star${n === 1 ? '' : 's'}` : 'No stars', undefined, { advance: false })}
              onLabel={(label) => cull({ label }, label ?? 'No label', undefined, { advance: false })}
            />
            {currentNote && phone.account && current && (view !== 'grid' || selected.size <= 1) && (
              <PhoneEditSection key={current.id} account={phone.account} root={current.root} note={currentNote} onDevelop={openEditor} />
            )}
          </aside>
        )}

        {menu && (
          <RootMenu
            menu={menu}
            onClose={() => setMenu(null)}
            onReveal={() => void revealInFolder(menu.root.path).catch(() => toast.error('That folder couldn’t be shown.'))}
            onRescan={() => {
              void libraryApi.rescan(menu.root.id);
              toast(`Looking for new photos in “${menu.root.name}”`, { duration: 2500 });
            }}
            onRemove={() => setRemoving(menu.root)}
          />
        )}
        {removing && (
          <RemoveDialog
            root={removing}
            onClose={() => setRemoving(null)}
            onRemove={async () => {
              await lib.removeRoot(removing.id);
              setRemoving(null);
              toast(`“${removing.name}” is out of the library. Its files are where they were.`);
            }}
          />
        )}
        {adding && <AddShootDialog initialPath={adding.path} onClose={() => setAdding(null)} onAdded={added} />}
        {exportOpen && (
          <ExportDialog
            picks={all.filter((p) => p.flag === 1 && inSource(p, source))}
            selected={all.filter((p) => selected.has(p.id))}
            filtered={visible}
            roots={roots}
            suggestedName={sendName}
            onClose={() => setExportOpen(false)}
          />
        )}
        {phoneOpen === 'start' && (
          <PhoneStartDialog
            roots={roots}
            root={phoneRoot}
            onClose={() => setPhoneOpen(null)}
            onStarted={(shoot) => {
              setPhoneOpen('panel');
              toast.success(`${shoot.name} is going to your phone. Open Photo editor › From the computer there.`, { duration: 6000 });
            }}
          />
        )}
        {phoneOpen === 'panel' && phoneShoot && (
          <PhonePanel
            shoot={phoneShoot}
            working={phone.working?.root === phoneShoot.root ? phone.working : null}
            offline={phone.offline}
            onClose={() => setPhoneOpen(null)}
          />
        )}
        {sendOpen && (
          <SendDialog
            picks={all.filter((p) => p.flag === 1 && inSource(p, source))}
            selected={all.filter((p) => selected.has(p.id))}
            filtered={visible}
            roots={roots}
            suggestedName={sendName}
            onClose={() => setSendOpen(false)}
            onSent={() => {
              setSendOpen(false);
              setShowSending(true);
            }}
          />
        )}
      </div>

      <footer className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-[#303030] px-3.5 py-1.5 text-xs text-[#A19D97]">
        {hints.map(([k, label]) => (
          <span key={k} className="flex items-center gap-1.5">
            <kbd className="rounded bg-[#2A2A2A] px-1.5 py-px font-sans text-[11px] font-semibold text-[#C9C5BF]">{k}</kbd>{label}
          </span>
        ))}
        <button
          type="button"
          onClick={openKeys}
          className={cn('flex items-center gap-1.5 rounded font-semibold text-[#ECEAE7] hover:text-white', FOCUS)}
        >
          <kbd className="rounded bg-[#3A3A3A] px-1.5 py-px font-sans text-[11px] font-semibold text-[#ECEAE7]">?</kbd>All keys
        </button>
        <span className="flex-1" />
        <span>
          {sendState?.tone === 'going'
            ? `${sendState.text} · culling and editing work as usual`
            : phoneUploading
              ? `Copies to your phone: ${countText(phoneUploading.sent)} of ${countText(phoneUploading.sent + phoneUploading.waiting)} · culling and editing work as usual`
              : phoneFinding
                ? `Finding subjects, skies and people for your phone: ${countText(phoneFinding.mattesDone)} of ${countText(phoneFinding.sent)} · culling and editing work as usual`
                : 'Culling and editing work offline'}
          {picks ? ` · ${countText(picks)} pick${picks === 1 ? '' : 's'} here` : ''}
        </span>
      </footer>

      {lights > 0 && (
        <div
          aria-hidden
          onMouseDown={() => setLights(0)}
          className="fixed inset-0 z-[25] transition-colors duration-300"
          style={{ background: lights === 1 ? 'rgba(0,0,0,.72)' : '#000' }}
        />
      )}

      {developing && developFiles[developAt] && (
        <EditStoreProvider store={localEditStore}>
          <PhotoEditor
            files={developFiles}
            index={developAt}
            albumId={null}
            albumName="Library"
            onIndexChange={setDevelopAt}
            onClose={closeEditor}
            cull={editorCull}
            selection={developing.selection}
          />
        </EditStoreProvider>
      )}
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex h-full min-h-0 flex-col bg-[#1A1A1A] text-[13px] text-[#ECEAE7]" style={{ colorScheme: 'dark' }}>
      {children}
    </div>
  );
}


const FLAG_CHIPS: [FlagFilter, string][] = [['all', 'All'], ['picks', 'Picks'], ['unflagged', 'Unflagged'], ['rejected', 'Rejected']];

function FilterBar({
  filters, counts, onFilters, searchRef,
}: {
  filters: Filters;
  counts: Record<FlagFilter, number>;
  onFilters: (f: Filters) => void;
  searchRef: React.RefObject<HTMLInputElement | null>;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5 border-b border-[#303030] px-3.5 py-2.5">
      {FLAG_CHIPS.map(([key, label]) => (
        <button
          key={key}
          type="button"
          aria-pressed={filters.flag === key}
          onClick={() => onFilters({ ...filters, flag: key })}
          className={cn('h-7 rounded-full px-3 font-semibold tabular-nums', FOCUS, filters.flag === key ? 'bg-[#ECEAE7] text-[#161616]' : 'bg-[#2A2A2A] text-[#C9C5BF] hover:text-[#ECEAE7]')}
        >
          {label} {countText(counts[key])}
        </button>
      ))}
      <span className="mx-1 h-[18px] w-px bg-[#303030]" />
      <select
        aria-label="Stars"
        value={filters.minStars}
        onChange={(e) => onFilters({ ...filters, minStars: Number(e.target.value) })}
        className={cn('h-7 rounded-full bg-[#2A2A2A] px-3 font-semibold text-[#C9C5BF]', FOCUS)}
      >
        <option value={0}>Any stars</option>
        {[1, 2, 3, 4].map((n) => <option key={n} value={n}>★ {n} and up</option>)}
        <option value={5}>★ 5</option>
      </select>
      <span className="flex-1" />
      <label className="flex h-7 w-[220px] items-center gap-2 rounded-[7px] bg-[#2A2A2A] px-2.5 text-[#A19D97] focus-within:ring-2 focus-within:ring-[#E09A6A]/70">
        <Search size={14} aria-hidden />
        <input
          ref={searchRef}
          value={filters.search}
          onChange={(e) => onFilters({ ...filters, search: e.target.value })}
          onKeyDown={(e) => e.key === 'Escape' && (e.currentTarget.blur(), onFilters({ ...filters, search: '' }))}
          placeholder={`Find by name, camera, lens (${keyHint('lib.search')})`}
          aria-label="Find by name, camera or lens"
          className="min-w-0 flex-1 bg-transparent text-[#ECEAE7] outline-none placeholder:text-[#A19D97]"
        />
      </label>
      <select
        aria-label="Order"
        value={filters.sort}
        onChange={(e) => onFilters({ ...filters, sort: e.target.value as Filters['sort'] })}
        className={cn('h-7 rounded-[7px] bg-[#2A2A2A] px-2.5 font-semibold text-[#C9C5BF]', FOCUS)}
      >
        <option value="taken">Capture time</option>
        <option value="name">File name</option>
      </select>
    </div>
  );
}

function Welcome({ onAdd }: { onAdd: () => void }) {
  return (
    <div className="grid flex-1 place-items-center px-6">
      <div className="flex max-w-md flex-col items-center gap-3 text-center">
        <FolderSearch size={30} className="text-[#E09A6A]" aria-hidden />
        <h2 className="text-lg font-bold">Bring in a shoot</h2>
        <p className="leading-5 text-[#C9C5BF]">
          Choose the folder with your RAWs. They stay where they are, on this computer or a drive, and
          you can cull thousands of them with the keys you know, with or without the internet.
        </p>
        <QuietButton fill onClick={onAdd}><Plus size={14} aria-hidden />Add a shoot</QuietButton>
      </div>
    </div>
  );
}

function Nothing({ source, filters, onClear, scanning }: { source: Source; filters: Filters; onClear: () => void; scanning: boolean }) {
  const filtered = filters.flag !== 'all' || filters.minStars > 0 || filters.search.trim();
  return (
    <div className="grid flex-1 place-items-center px-6 text-center text-[#C9C5BF]">
      <div className="flex max-w-sm flex-col items-center gap-3">
        {filtered ? (
          <>
            <p>No photos here match these filters.</p>
            <QuietButton onClick={onClear}>Show all</QuietButton>
          </>
        ) : scanning ? (
          <p className="flex items-center gap-2"><Loader2 size={14} className="animate-spin" aria-hidden />Finding the photos…</p>
        ) : source.kind === 'picks' ? (
          <p>No picks yet. Press P on a photo to pick it.</p>
        ) : source.kind === 'client' ? (
          <p>The client hasn’t picked any of the photos sent from here yet. Their picks show up here as they make them.</p>
        ) : source.kind === 'changed' ? (
          <p>Every photo sent from here is up to date on Virgo.</p>
        ) : source.kind === 'album' ? (
          <p>None of the photos sent to this album are in the Library now.</p>
        ) : source.kind === 'phone' ? (
          <p>No photo here has an edit from the phone now.</p>
        ) : (
          <p>There are no photos in this folder.</p>
        )}
      </div>
    </div>
  );
}

function RootMenu({
  menu, onClose, onReveal, onRescan, onRemove,
}: {
  menu: { root: LibraryRoot; x: number; y: number };
  onClose: () => void;
  onReveal: () => void;
  onRescan: () => void;
  onRemove: () => void;
}) {
  useEffect(() => {
    const close = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [onClose]);
  const item = (label: string, run: () => void, danger = false) => (
    <button
      type="button"
      role="menuitem"
      onClick={() => {
        onClose();
        run();
      }}
      className={cn('flex h-8 w-full items-center rounded-md px-2.5 text-left font-medium hover:bg-[#333333]', danger ? 'text-[#E8A39A]' : 'text-[#ECEAE7]', FOCUS)}
    >
      {label}
    </button>
  );
  return (
    <>
      <div className="fixed inset-0 z-30" onMouseDown={onClose} aria-hidden />
      <div
        role="menu"
        aria-label={menu.root.name}
        className="fixed z-40 w-56 rounded-[10px] bg-[#262321] p-1 shadow-[0_0_0_1px_#3A3431,0_18px_48px_rgba(0,0,0,.6)]"
        style={{ left: Math.max(8, menu.x - 224), top: menu.y + 4 }}
      >
        {menu.root.online && item(navigator.platform.startsWith('Mac') ? 'Show in Finder' : 'Show in Explorer', onReveal)}
        {menu.root.online && item('Look for new photos', onRescan)}
        {item('Take out of the library…', onRemove, true)}
      </div>
    </>
  );
}

function RemoveDialog({ root, onClose, onRemove }: { root: LibraryRoot; onClose: () => void; onRemove: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const dialogRef = useModal<HTMLDivElement>(onClose, !busy);
  return (
    <div className="absolute inset-0 z-30 flex items-start justify-center bg-[rgba(10,8,7,.62)] px-4 py-16">
      <div ref={dialogRef} tabIndex={-1} role="alertdialog" aria-modal="true" aria-labelledby="remove-title" className="flex w-full outline-none max-w-[440px] flex-col gap-3 rounded-xl bg-[#262321] p-[18px] shadow-[0_0_0_1px_#3A3431,0_18px_48px_rgba(0,0,0,.6)]">
        <h2 id="remove-title" className="text-[17px] font-bold">Take “{root.name}” out of the library?</h2>
        <p className="leading-5 text-[#C9C5BF]">
          Its {countText(root.count)} photos stay on the drive, untouched. Their picks, stars and labels here are
          forgotten; stars already written to .xmp files stay in those files.
        </p>
        <div className="flex justify-end gap-2 pt-1">
          <QuietButton onClick={onClose} disabled={busy}>Keep it</QuietButton>
          <QuietButton
            fill
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void onRemove().catch(() => {
                setBusy(false);
                toast.error('It couldn’t be taken out. Try again.');
              });
            }}
          >
            Take it out
          </QuietButton>
        </div>
      </div>
    </div>
  );
}

/** The bar under the header: reading a folder, making previews, copying to a backup. */
function useProgress(
  status: { jobs: { kind: string; rootName: string; done: number; total: number; bytesDone?: number; bytesTotal?: number; error?: string }[]; thumbsLeft: number },
  from: { at: number; left: number } | null,
  all: LibraryPhoto[],
  online: Set<number>,
  fitting: Fitting | null,
): { title: string; detail: string; share: number | null } | null {
  const withPreviews = useMemo(() => all.filter((p) => p.pw && !p.missing && online.has(p.root)).length, [all, online]);
  const scan = status.jobs.find((j) => j.kind === 'scan');
  const copy = status.jobs.find((j) => j.kind === 'copy');
  const left = status.thumbsLeft;
  const done = Math.max(0, withPreviews - left);

  if (scan) {
    return {
      title: `Reading “${scan.rootName}”`,
      detail: scan.total ? `${countText(scan.done)} of ${countText(scan.total)} · you can cull while it works` : 'Finding the photos…',
      share: scan.total ? scan.done / scan.total : null,
    };
  }
  if (left > 0 && withPreviews > 0) {
    const eta = from ? timeLeftText(from.left - left, from.left, from.at) : null;
    return {
      title: 'Making previews',
      detail: [`${countText(done)} of ${countText(withPreviews)}`, eta, 'you can cull while it works'].filter(Boolean).join(' · '),
      share: done / withPreviews,
    };
  }
  if (copy) {
    if (copy.error) return { title: `The backup copy of “${copy.rootName}” stopped`, detail: copy.error, share: null };
    const share = copy.bytesTotal ? (copy.bytesDone ?? 0) / copy.bytesTotal : copy.total ? copy.done / copy.total : 0;
    return {
      title: `Copying “${copy.rootName}” to the backup`,
      detail: `${Math.round(share * 100)}% · ${countText(copy.done)} of ${countText(copy.total)} files`,
      share,
    };
  }
  if (fitting) {
    return {
      title: `Learning how the ${fitting.name} draws its photos`,
      detail: `${Math.round(fitting.done * 100)}% · for Camera Matching in Edit`,
      share: fitting.done,
    };
  }
  return null;
}
