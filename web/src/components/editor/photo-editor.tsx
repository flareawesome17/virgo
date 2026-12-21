'use client';
/* eslint-disable @next/next/no-img-element */

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Bandage, Check, Crop, Flag, Layers, Library, Loader2, Redo2, SlidersHorizontal, SplitSquareHorizontal, Undo2 } from 'lucide-react';
import { toast } from 'sonner';
import { albumSectionsApi, ApiError, formatBytes, queryKeys, storageApi, type StoredFile } from '@/api';
import { useAlbumSections } from '@/hooks/useAlbumSections';
import type { LensChoice, PhotoEdit } from '@/api/endpoints/photoEdits';
import { handOver } from '@/components/media/save-button';
import { useUploadQueue } from '@/components/upload/upload-provider';
import { IS_DESKTOP, IS_WINDOWS } from '@/lib/desktop';
import { autoLight } from '@/lib/photo-edit/auto';
import { profileSettings, withLook, type LookSpec } from '@/lib/photo-edit/looks';
import { crsNumber, crsSpec, normaliseCrs } from '@/lib/photo-edit/crs';
import { mixerBands, neutralBalance, whiteBalanceGains } from '@/lib/photo-edit/develop';
import { EditorUnsupported, PhotoEngine, type Histogram } from '@/lib/photo-edit/engine';
import { cameraDetails, withCameraDetails } from '@/lib/photo-edit/exif';
import { useCameraFits } from './use-camera-fits';
import { lookOf, profileFits, profileNamed, useBakedProfiles, useUserProfiles } from './use-user-profiles';
import { fitUsable } from '@/lib/photo-edit/camera-match';
import { cameraKey, lensKey, lensName as lensDisplayName, lensWarp, lookupLens, withoutLensChoice, type CameraDetails, type LensLookup, type LensRow, type LensTable } from '@/lib/photo-edit/lens';
import { loadLensTable } from '@/lib/photo-edit/lens-table';
import {
  cropForAspect,
  fitCrop,
  flipCrop,
  outputSize,
  turnCrop,
  turnedSize,
  type Geometry,
} from '@/lib/photo-edit/geometry';
import type { ImportedPreset } from '@/lib/photo-edit/lightroom';
import {
  BRUSH_DEFAULTS,
  MAX_MASKS,
  MAX_PARTS,
  MAX_SAMPLES,
  isDetectedKind,
  modelOfMatte,
  PERSON_AREAS,
  maskName,
  newId,
  resetMaskSettings,
  type DetectedKind,
  type LocalKey,
  type MadeKind,
  type Mask,
  type MaskPart,
  type PartKind,
  type PartMode,
} from '@/lib/photo-edit/masks';
import { maskFinder, type FindStatus } from '@/lib/photo-edit/detect';
import type { ModelName } from '@/lib/photo-edit/detect-models';
import { mattesFor, type MatteSet } from '@/lib/photo-edit/masks-raster';
import { shareMatte } from '@/lib/photo-edit/matte-share';
import {
  APPLY_DEFAULTS,
  applyPreset,
  changedGroups,
  crsGroup,
  pasteGroups,
  settingsFrom,
  type ApplyChoices,
  type GroupKey,
  type Preset,
} from '@/lib/photo-edit/presets';
import {
  FULL_CROP,
  SLIDERS,
  freshRecipe,
  isDefaultRecipe,
  normaliseRecipe,
  recipeBytes,
  sameRecipe,
  MAX_RECIPE_BYTES,
  type CropAspect,
  type CropRect,
  type CrsSettings,
  type QuarterTurns,
  type Recipe,
  type SliderKey,
} from '@/lib/photo-edit/recipe';
import { applyChange, mergeChanges, recipeChange, type SyncChange } from '@/lib/photo-edit/auto-sync';
import { developRaw, isRawFile, previewOf, RAW_NEEDS_DESKTOP, type DeepPixels, type RawSource } from '@/lib/photo-edit/source';
import { closePhoto, dropAhead, openAhead, openPhoto, takeAhead, type OpenedPhoto } from './photo-loader';
import {
  MAX_SPOTS,
  fallbackSource,
  makeSpot,
  searchBox,
  sizeFromSteps,
  sourcesIn,
  stepsFromSize,
  type Spot,
  type SpotKind,
} from '@/lib/photo-edit/spots';
import { FIT, zoomAround } from '@/lib/photo-edit/stage-zoom';
import { isKey, isMac, keyHint, pressedDigit, pressedKey, shortcut, shownKeys, whichKey, type ShortcutId } from '@/lib/keymap';
import { LABELS } from '@/lib/library/xmp';
import { useKeyScope, useOpenKeys } from '@/components/keyboard/keyboard-sheet';
import { cn } from '@/lib/utils';
import { CropOverlay } from './crop-overlay';
import { useStageZoom } from './use-stage-zoom';
import { AdjustPanel, type Picking } from './adjust-panel';
import { THUMB_EDGE, type ProfileUi } from './profile-panel';
import { MIXER_PREFIX, type CrsPatch, type MixerUi } from './develop-panels';
import { ASPECTS, CropPanel, FOCUS, QuietButton } from './edit-panels';
import { ImportDialog } from './import-dialog';
import { LensPicker } from './lens-picker';
import { MaskOverlay, type BrushSettings, type Creating } from './mask-overlay';
import { MaskBar, MaskList, MaskPanel, brushSlider } from './masks-panel';
import { NewPresetDialog } from './new-preset-dialog';
import { PastePanel } from './paste-panel';
import { PresetDetail, PresetList } from './preset-panels';
import { RemoveOverlay } from './remove-overlay';
import { REMOVE_BRUSH, RemovePanel, type RemoveBrush } from './remove-panel';
import { SaveDialog, type SaveChoices, type SectionChoice } from './save-dialog';

/** The section choice last made when saving in an album, kept per album on this device. */
const SAVE_SECTION_KEY = (albumId: string) => `virgo.editor.saveSection.${albumId}`;

function rememberedSection(albumId: string | null, sections: readonly { id: string }[]): SectionChoice {
  if (!albumId || typeof window === 'undefined') return { kind: 'keep' };
  try {
    const kept = JSON.parse(localStorage.getItem(SAVE_SECTION_KEY(albumId)) ?? 'null') as SectionChoice | null;
    if (kept?.kind === 'none') return kept;
    // A section deleted since: back to where the original is.
    if (kept?.kind === 'existing' && sections.some((s) => s.id === kept.id)) return kept;
  } catch {
    // Unreadable: the default.
  }
  return { kind: 'keep' };
}

/** Section names match ignoring case and spaces at the ends, as the album does. */
function sameSectionName(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/**
 * Where the saved photo is filed: undefined leaves it alone (a replacement
 * stays where it is; a copy with nothing to join is unsorted). A new section
 * is made now, or the one of that name is used.
 */
async function placeSaved(
  albumId: string,
  choice: SectionChoice,
  sections: readonly { id: string; name: string }[],
  original: string | null,
  replacing: boolean,
): Promise<{ id: string | null; name: string | null } | undefined> {
  switch (choice.kind) {
    case 'keep':
      return replacing || !original ? undefined : { id: original, name: sections.find((s) => s.id === original)?.name ?? null };
    case 'none':
      return replacing && original ? { id: null, name: null } : undefined;
    case 'existing':
      return { id: choice.id, name: sections.find((s) => s.id === choice.id)?.name ?? null };
    case 'new': {
      const found = sections.find((s) => sameSectionName(s.name, choice.name));
      if (found) return { id: found.id, name: found.name };
      const made = await albumSectionsApi.create(albumId, choice.name);
      return { id: made.id, name: made.name };
    }
  }
}
import styles from './editor.module.css';
import { recordElsewhere, useEditHistory, type HistoryStore } from './use-edit-history';
import { VersionsPanel } from './versions-panel';
import { useEditStore, type EditStore, type OpenedEdit } from './edit-store';
import { OWN_GROUP, usePresets } from './use-presets';

/**
 * The photo editor ships in the desktop app first. One flag, so the web gets
 * it by changing this line once the desktop has been lived with.
 */
export const PHOTO_EDITOR = IS_DESKTOP;

const NO_MATTES: MatteSet = {};
/** How long after the last change the recipe is sent. */
const AUTOSAVE_MS = 800;
/** Photos asked about, and pasted onto, per request. */
const LOOKUP_CHUNK = 500;
const PASTE_CHUNK = 200;
/** How long Auto sync waits after the last change before sending it on. */
const AUTO_SYNC_MS = 600;
/** Recipes sent per paste request: under the API's 100 KB body, with room for the keys. */
const PASTE_BYTES = 80_000;

const photoEditKey = (key: string) => ['photo-edit', key] as const;

type Tool = 'edit' | 'crop' | 'remove' | 'masks' | 'presets';

/** Edits copied from one photo, waiting to be pasted. */
interface Clip {
  from: string;
  /** The photo the edits came from. */
  key: string;
  recipe: Recipe;
  /** The groups the last paste used; Crop starts off. */
  groups: Set<GroupKey>;
}

/** The Presets tool's settings, kept while moving between photos. */
interface PresetUi {
  /** 0–200, percent. */
  amount: number;
  keep: Omit<ApplyChoices, 'amount'>;
  selectedId: string | null;
}

/** What the session shares with each photo it opens. */
interface Shared {
  store: HistoryStore;
  clip: Clip | null;
  setClip: (clip: Clip | null) => void;
  edited: Set<string>;
  markEdited: (key: string, edited: boolean) => void;
  tool: Tool;
  setTool: (tool: Tool) => void;
  presetUi: PresetUi;
  setPresetUi: (change: (ui: PresetUi) => PresetUi) => void;
  /** Auto sync, which stays on from photo to photo. */
  autoSync: boolean;
  setAutoSync: (on: boolean) => void;
}

export interface PhotoEditorProps {
  /** The photos that can be edited, in the album's order. */
  files: StoredFile[];
  index: number;
  albumId: string | null;
  albumName: string | null;
  onIndexChange: (index: number) => void;
  onClose: (lastKey: string) => void;
  /**
   * The desktop Library's cull, from inside the editor: P picks, X rejects,
   * U takes the flag off, 0–5 stars, G goes back to the grid. Album photos
   * have none, and P opens Presets there.
   */
  cull?: Cull;
  /** Photos chosen in the Library: Ctrl Shift S pastes this photo's edits onto them. */
  selection?: readonly string[];
}

/** The Library's flags and stars, by photo key. */
export interface Cull {
  flags: ReadonlyMap<string, -1 | 0 | 1>;
  flag: (key: string, flag: -1 | 0 | 1) => void;
  rate: (key: string, stars: number) => void;
  /** Colour labels by photo key, for 6–9 to put one on or take it off. */
  labels?: ReadonlyMap<string, string | null>;
  label?: (key: string, label: string | null) => void;
}

export function PhotoEditor(props: PhotoEditorProps) {
  const editStore = useEditStore();
  const file = props.files[props.index];
  const [store] = useState<HistoryStore>(() => new Map());
  const [clip, setClip] = useState<Clip | null>(null);
  const [tool, setTool] = useState<Tool>('edit');
  const [presetUi, setPresetUiState] = useState<PresetUi>({
    amount: 100,
    keep: { keepCrop: APPLY_DEFAULTS.keepCrop, keepWhiteBalance: APPLY_DEFAULTS.keepWhiteBalance, keepExposure: APPLY_DEFAULTS.keepExposure },
    selectedId: null,
  });
  const setPresetUi = useCallback((change: (ui: PresetUi) => PresetUi) => setPresetUiState(change), []);
  const [autoSync, setAutoSync] = useState(false);
  // The ? sheet opens on the editor's keys, with the Library's cull keys when opened from there.
  useKeyScope('editor', { library: !!props.cull });

  // Which photos carry an edit, for the filmstrip's marks: asked once, then
  // kept up to date by what happens here.
  const [lookedUp, setLookedUp] = useState<Set<string>>(() => new Set());
  const [marks, setMarks] = useState<Map<string, boolean>>(() => new Map());
  const keys = useMemo(() => props.files.map((f) => f.key), [props.files]);
  const keysId = keys.join('\n');
  useEffect(() => {
    let live = true;
    (async () => {
      const found = new Set<string>();
      for (let i = 0; i < keys.length; i += LOOKUP_CHUNK) {
        const edits = await editStore.lookup(keys.slice(i, i + LOOKUP_CHUNK));
        for (const edit of edits) if (edit.recipe) found.add(edit.key);
      }
      if (live) setLookedUp(found);
    })().catch(() => {
      // An older server, or offline: the strip shows no marks, nothing else changes.
    });
    return () => {
      live = false;
    };
    // The keys, not the array: a re-render with the same photos asks nothing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keysId]);
  const markEdited = useCallback(
    (key: string, on: boolean) => setMarks((prev) => (prev.get(key) === on ? prev : new Map(prev).set(key, on))),
    [],
  );
  const edited = useMemo(() => {
    const set = new Set(lookedUp);
    for (const [key, on] of marks) {
      if (on) set.add(key);
      else set.delete(key);
    }
    return set;
  }, [lookedUp, marks]);

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
      // Photos opened ahead go with the editor (each photo's session lets them be).
      dropAhead();
    };
  }, []);

  const shared: Shared = { store, clip, setClip, edited, markEdited, tool, setTool, presetUi, setPresetUi, autoSync, setAutoSync };
  if (!file) return null;
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Editing ${file.originalName}`}
      className={cn('dark fixed inset-0 z-[60] flex flex-col bg-[#161311] text-[13px] text-[#ECEAE7]', styles.root)}
    >
      {/* One session per photo: its own pixels and graphics; its history is kept in the store. */}
      <PhotoSession key={file.key} file={file} shared={shared} {...props} />
    </div>
  );
}

function PhotoSession({ file, files, index, albumId, albumName, onIndexChange, onClose, shared, cull, selection }: PhotoEditorProps & { file: StoredFile; shared: Shared }) {
  const editStore = useEditStore();
  const edit = useQuery<OpenedEdit>({
    queryKey: photoEditKey(file.key),
    queryFn: () => editStore.get(file.key),
    staleTime: 0,
    retry: (count, error) => !(error instanceof ApiError && error.status >= 400 && error.status < 500) && count < 2,
  });

  // An API from before the editor has no such route: the photo still opens,
  // unedited, and the bar says edits are not being kept.
  const missingRoute = edit.error instanceof ApiError && edit.error.status === 404 && edit.error.message.startsWith('Cannot ');
  const refused = edit.error instanceof ApiError && (edit.error.status === 403 || (edit.error.status === 404 && !missingRoute));
  const ready = edit.isSuccess || missingRoute;
  const opened = useMemo(() => normaliseRecipe(edit.data?.recipe ?? null), [edit.data]);

  const close = useCallback(() => onClose(file.key), [file.key, onClose]);
  const frame = { file, files, index, albumName, edited: shared.edited, flags: cull?.flags, onClose: close, onIndexChange };

  if (refused) {
    return (
      <Shell {...frame}>
        <Message>{edit.error instanceof Error ? edit.error.message : 'This photo can’t be edited.'}</Message>
      </Shell>
    );
  }
  if (!ready) {
    return (
      <Shell {...frame}>
        {edit.isError ? (
          <Message>
            Couldn’t reach Virgo to open this photo’s edits.{' '}
            <button type="button" className="font-semibold text-[#E09A6A]" onClick={() => edit.refetch()}>Try again</button>
          </Message>
        ) : (
          <Opening file={file} />
        )}
      </Shell>
    );
  }
  return (
    <Workbench
      file={file}
      files={files}
      index={index}
      albumId={albumId}
      albumName={albumName}
      opened={opened}
      openedEdit={edit.data}
      cull={cull}
      selection={selection}
      saving={!missingRoute}
      shared={shared}
      onIndexChange={onIndexChange}
      onClose={close}
    />
  );
}

function Message({ children }: { children: ReactNode }) {
  return <div className="grid h-full place-items-center px-6 text-center text-[#C9C5BF]"><p className="max-w-md">{children}</p></div>;
}

function Opening({ file }: { file: StoredFile }) {
  const raw = isRawFile(file);
  return (
    <div className="relative grid h-full place-items-center">
      {file.blurDataUrl && (
        <img src={file.blurDataUrl} alt="" aria-hidden className="absolute inset-6 m-auto max-h-[calc(100%-3rem)] max-w-[calc(100%-3rem)] object-contain opacity-60 blur-sm" />
      )}
      <span className="relative inline-flex items-center gap-2 rounded-full bg-black/60 px-3 py-1.5 text-xs text-[#ECEAE7]">
        <Loader2 size={14} className="animate-spin" aria-hidden />
        {raw ? 'Developing the RAW…' : 'Opening the original…'}
      </span>
    </div>
  );
}

/** What to do while a part is being made; the first is also said over the picture. */
const CREATING_HINTS: Record<MadeKind, [string, string][]> = {
  linear: [['Drag', 'From where it is full to where it fades out'], ['Esc', 'Cancel']],
  radial: [['Drag', 'From the middle outward'], ['Shift', 'A circle'], ['Esc', 'Cancel']],
  brush: [['Paint', 'Where it should apply'], ['Alt', 'Erase'], ['[ ]', 'Brush size'], ['A', 'Auto Mask'], ['Esc', 'Stop']],
  lasso: [['Drag', 'Round what it applies to'], ['Esc', 'Cancel']],
  colour: [['Click', 'A colour in the photo'], ['Esc', 'Cancel']],
  brightness: [['Click', 'A brightness in the photo'], ['Esc', 'Cancel']],
  object: [['Drag', 'A box round one thing'], ['Esc', 'Cancel']],
};

const TOOLS = [
  ['edit', 'Edit', SlidersHorizontal],
  ['crop', 'Crop', Crop],
  ['remove', 'Remove', Bandage],
  ['masks', 'Masks', Layers],
  ['presets', 'Presets', Library],
] as const;

/** The frame around the picture: the bar, the filmstrip and the hints. */
function Shell({
  file,
  files,
  index,
  albumName,
  edited,
  onClose,
  onIndexChange,
  children,
  tool,
  onTool,
  actions,
  status,
  hints,
  picks,
  onPick,
  flags,
}: {
  file: StoredFile;
  files: StoredFile[];
  index: number;
  albumName: string | null;
  edited: Set<string>;
  flags?: ReadonlyMap<string, -1 | 0 | 1>;
  onClose: () => void;
  onIndexChange: (index: number) => void;
  children: ReactNode;
  tool?: Tool;
  onTool?: (tool: Tool) => void;
  actions?: ReactNode;
  status?: ReactNode;
  hints?: [string, string][];
  picks?: Set<string> | null;
  onPick?: (index: number, run: boolean) => void;
}) {
  const openKeys = useOpenKeys();
  return (
    <>
      {/* Over the window's own title bar, as the photo viewer is: its empty space moves the window. */}
      <header
        data-tauri-drag-region
        className={cn(
          'flex min-h-12 flex-wrap items-center gap-2.5 border-b border-[#303030] bg-[#1A1A1A] py-2 pl-4 pr-3.5',
          IS_DESKTOP && !IS_WINDOWS && 'pl-20',
        )}
      >
        <button type="button" onClick={onClose} className={cn('flex items-center gap-1.5 rounded-md font-medium text-[#A19D97] hover:text-[#ECEAE7]', FOCUS)}>
          <ArrowLeft size={14} aria-hidden />
          {albumName ?? 'Back'}
        </button>
        <span className="text-[#303030]">/</span>
        <h1 className="max-w-[16rem] truncate text-sm font-semibold">{file.originalName}</h1>
        <span className="text-xs tabular-nums text-[#A19D97]">{index + 1} of {files.length}</span>
        <span data-tauri-drag-region className="flex-1 self-stretch" />
        {tool && onTool && (
          <nav aria-label="Tools" className="flex gap-0.5 rounded-[9px] bg-[#212121] p-[3px]">
            {TOOLS.map(([value, label, Icon]) => (
              <button
                key={value}
                type="button"
                aria-current={tool === value ? 'page' : undefined}
                onClick={() => onTool(value)}
                className={cn(
                  'flex h-7 items-center gap-1.5 rounded-[7px] pl-2.5 pr-3 font-semibold',
                  tool === value ? 'bg-[#2A2A2A] text-[#ECEAE7]' : 'text-[#A19D97] hover:text-[#ECEAE7]',
                  FOCUS,
                )}
              >
                <Icon size={14} aria-hidden className={tool === value ? 'text-[#E09A6A]' : undefined} />
                {label}
              </button>
            ))}
          </nav>
        )}
        <span data-tauri-drag-region className="flex-1 self-stretch" />
        {actions}
      </header>
      <div className="relative flex min-h-0 flex-1 bg-[#1A1A1A]">{children}</div>
      <Filmstrip files={files} index={index} edited={edited} flags={flags} picks={picks ?? null} onChoose={onIndexChange} onPick={onPick} />
      <footer className="flex min-h-[30px] flex-wrap items-center gap-x-3.5 gap-y-1 border-t border-[#303030] bg-[#1A1A1A] px-4 py-1 text-xs text-[#A19D97]">
        {hints?.map(([key, text]) => (
          <span key={key} className="flex items-center gap-1.5">
            <kbd className="whitespace-nowrap rounded bg-[#2A2A2A] px-1.5 py-px font-sans text-[11px] font-semibold text-[#C9C5BF]">{key}</kbd>
            {text}
          </span>
        ))}
        <button
          type="button"
          onClick={() => openKeys('editor')}
          className={cn('flex items-center gap-1.5 rounded font-semibold text-[#ECEAE7] hover:text-white', FOCUS)}
        >
          <kbd className="rounded bg-[#3A3A3A] px-1.5 py-px font-sans text-[11px] font-semibold text-[#ECEAE7]">?</kbd>All keys
        </button>
        <span className="flex-1" />
        {status}
      </footer>
    </>
  );
}

function Filmstrip({
  files,
  index,
  edited,
  picks,
  onChoose,
  onPick,
  flags,
}: {
  files: StoredFile[];
  index: number;
  edited: Set<string>;
  /** While pasting to many: the photos picked. Clicks pick instead of opening. */
  picks: Set<string> | null;
  onChoose: (index: number) => void;
  onPick?: (index: number, run: boolean) => void;
  /** The Library's flags: picks marked, rejects dimmed. */
  flags?: ReadonlyMap<string, -1 | 0 | 1>;
}) {
  const currentRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    currentRef.current?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [index]);
  if (files.length < 2) return null;
  return (
    <div
      className="flex items-center gap-1.5 overflow-x-auto border-t border-[#303030] bg-[#1A1A1A] px-3.5 py-2.5"
      role="list"
      aria-label={picks ? 'Photos to paste onto' : 'Photos'}
    >
      {files.map((file, i) => {
        const picked = picks?.has(file.key) ?? false;
        const isEdited = edited.has(file.key);
        const flag = flags?.get(file.key) ?? 0;
        return (
          <button
            key={file.key}
            ref={i === index ? currentRef : undefined}
            type="button"
            role="listitem"
            aria-label={`${file.originalName}${i === index ? ', open' : ''}${isEdited ? ', edited' : ''}${flag === 1 ? ', a pick' : flag === -1 ? ', rejected' : ''}${picks ? (picked ? ', picked' : ', not picked') : ''}`}
            aria-current={i === index ? 'true' : undefined}
            onClick={(event) => (picks && onPick ? onPick(i, event.shiftKey) : onChoose(i))}
            className={cn(
              'relative h-[52px] w-[78px] shrink-0 overflow-hidden rounded-[3px] bg-[#2A2A2A]',
              i === index
                ? 'shadow-[0_0_0_2px_#E09A6A]'
                : picked
                  ? 'shadow-[0_0_0_2px_#ECEAE7]'
                  : flag === -1
                    ? 'opacity-30 shadow-[0_0_0_1px_rgba(255,255,255,0.06)] hover:opacity-60'
                    : 'opacity-80 shadow-[0_0_0_1px_rgba(255,255,255,0.06)] hover:opacity-100',
              FOCUS,
            )}
          >
            {(file.thumbnailUrl ?? file.blurDataUrl) && (
              <img src={file.thumbnailUrl ?? file.blurDataUrl ?? undefined} alt="" loading="lazy" draggable={false} className="size-full object-contain" />
            )}
            {flag === 1 && (
              <span className="absolute bottom-[3px] left-[3px] grid size-3.5 place-items-center rounded-full bg-[#ECEAE7]" aria-hidden>
                <Flag size={8} strokeWidth={3} className="text-[#161616]" />
              </span>
            )}
            {isEdited && (
              <span className="absolute bottom-[3px] right-[3px] grid size-3.5 place-items-center rounded-[3px] bg-black/60" aria-hidden>
                <SlidersHorizontal size={9} strokeWidth={2.4} className="text-white" />
              </span>
            )}
            {picked && (
              <span className="absolute left-[3px] top-[3px] grid size-3.5 place-items-center rounded-full bg-[#ECEAE7]" aria-hidden>
                <Check size={9} strokeWidth={3.4} className="text-[#161616]" />
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/**
 * The photo as opened. A RAW keeps no full-size pixels while editing — the
 * desktop app develops it again, at full size, when a copy is saved — so
 * `full` is null, `size` says how big it develops and `raw` where from.
 */
type Loaded = { full: ImageBitmap | null; preview: ImageBitmap; original: Blob | null; size: { width: number; height: number }; raw: RawSource | null };

/** The full-size pixels a copy is drawn from: the decoded JPEG, or the RAW developed again. */
async function fullPixels(loaded: Loaded, engine: PhotoEngine): Promise<{ pixels: ImageBitmap | DeepPixels; done: () => void }> {
  if (!loaded.raw) {
    const full = loaded.full!;
    if (Math.max(full.width, full.height) <= engine.maxTextureSize) return { pixels: full, done: () => {} };
    const smaller = await previewOf(full, engine.maxTextureSize);
    return { pixels: smaller, done: () => smaller.close() };
  }
  const deep = engine.canDrawDeep;
  const out = await developRaw(loaded.raw, { half: false, maxEdge: engine.maxTextureSize, deep, rgba: !deep });
  if (out.deep) return { pixels: { width: out.width, height: out.height, data: out.deep }, done: () => {} };
  const bitmap = await createImageBitmap(new ImageData(out.rgba!, out.width, out.height));
  return { pixels: bitmap, done: () => bitmap.close() };
}

type SaveState = 'saved' | 'pending' | 'saving' | 'failed' | 'off';

/** A preset just put on this photo: what it went onto, so Amount can redo it. */
interface Applied {
  preset: Preset;
  base: Recipe;
  result: Recipe;
}

/** Paste to many: from copied edits (or this photo's), or from a preset. */
type Pasting = { kind: 'edits'; from: string; fromKey: string; source: Recipe } | { kind: 'preset'; preset: Preset };

/** `items` in runs whose JSON stays under `bytes`; one item larger than that goes alone. */
function bySize<T>(items: readonly T[], bytes: number): T[][] {
  const runs: T[][] = [];
  let run: T[] = [];
  let size = 0;
  for (const item of items) {
    const weight = recipeBytes(item) + 1;
    if (run.length && size + weight > bytes) {
      runs.push(run);
      run = [];
      size = 0;
    }
    run.push(item);
    size += weight;
  }
  if (run.length) runs.push(run);
  return runs;
}

/**
 * The part of the canvas the stage shows, with a margin, in canvas pixels
 * from its top left: zoomed in, only that part needs drawing.
 */
function inSight(canvas: HTMLCanvasElement, stage: HTMLElement | null): [number, number, number, number] | undefined {
  if (!stage) return undefined;
  const box = canvas.getBoundingClientRect();
  const view = stage.getBoundingClientRect();
  if (!box.width || !box.height) return undefined;
  const margin = 96;
  const left = Math.max(box.left, view.left - margin);
  const top = Math.max(box.top, view.top - margin);
  const right = Math.min(box.right, view.right + margin);
  const bottom = Math.min(box.bottom, view.bottom + margin);
  if (right <= left || bottom <= top) return [0, 0, 0, 0];
  const sx = canvas.width / box.width;
  const sy = canvas.height / box.height;
  return [(left - box.left) * sx, (top - box.top) * sy, (right - left) * sx, (bottom - top) * sy];
}

function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

function Workbench({
  file,
  files,
  index,
  albumId,
  albumName,
  opened,
  openedEdit,
  cull,
  selection,
  saving: keepsEdits,
  shared,
  onIndexChange,
  onClose,
}: {
  file: StoredFile;
  files: StoredFile[];
  index: number;
  albumId: string | null;
  albumName: string | null;
  opened: Recipe;
  /** The edit as the store gave it: where it came from, and the sidecar it goes into. */
  openedEdit: OpenedEdit | undefined;
  cull?: Cull;
  selection?: readonly string[];
  /** False when the API cannot store edits; the editor still works. */
  saving: boolean;
  shared: Shared;
  onIndexChange: (index: number) => void;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const editStore: EditStore = useEditStore();
  const lensChoicesKey = useMemo(
    () => (editStore.id === 'album' ? ['photo-edits', 'lens-choices'] : ['photo-edits', 'lens-choices', editStore.id]),
    [editStore.id],
  );
  const { enqueue } = useUploadQueue();
  // Sections the saved photo can be filed under: for those who may arrange the album.
  const canFile = !!albumId && file.capabilities.manage;
  const { sections: albumSections } = useAlbumSections(canFile ? albumId : undefined);
  const { store, clip, setClip, edited, markEdited, tool, setTool, presetUi, setPresetUi, autoSync, setAutoSync } = shared;
  const history = useEditHistory(opened, store, file.key);
  const presets = usePresets();
  const [draft, setDraftState] = useState<Recipe | null>(null);
  const draftRef = useRef<Recipe | null>(null);
  const setDraft = useCallback((next: Recipe | null) => {
    draftRef.current = next;
    setDraftState(next);
  }, []);
  const recipe = draft ?? history.recipe;
  const recipeRef = useRef(recipe);
  useLayoutEffect(() => {
    recipeRef.current = recipe;
  });

  const [before, setBefore] = useState(false);
  const [split, setSplit] = useState<number | null>(null);
  const [histogram, setHistogram] = useState<Histogram | null>(null);
  const [saveOpen, setSaveOpen] = useState(false);
  const [newPresetOpen, setNewPresetOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  // How much of a replacement has reached the bucket, 0–1, while it uploads.
  const [uploaded, setUploaded] = useState<number | null>(null);
  const [saveState, setSaveState] = useState<SaveState>(keepsEdits ? 'saved' : 'off');
  const [problem, setProblem] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [hover, setHover] = useState<Preset | null>(null);
  const [applied, setApplied] = useState<Applied | null>(null);
  const [pasting, setPasting] = useState<Pasting | null>(null);
  const [picks, setPicks] = useState<Set<string>>(() => new Set());
  const [anchor, setAnchor] = useState<number | null>(null);
  const [chosen, setChosen] = useState<Set<GroupKey>>(() => new Set());
  const [pastingBusy, setPastingBusy] = useState(false);
  // By key: the pins hidden (H), the photo's details (I), a new version asked for (Ctrl N).
  const [pinsHidden, setPinsHidden] = useState(false);
  const [infoShown, setInfoShown] = useState(false);
  const [versionAsk, setVersionAsk] = useState(0);
  // The crop's shape before A unlocked it, for A to lock it again.
  const lastAspect = useRef<CropAspect>('original');
  const [picking, setPicking] = useState<Picking>(null);
  const [mixerUi, setMixerUi] = useState<MixerUi>({ mode: 'hue', colour: 'Orange' });
  // The Masks tool: the chosen mask and part, a part being made, the overlay and the brush.
  const [maskSel, setMaskSel] = useState<{ mask: string | null; part: string | null }>({ mask: null, part: null });
  const [creating, setCreating] = useState<(Creating & { mask: string | null; newId: string; name: string }) | null>(null);
  const [overlayOn, setOverlayOn] = useState(true);
  const [brush, setBrush] = useState<BrushSettings>({ ...BRUSH_DEFAULTS, auto: false, erase: false });
  // The Remove tool: the chosen spot, the brush new spots are made with, and Find dust.
  const [spotSel, setSpotSel] = useState<string | null>(null);
  const [removeBrush, setRemoveBrush] = useState<RemoveBrush>(REMOVE_BRUSH);
  const [dust, setDust] = useState<number | null>(null);
  /** The places tried for a spot's source, best first; "/" moves to the next. */
  const sourcesRef = useRef<{ id: string; choices: [number, number][]; at: number } | null>(null);
  const dialogOpen = saveOpen || newPresetOpen || importOpen;

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<PhotoEngine | null>(null);
  const [stage, setStage] = useState({ width: 0, height: 0 });

  // The original's size, upright: from the decoded photo once it is here,
  // from the listing until then.
  const original = useMemo(
    () =>
      loaded
        ? loaded.size
        : { width: file.width ?? 3, height: file.height ?? 2 },
    [loaded, file.width, file.height],
  );
  const frame = turnedSize(original.width, original.height, recipe.turns);

  // ---- lens corrections (Phase 7) ----
  const [camera, setCamera] = useState<{ key: string; details: CameraDetails | null }>({ key: '', details: null });
  const photoCamera = camera.key === file.key ? camera.details : null;
  const [lensTable, setLensTable] = useState<LensTable | null>(null);
  const [lensTableFailed, setLensTableFailed] = useState(false);
  const [lensPickerOpen, setLensPickerOpen] = useState(false);
  useEffect(() => {
    if (!loaded || lensTable) return;
    let live = true;
    loadLensTable().then(
      (table) => live && setLensTable(table),
      () => live && setLensTableFailed(true),
    );
    return () => {
      live = false;
    };
  }, [loaded, lensTable]);
  const lensChoices = useQuery({
    queryKey: lensChoicesKey,
    queryFn: () => editStore.lensChoices(),
    staleTime: 5 * 60_000,
    retry: false,
  });
  const cameraChoices: readonly LensChoice[] = useMemo(() => lensChoices.data ?? [], [lensChoices.data]);
  const lensSetup = recipe.crs.LensProfileSetup;
  const lensName = recipe.crs.LensProfileName;
  const lensFocal = recipe.crs.LensProfileFocalLength;
  const lensLookup: LensLookup | null = useMemo(() => {
    if (!lensTable || camera.key !== file.key) return null;
    const own: CrsSettings = {};
    if (lensSetup !== undefined) own.LensProfileSetup = lensSetup;
    if (lensName !== undefined) own.LensProfileName = lensName;
    if (lensFocal !== undefined) own.LensProfileFocalLength = lensFocal;
    return lookupLens(lensTable, camera.details ?? {}, own, cameraChoices);
  }, [lensTable, camera, file.key, lensSetup, lensName, lensFocal, cameraChoices]);
  const lensProfile = lensLookup?.profile ?? null;

  const lensRemembers = !!lensLookup && (lensLookup.profile ? lensLookup.profile.from === 'camera' : lensLookup.why !== 'phone') && !photoCamera?.lens;
  const useLens = useCallback(
    (lens: LensRow, focal: number | null) => {
      setLensPickerOpen(false);
      const key = lensKey(lens);
      const base = draftRef.current ?? history.recipe;
      const camera = photoCamera ? cameraKey(photoCamera) : null;
      const forCamera = lensRemembers && !!camera;
      // Kept for the camera, the lens is the camera's, and this photo finds it
      // there as its other photos will; otherwise it is this photo's own.
      const crs: CrsSettings = forCamera
        ? withoutLensChoice({ ...base.crs, LensProfileEnable: 1 })
        : { ...base.crs, LensProfileEnable: 1, LensProfileSetup: 'Custom', LensProfileName: key };
      if (!forCamera && focal) crs.LensProfileFocalLength = focal;
      else if (!forCamera) delete crs.LensProfileFocalLength;
      history.commit({ ...base, crs: normaliseCrs(crs) }, `Lens: ${lensDisplayName(lens)}`);
      setDraft(null);
      if (forCamera && camera) {
        const choice: LensChoice = { camera, lens: key, focal };
        queryClient.setQueryData<LensChoice[]>(lensChoicesKey, (was) => [choice, ...(was ?? []).filter((c) => c.camera !== camera)]);
        editStore.saveLensChoice(camera, key, focal).then(
          () => queryClient.invalidateQueries({ queryKey: lensChoicesKey }),
          (err: unknown) => {
            void queryClient.invalidateQueries({ queryKey: lensChoicesKey });
            toast.error('Couldn’t keep the lens for this camera', { description: err instanceof Error ? err.message : undefined });
          },
        );
      }
    },
    [history, setDraft, photoCamera, lensRemembers, queryClient, editStore, lensChoicesKey],
  );

  // ---- graphics and pixels ----
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    try {
      engineRef.current = new PhotoEngine(canvas);
    } catch (err) {
      // Whether the graphics start is only known once the canvas exists.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setProblem(err instanceof EditorUnsupported ? err.message : 'The editor couldn’t start its graphics on this computer.');
      return;
    }
    const lost = (event: Event) => {
      event.preventDefault();
      if (engineRef.current) engineRef.current.lost = true;
      setProblem('The graphics were reset. Close the editor and open the photo again.');
    };
    canvas.addEventListener('webglcontextlost', lost);
    return () => {
      canvas.removeEventListener('webglcontextlost', lost);
      engineRef.current?.dispose();
      engineRef.current = null;
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let made: OpenedPhoto | null = null;
    (async () => {
      try {
        // RAW files are developed only in the desktop app, so the website
        // says so before downloading anything.
        if (isRawFile(file) && !IS_DESKTOP) {
          setProblem(RAW_NEEDS_DESKTOP);
          return;
        }
        const engine = engineRef.current;
        if (!engine) return;
        const opened = await (takeAhead(file.key) ?? openPhoto(file, editStore, engine, controller.signal));
        if (controller.signal.aborted || engine !== engineRef.current) {
          closePhoto(opened);
          return;
        }
        made = opened;
        setCamera({ key: file.key, details: opened.camera });
        engine.setSource(opened.preview, opened.size, opened.deep, opened.raw !== null);
        setLoaded({ full: opened.full, preview: opened.preview, original: opened.original, size: opened.size, raw: opened.raw });
      } catch (err) {
        if (controller.signal.aborted) return;
        setProblem(err instanceof Error ? err.message : 'This photo could not be opened.');
      }
    })();
    return () => {
      controller.abort();
      if (made) closePhoto(made);
    };
  }, [file, editStore]);

  // The photos either side open in the background once this one is up, so the arrow keys don't wait.
  useEffect(() => {
    if (!loaded || !editStore.loadsAhead) return;
    const engine = engineRef.current;
    if (!engine) return;
    const timer = setTimeout(() => openAhead([files[index + 1], files[index - 1]].filter((f): f is StoredFile => !!f), editStore, engine), 120);
    return () => clearTimeout(timer);
  }, [loaded, files, index, editStore]);

  useLayoutEffect(() => {
    const node = stageRef.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => {
      setStage({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  // ---- presets ----
  const presetsTool = tool === 'presets';
  // The photo's size goes with every choice: radial masks from Lightroom presets fit it.
  const choices: ApplyChoices = useMemo(
    () => ({ ...presetUi.keep, amount: presetUi.amount / 100, size: original }),
    [presetUi.keep, presetUi.amount, original],
  );
  // A preset just applied is still "on" until something else changes the photo.
  const appliedNow = applied && sameRecipe(history.recipe, applied.result) ? applied : null;
  const presetBase = appliedNow ? appliedNow.base : history.recipe;
  const preview = useMemo(
    () => (presetsTool && hover && !draft ? applyPreset(presetBase, hover.settings, choices) : null),
    [presetsTool, hover, draft, presetBase, choices],
  );
  // ---- profile ----
  const [profileHover, setProfileHover] = useState<LookSpec | null>(null);
  const isRaw = !!loaded?.raw;
  const profileView = useMemo(
    () => (profileHover && !draft ? { ...recipe, crs: withLook(recipe.crs, profileHover, isRaw) } : null),
    [profileHover, draft, recipe, isRaw],
  );
  const view = preview ?? profileView ?? recipe;
  const committed = history.recipe;
  // Camera Matching: this RAW's camera as the Library has fitted it, if well enough.
  const cameraFits = useCameraFits();
  const cameraFit = useMemo(() => {
    const key = isRaw && photoCamera ? cameraKey(photoCamera) : null;
    return (key && cameraFits.find((fit) => fit.camera === key && fitUsable(fit))) || null;
  }, [cameraFits, isRaw, photoCamera]);
  // Profiles brought to this computer: the ones that can draw this photo, and
  // the one the shown edit names, baked.
  const userProfiles = useUserProfiles();
  const bakedProfiles = useBakedProfiles(userProfiles.rows);
  const myRows = useMemo(
    () => userProfiles.rows.filter((row) => profileFits(row, isRaw, photoCamera?.make, photoCamera?.model)),
    [userProfiles.rows, isRaw, photoCamera],
  );
  const myLooks = useMemo(() => myRows.map(lookOf), [myRows]);
  const namedProfile = view.crs.CameraProfile;
  const userProfile = useMemo(() => {
    const row = profileNamed(myRows, namedProfile);
    return row ? bakedProfiles.get(row.name.toLowerCase()) ?? null : null;
  }, [myRows, namedProfile, bakedProfiles]);
  const drawThumb = useCallback(
    (look: LookSpec) => {
      const engine = engineRef.current;
      if (!engine || !loaded) return null;
      try {
        engine.setCameraFit(cameraFit);
        engine.setUserProfile(look.id === 'user' ? bakedProfiles.get(look.name.toLowerCase()) ?? null : null);
        return engine.renderSmall({ ...committed, crs: withLook(committed.crs, look, isRaw) }, THUMB_EDGE);
      } catch {
        return null;
      }
    },
    [committed, isRaw, loaded, cameraFit, bakedProfiles],
  );
  const profileUi: ProfileUi | undefined = useMemo(
    () =>
      loaded
        ? {
            raw: isRaw,
            camera: cameraFit ? { name: cameraFit.name, photos: cameraFit.photos } : null,
            mine: IS_DESKTOP
              ? { looks: myLooks, all: userProfiles.rows.length, importFiles: userProfiles.importFiles, remove: userProfiles.remove, busy: userProfiles.busy }
              : undefined,
            drawThumb,
            onChoose: (look: LookSpec) => history.commit({ ...history.recipe, crs: withLook(history.recipe.crs, look, isRaw) }),
            onHover: setProfileHover,
          }
        : undefined,
    [loaded, isRaw, drawThumb, history, cameraFit, myLooks, userProfiles.rows.length, userProfiles.importFiles, userProfiles.remove, userProfiles.busy],
  );
  const selected = presets.presets.find((preset) => preset.id === presetUi.selectedId) ?? null;
  const shownPreset = hover ?? selected;

  // ---- what is drawn, and how big ----
  const cropping = tool === 'crop';
  const drawnGeometry: Geometry = useMemo(
    () =>
      cropping
        ? { crop: FULL_CROP, angle: view.angle, turns: view.turns, flipH: view.flipH, flipV: view.flipV }
        : view,
    [cropping, view],
  );
  const drawnSize = cropping ? frame : outputSize(view, original.width, original.height);
  const padding = 24;
  const room = { width: Math.max(1, stage.width - padding * 2), height: Math.max(1, stage.height - padding * 2 - (cropping ? 28 : 0)) };
  const fit = Math.min(room.width / drawnSize.width, room.height / drawnSize.height);
  const display = { width: Math.max(1, Math.floor(drawnSize.width * fit)), height: Math.max(1, Math.floor(drawnSize.height * fit)) };
  const splitShown = split !== null && !before && !cropping ? split : null;
  const masksTool = tool === 'masks';
  const removeTool = tool === 'remove';
  // Zoomed: drawn larger and moved, with everything on it handed the larger
  // size. Not while cropping, whose frame is the whole uncropped photo.
  const { zoom, shown, percent: zoomShown, spaceHeld, setZoom, toggleZoom, panHandlers } = useStageZoom({
    stageRef,
    photoKey: file.key,
    zoomable: !!loaded && !problem && !cropping,
    fitted: display,
    stage,
    drawn: drawnSize,
    dialogOpen,
  });
  // A drag moves the zoomed photo: with Space held under any tool, and without
  // it where a drag on the photo does nothing else.
  const zoomed = zoom.scale > 1;
  const dragPans = zoomed && (spaceHeld || (!masksTool && !removeTool && !picking && splitShown === null));
  const dustShown = removeTool && dust !== null && !before ? dust : undefined;
  const selectedMask = view.masks.find((mask) => mask.id === maskSel.mask) ?? null;
  const selectedPart = selectedMask?.parts.find((part) => part.id === maskSel.part) ?? null;
  const overlayId = creating ? (creating.mask ?? creating.newId) : maskSel.mask;
  const overlayIndex = masksTool && overlayOn && overlayId ? view.masks.findIndex((mask) => mask.id === overlayId) : -1;
  // What the lens profile does to this view, for the overlays to find points as the picture shows them.
  // A grid over the picture while a distortion slider moves, to see lines come straight.
  const lensDragging =
    !!draft &&
    ['LensProfileDistortionScale', 'LensManualDistortionAmount'].some((name) => draft.crs[name] !== history.recipe.crs[name]);
  const drawnLens = useMemo(
    () => (before ? null : lensWarp(lensProfile, view.crs, original.width, original.height)),
    [before, lensProfile, view.crs, original.width, original.height],
  );

  // ---- the subject, sky, people and objects, found on this computer (Phase 4b, masking Phase 4) ----
  const [mattes, setMattes] = useState<{ key: string; set: MatteSet }>({ key: '', set: {} });
  const [finding, setFinding] = useState<Partial<Record<ModelName, FindStatus>>>(() => Object.fromEntries(maskFinder().status));
  const [findTries, setFindTries] = useState(0);
  /** Asked of the finder in this editor, so one answer isn't waited on twice. */
  const askedRef = useRef(new Set<string>());
  const failedRef = useRef(new Set<string>());
  const photoMattes = useMemo(() => (mattes.key === file.key ? mattes.set : NO_MATTES), [mattes, file.key]);
  const neededMattes = useMemo(() => mattesFor(view.masks), [view.masks]);
  useEffect(() => maskFinder().subscribe((model, status) => setFinding((now) => ({ ...now, [model]: status }))), []);
  // Closing the editor lets the models' memory go (unless the Library is finding for the phone); what they found is kept.
  useEffect(() => maskFinder().retain(), []);
  useEffect(() => {
    if (!loaded) return;
    const finder = maskFinder();
    for (const request of neededMattes) {
      const name = request.key;
      const key = `${file.key}|${name}`;
      if (photoMattes[name] || askedRef.current.has(key) || failedRef.current.has(key)) continue;
      askedRef.current.add(key);
      finder.find(file.key, request, loaded.preview).then(
        (matte) => {
          // The phone has no model: it draws these masks from what this computer found.
          if (matte.grey && editStore.sharesMattes) {
            void shareMatte(file.key, name, matte.grey);
            // The phone keeps to areas of people from what was found here, so every area goes, not only this mask's.
            if (modelOfMatte(name) === 'people') {
              for (const other of ['person', ...PERSON_AREAS].filter((k) => k !== name)) {
                finder.find(file.key, other, loaded.preview).then((m) => m.grey && shareMatte(file.key, other, m.grey), () => {});
              }
            }
          }
          setMattes((now) => (now.key === file.key ? { key: now.key, set: { ...now.set, [name]: matte } } : { key: file.key, set: { [name]: matte } }));
        },
        (err: Error) => {
          askedRef.current.delete(key);
          if (err.message === 'The editor was closed.') return;
          failedRef.current.add(key);
          const what = name.startsWith('object-') ? 'the object' : name === 'subject' || name === 'sky' ? `the ${name}` : 'the people';
          toast.error(`Couldn’t find ${what}`, { description: err.message });
        },
      );
    }
  }, [file.key, loaded, neededMattes, photoMattes, findTries, editStore]);
  const retryFinding = useCallback(() => {
    failedRef.current.clear();
    setFinding((now) => Object.fromEntries(Object.entries(now).filter(([, s]) => s?.phase !== 'failed')));
    setFindTries((n) => n + 1);
  }, []);

  useEffect(() => {
    const engine = engineRef.current;
    const canvas = canvasRef.current;
    if (!engine || !canvas || !loaded || problem) return;
    const frameId = requestAnimationFrame(() => {
      const dpr = window.devicePixelRatio || 1;
      // Zoomed far in, the canvas stops growing at 4096 pixels and the page
      // enlarges it: every pixel is drawn again on each slider move, and the
      // preview it is drawn from is 2560 across anyway.
      const most = Math.min(4096, engine.maxTextureSize);
      const shrink = Math.min(1, most / (Math.max(shown.width, shown.height) * dpr));
      const width = Math.max(1, Math.round(shown.width * dpr * shrink));
      const height = Math.max(1, Math.round(shown.height * dpr * shrink));
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      engine.setMattes(photoMattes);
      engine.setLensProfile(lensProfile);
      engine.setCameraFit(cameraFit);
      engine.setUserProfile(userProfile);
      const region = zoomed ? inSight(canvas, stageRef.current) : undefined;
      engine.draw(view, { before, geometry: drawnGeometry, background: [0.1, 0.1, 0.1], split: splitShown ?? undefined, overlay: overlayIndex, dust: dustShown, region });
    });
    return () => cancelAnimationFrame(frameId);
  }, [view, before, drawnGeometry, shown.width, shown.height, loaded, problem, splitShown, overlayIndex, photoMattes, dustShown, lensProfile, cameraFit, userProfile, zoomed, zoom.x, zoom.y, stage.width, stage.height]);

  // The histogram reads pixels back, which stalls the GPU: a little behind.
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine || !loaded || problem) return;
    const timer = window.setTimeout(() => {
      engine.setMattes(photoMattes);
      engine.setLensProfile(lensProfile);
      engine.setCameraFit(cameraFit);
      engine.setUserProfile(userProfile);
      setHistogram(engine.histogram(view, before));
    }, draft || preview ? 140 : 40);
    return () => window.clearTimeout(timer);
  }, [view, before, loaded, problem, draft, preview, photoMattes, lensProfile, cameraFit, userProfile]);

  // ---- saving the recipe ----
  const savedRef = useRef<Recipe>(opened);
  const pendingRef = useRef<Recipe | null>(null);
  const timerRef = useRef<number | null>(null);
  const sendRef = useRef<() => Promise<boolean> | null>(() => null);
  /** Sends what is waiting: whether it was kept, or null when nothing was waiting. */
  const sendNow = (): Promise<boolean> | null => {
    const recipeToSend = pendingRef.current;
    pendingRef.current = null;
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = null;
    if (!recipeToSend || !keepsEdits) return null;
    const previous = savedRef.current;
    savedRef.current = recipeToSend;
    setSaveState('saving');
    const request: Promise<PhotoEdit | void> = isDefaultRecipe(recipeToSend)
      ? editStore.reset(file.key)
      : editStore.save(file.key, recipeToSend as unknown as Record<string, unknown>);
    return request.then(
      (result) => {
        queryClient.setQueryData<PhotoEdit>(photoEditKey(file.key), result ?? { key: file.key, recipe: null, updatedAt: null });
        setSaveState((state) => (state === 'saving' ? 'saved' : state));
        return true;
      },
      () => {
        savedRef.current = previous;
        setSaveState('failed');
        return false;
      },
    );
  };
  useLayoutEffect(() => {
    sendRef.current = sendNow;
  });
  useEffect(() => {
    if (!keepsEdits || sameRecipe(history.recipe, savedRef.current)) return;
    pendingRef.current = history.recipe;
    setSaveState('pending');
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => sendRef.current(), AUTOSAVE_MS);
  }, [history.recipe, keepsEdits]);
  // Leaving the photo sends what is waiting rather than dropping it.
  useEffect(() => () => void sendRef.current(), []);
  useEffect(() => {
    markEdited(file.key, !isDefaultRecipe(history.recipe));
  }, [file.key, history.recipe, markEdited]);

  // ---- changes ----
  const commitDraft = useCallback(() => {
    const pending = draftRef.current;
    if (!pending) return;
    history.commit(pending);
    setDraft(null);
  }, [history, setDraft]);

  /**
   * Ctrl S where edits are only ever kept (the Library): keep them now rather
   * than after the autosave's pause, and say so. Edits save themselves, so
   * this is mostly the reassurance a person looks for after Ctrl S.
   */
  const saveNow = useCallback(() => {
    if (!keepsEdits) return;
    commitDraft();
    const latest = recipeRef.current;
    if (!sameRecipe(latest, savedRef.current)) pendingRef.current = latest;
    const where = editStore.keptText(openedEdit);
    // Nothing waiting: a failed send puts its recipe back as unsaved, so this one is all kept.
    const request = sendRef.current() ?? Promise.resolve(true);
    void request.then((kept) => {
      if (kept) toast.success('Saved', { id: 'editor-saved', description: where });
      else toast.error('Couldn’t save your edit', { id: 'editor-saved', description: 'Press Ctrl S to try again.' });
    });
  }, [commitDraft, editStore, keepsEdits, openedEdit]);

  const onSliderDraft = useCallback(
    (key: SliderKey, value: number) => setDraft({ ...(draftRef.current ?? history.recipe), [key]: value }),
    [history, setDraft],
  );

  const resetKeys = useCallback(
    (keys: readonly SliderKey[], label: string) => {
      const next = { ...history.recipe };
      for (const key of keys) next[key] = 0;
      history.commit(next, label);
    },
    [history],
  );

  const auto = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const current = history.recipe;
    const plain = { ...freshRecipe(), crs: profileSettings(current.crs), crop: current.crop, angle: current.angle, turns: current.turns, flipH: current.flipH, flipV: current.flipV };
    const counted = engine.histogram(plain);
    if (!counted) return;
    history.commit({ ...current, ...autoLight(counted) }, 'Auto');
  }, [history]);

  /** Later-panel settings by Camera Raw name; undefined puts one back where it starts. */
  const onCrsDraft = useCallback(
    (patch: CrsPatch) => {
      const base = draftRef.current ?? history.recipe;
      const crs: CrsSettings = { ...base.crs };
      for (const [name, value] of Object.entries(patch)) {
        if (value === undefined) delete crs[name];
        else crs[name] = value;
      }
      setDraft({ ...base, crs: normaliseCrs(crs) });
    },
    [history, setDraft],
  );

  const resetGroup = useCallback(
    (group: GroupKey, label: string) => {
      const current = history.recipe;
      const crs = Object.fromEntries(Object.entries(current.crs).filter(([name]) => crsGroup(name) !== group));
      if (Object.keys(crs).length === Object.keys(current.crs).length) return;
      history.commit({ ...current, crs }, label);
    },
    [history],
  );

  /** Every panel back where it starts. The crop stays, and so does a camera profile nobody can see yet. */
  const resetAll = useCallback(() => {
    const current = history.recipe;
    const next: Recipe = { ...current, mono: false };
    for (const spec of SLIDERS) next[spec.key] = 0;
    next.crs = Object.fromEntries(Object.entries(current.crs).filter(([name]) => crsGroup(name) === 'profile'));
    history.commit(next, 'Reset');
  }, [history]);

  // ---- masks ----
  /** A part made or moved on the picture: into the mask being made, or the chosen one. */
  const placePart = useCallback(
    (part: MaskPart, phase: 'draft' | 'commit') => {
      const current = history.recipe;
      const target = creating ? (creating.mask ?? creating.newId) : maskSel.mask;
      if (!target) return;
      const exists = current.masks.some((mask) => mask.id === target);
      const masks: Mask[] = exists
        ? current.masks.map((mask) =>
            mask.id !== target
              ? mask
              : {
                  ...mask,
                  parts: mask.parts.some((p) => p.id === part.id)
                    ? mask.parts.map((p) => (p.id === part.id ? part : p))
                    : [...mask.parts, part].slice(0, MAX_PARTS),
                },
          )
        : [...current.masks, { id: target, name: creating?.name ?? 'Mask', parts: [part], invert: false, amount: 100, off: false, adjust: {} }];
      const next = { ...current, masks };
      if (phase === 'draft') {
        setDraft(next);
        return;
      }
      setDraft(null);
      if (recipeBytes(next) > MAX_RECIPE_BYTES) {
        toast('This photo’s masks are as detailed as an edit can be', { description: 'Erase or remove a brush, or use a gradient or range instead.' });
        return;
      }
      history.commit(next);
      setMaskSel({ mask: target, part: part.id });
      setCreating(null);
    },
    [creating, history, maskSel.mask, setDraft],
  );

  /** A click on the picture for a colour or brightness range. */
  const pickRange = useCallback(
    (u: number, v: number, add: boolean) => {
      const engine = engineRef.current;
      const linear = engine?.sourceColour(history.recipe, drawnGeometry, u, v);
      if (!linear) return;
      const srgb = linear.map((c) => Number((c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055).toFixed(3))) as [number, number, number];
      const mode: PartMode = creating?.mode ?? 'add';
      const kind = creating ? creating.kind : selectedPart?.kind;
      if (kind === 'colour') {
        placePart(
          !creating && selectedPart?.kind === 'colour'
            ? { ...selectedPart, samples: add ? [...selectedPart.samples, srgb].slice(-MAX_SAMPLES) : [srgb] }
            : { id: newId(), kind: 'colour', mode, samples: [srgb], refine: 50 },
          'commit',
        );
      } else if (kind === 'brightness') {
        const y = Math.round((0.2126 * srgb[0] + 0.7152 * srgb[1] + 0.0722 * srgb[2]) * 100);
        const lo = Math.max(0, y - 15);
        const hi = Math.min(100, y + 15);
        placePart(
          !creating && selectedPart?.kind === 'brightness' ? { ...selectedPart, lo, hi } : { id: newId(), kind: 'brightness', mode, lo, hi, smooth: 30 },
          'commit',
        );
      }
    },
    [creating, drawnGeometry, history.recipe, placePart, selectedPart],
  );

  /** The chosen mask, changed while one of its sliders moves. */
  const draftMask = useCallback(
    (mask: Mask) => {
      const base = draftRef.current ?? history.recipe;
      setDraft({ ...base, masks: base.masks.map((m) => (m.id === mask.id ? mask : m)) });
    },
    [history, setDraft],
  );
  const onMaskAdjust = useCallback(
    (key: LocalKey, value: number) => {
      const base = draftRef.current ?? history.recipe;
      const mask = base.masks.find((m) => m.id === maskSel.mask);
      if (!mask) return;
      const adjust = { ...mask.adjust, [key]: value };
      if (value === 0) delete adjust[key];
      draftMask({ ...mask, adjust });
    },
    [draftMask, history, maskSel.mask],
  );
  const commitMasks = useCallback(
    (masks: Mask[], label?: string) => {
      setDraft(null);
      history.commit({ ...history.recipe, masks }, label);
    },
    [history, setDraft],
  );
  const changeMask = useCallback(
    (id: string, change: (mask: Mask) => Mask, label?: string) => commitMasks(history.recipe.masks.map((m) => (m.id === id ? change(m) : m)), label),
    [commitMasks, history.recipe.masks],
  );
  const duplicateMask = useCallback(() => {
    const masks = history.recipe.masks;
    const at = masks.findIndex((m) => m.id === maskSel.mask);
    if (at < 0) return;
    if (masks.length >= MAX_MASKS) {
      toast('A photo can have 8 masks. Delete one to make another.');
      return;
    }
    const copy: Mask = { ...structuredClone(masks[at]), id: newId(), name: `${masks[at].name} copy`.slice(0, 60) };
    copy.parts = copy.parts.map((part) => ({ ...part, id: newId() }));
    commitMasks([...masks.slice(0, at + 1), copy, ...masks.slice(at + 1)]);
    setMaskSel({ mask: copy.id, part: null });
  }, [commitMasks, history.recipe.masks, maskSel.mask]);
  /** Delete: the chosen part, or the whole mask when it is the last part or none is chosen. */
  const removeChosen = useCallback(() => {
    const mask = history.recipe.masks.find((m) => m.id === maskSel.mask);
    if (!mask) return;
    if (maskSel.part && mask.parts.length > 1) {
      changeMask(mask.id, (m) => ({ ...m, parts: m.parts.filter((p) => p.id !== maskSel.part) }));
      setMaskSel({ mask: mask.id, part: null });
      return;
    }
    commitMasks(history.recipe.masks.filter((m) => m.id !== mask.id));
    setMaskSel({ mask: null, part: null });
  }, [changeMask, commitMasks, history.recipe.masks, maskSel]);

  // ---- Remove: spots healed or cloned away ----
  /** Where `spot` could take its pixels from, best first, looking at the photo with `under` already applied. */
  const spotSources = useCallback(
    (spot: Spot, under: readonly Spot[]): [number, number][] => {
      const aspect = original.width / Math.max(1, original.height);
      const region = engineRef.current?.retouchedPixels(under, searchBox(spot, aspect));
      const found = region ? sourcesIn(region, spot) : [];
      return found.length ? found : [fallbackSource(spot, aspect)];
    },
    [original],
  );
  const commitSpots = useCallback(
    (spots: Spot[], label?: string) => {
      setDraft(null);
      history.commit({ ...history.recipe, spots }, label);
    },
    [history, setDraft],
  );
  /** A click or a stroke on the picture: a new spot, with the best source found for it. */
  const makeSpotAt = useCallback(
    (points: number[]) => {
      commitDraft();
      const current = history.recipe;
      if (current.spots.length >= MAX_SPOTS) {
        toast(`A photo can have ${MAX_SPOTS} spots. Delete one to add another.`);
        return;
      }
      const made = makeSpot(points, removeBrush, original.width / Math.max(1, original.height));
      const choices = spotSources(made, current.spots);
      const spot: Spot = { ...made, dx: choices[0][0], dy: choices[0][1] };
      const next = { ...current, spots: [...current.spots, spot] };
      if (recipeBytes(next) > MAX_RECIPE_BYTES) {
        toast('This photo’s edit is as detailed as an edit can be', { description: 'Delete a spot, or a brush in a mask, to add another.' });
        return;
      }
      history.commit(next);
      setSpotSel(spot.id);
      sourcesRef.current = { id: spot.id, choices, at: 0 };
    },
    [commitDraft, history, original, removeBrush, spotSources],
  );
  /** A spot moved or its source dragged, or one of its sliders moving. */
  const changeSpot = useCallback(
    (spot: Spot, phase: 'draft' | 'commit') => {
      const base = draftRef.current ?? history.recipe;
      const next = { ...base, spots: base.spots.map((s) => (s.id === spot.id ? spot : s)) };
      if (phase === 'draft') {
        setDraft(next);
        return;
      }
      setDraft(null);
      history.commit(next);
      sourcesRef.current = null;
    },
    [history, setDraft],
  );
  const deleteSpot = useCallback(
    (id: string) => {
      commitSpots(history.recipe.spots.filter((s) => s.id !== id));
      setSpotSel((now) => (now === id ? null : now));
    },
    [commitSpots, history.recipe.spots],
  );
  const setSpotKind = useCallback(
    (kind: SpotKind) => {
      setRemoveBrush((b) => ({ ...b, kind }));
      const spot = history.recipe.spots.find((s) => s.id === spotSel);
      if (spot && spot.kind !== kind) commitSpots(history.recipe.spots.map((s) => (s.id === spot.id ? { ...s, kind } : s)));
    },
    [commitSpots, history.recipe.spots, spotSel],
  );
  /** "/": the chosen spot takes from the next best place. */
  const newSource = useCallback(() => {
    commitDraft();
    const spots = history.recipe.spots;
    const index = spots.findIndex((s) => s.id === spotSel);
    if (index < 0) return;
    const spot = spots[index];
    const kept = sourcesRef.current;
    let memo = kept && kept.id === spot.id ? kept : null;
    if (!memo) {
      const choices = spotSources(spot, spots.slice(0, index));
      memo = { id: spot.id, choices, at: choices.findIndex(([dx, dy]) => Math.abs(dx - spot.dx) < 1e-4 && Math.abs(dy - spot.dy) < 1e-4) };
    }
    const at = (memo.at + 1) % memo.choices.length;
    sourcesRef.current = { ...memo, at };
    const [dx, dy] = memo.choices[at];
    commitSpots(spots.map((s) => (s.id === spot.id ? { ...s, dx, dy } : s)), 'New source');
  }, [commitDraft, commitSpots, history.recipe.spots, spotSel, spotSources]);

  // ---- pickers: white balance (W) and the targeted colour drag (T) ----
  const mixerDragRef = useRef<{ y: number; label: string; names: { name: string; weight: number; start: number }[] } | null>(null);
  const pickAt = (event: ReactPointerEvent<HTMLDivElement>): [number, number, number] | null => {
    const engine = engineRef.current;
    if (!engine) return null;
    const box = event.currentTarget.getBoundingClientRect();
    const u = (event.clientX - box.left) / Math.max(1, box.width);
    const v = (event.clientY - box.top) / Math.max(1, box.height);
    return engine.sourceColour(history.recipe, drawnGeometry, u, v);
  };
  const onPickDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const colour = pickAt(event);
    if (!colour) return;
    const current = history.recipe;
    if (picking === 'whiteBalance') {
      const { temp, tint } = neutralBalance(colour);
      history.commit({ ...current, temp, tint }, 'White balance picker');
      setPicking(null);
      return;
    }
    const gains = whiteBalanceGains(current.temp, current.tint);
    const bands = mixerBands([colour[0] * gains[0], colour[1] * gains[1], colour[2] * gains[2]]);
    if (!bands.length) {
      toast('That spot is grey: no colour to change. Try one with some colour in it.');
      return;
    }
    const top = bands.reduce((a, b) => (b.weight > a.weight ? b : a));
    const property = current.mono ? 'grey' : mixerUi.mode === 'one' ? 'lum' : mixerUi.mode;
    const prefix = property === 'grey' ? 'GrayMixer' : MIXER_PREFIX[property];
    if (mixerUi.mode === 'one') setMixerUi({ mode: 'one', colour: top.colour });
    const what = { grey: 'B&W mix', hue: 'hue', sat: 'saturation', lum: 'luminance' }[property];
    mixerDragRef.current = {
      y: event.clientY,
      label: `Mixer ${what} · ${bands.map((band) => band.colour).join(' and ')}`,
      names: bands.map((band) => ({
        name: `${prefix}${band.colour}`,
        weight: band.weight / top.weight,
        start: crsNumber(current.crs, `${prefix}${band.colour}`),
      })),
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onPickMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = mixerDragRef.current;
    if (!drag || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
    // 200 px of travel is the whole of one side of a slider.
    const moved = (drag.y - event.clientY) / 2;
    const patch: CrsPatch = {};
    for (const { name, weight, start } of drag.names) {
      const spec = crsSpec(name);
      if (!spec) continue;
      patch[name] = Math.max(spec.min, Math.min(spec.max, Math.round(start + moved * weight)));
    }
    onCrsDraft(patch);
  };
  const onPickUp = () => {
    const drag = mixerDragRef.current;
    mixerDragRef.current = null;
    const pending = draftRef.current;
    if (!drag || !pending) return;
    history.commit(pending, drag.label);
    setDraft(null);
  };

  /** A crop carried in from elsewhere, made to fit this photo's shape. */
  const fitted = useCallback(
    (next: Recipe): Recipe => {
      const now = history.recipe;
      const same =
        next.aspect === now.aspect &&
        next.angle === now.angle &&
        next.turns === now.turns &&
        next.crop.x === now.crop.x &&
        next.crop.y === now.crop.y &&
        next.crop.w === now.crop.w &&
        next.crop.h === now.crop.h;
      if (same) return next;
      const size = turnedSize(original.width, original.height, next.turns);
      const crop =
        next.aspect === 'free' || next.aspect === 'original'
          ? fitCrop(next.crop, next.angle, size.width, size.height)
          : cropForAspect(next.aspect, next.angle, original.width, original.height, next.turns);
      return { ...next, crop };
    },
    [history.recipe, original],
  );

  // Crop and straighten.
  const angleStart = useRef<CropRect | null>(null);
  const onAngleDraft = useCallback(
    (angle: number) => {
      const base = draftRef.current ?? history.recipe;
      angleStart.current ??= base.crop;
      const size = turnedSize(original.width, original.height, base.turns);
      setDraft({ ...base, angle, crop: fitCrop(angleStart.current, angle, size.width, size.height) });
    },
    [history, original, setDraft],
  );
  const onAngleCommit = useCallback(() => {
    angleStart.current = null;
    commitDraft();
  }, [commitDraft]);

  const onAspect = useCallback(
    (aspect: CropAspect) => {
      const current = history.recipe;
      const crop = aspect === 'free' ? current.crop : cropForAspect(aspect, current.angle, original.width, original.height, current.turns);
      history.commit({ ...current, aspect, crop }, `Shape ${ASPECTS.find((a) => a.value === aspect)?.label ?? aspect}`);
    },
    [history, original],
  );
  /** A quarter turn: 1 to the right, as the Turn button does, -1 to the left. */
  const turnBy = useCallback((by: 1 | -1) => {
    const current = history.recipe;
    const turns = ((current.turns + by + 4) % 4) as QuarterTurns;
    const size = turnedSize(original.width, original.height, turns);
    // A turn to the left is three to the right.
    let crop = current.crop;
    for (let i = 0; i < (by === 1 ? 1 : 3); i += 1) crop = turnCrop(crop);
    history.commit({ ...current, turns, crop: fitCrop(crop, current.angle, size.width, size.height) }, by === 1 ? 'Turn' : 'Turn left');
  }, [history, original]);
  const onTurn = useCallback(() => turnBy(1), [turnBy]);
  const onFlip = useCallback(() => {
    const current = history.recipe;
    // Mirrored, a picture levelled one way needs levelling the other.
    history.commit({ ...current, flipH: !current.flipH, angle: -current.angle, crop: flipCrop(current.crop, true) }, 'Flip');
  }, [history]);
  const onSwap = useCallback(() => {
    const current = history.recipe;
    if (current.aspect === 'free' || current.aspect === '1:1') return;
    const size = turnedSize(original.width, original.height, current.turns);
    const cropTall = current.crop.h * size.height > current.crop.w * size.width;
    const frameTall = size.height > size.width;
    const crop = cropForAspect(current.aspect, current.angle, original.width, original.height, current.turns, cropTall === frameTall);
    history.commit({ ...current, crop }, 'Swap sides');
  }, [history, original]);
  const onResetCrop = useCallback(() => {
    const current = history.recipe;
    history.commit({ ...current, crop: { ...FULL_CROP }, aspect: 'original', angle: 0, turns: 0, flipH: false, flipV: false }, 'Reset crop');
  }, [history]);

  // Presets: click to apply, Amount to redo it stronger or softer.
  /**
   * Whether a preset, applied now at this amount, would leave the photo as it
   * is: it is already on. Worked out from the recipe rather than remembered,
   * so it still holds after the editor is reopened.
   */
  const isOn = useCallback(
    (preset: Preset) => sameRecipe(fitted(applyPreset(presetBase, preset.settings, { ...choices, amount: presetUi.amount / 100 })), history.recipe),
    [choices, fitted, history.recipe, presetBase, presetUi.amount],
  );
  const onPresetId = appliedNow?.preset.id ?? (selected && isOn(selected) ? selected.id : null);
  const applyOne = useCallback(
    (preset: Preset, amountPercent = presetUi.amount) => {
      commitDraft();
      const base = presetBase;
      const result = fitted(applyPreset(base, preset.settings, { ...choices, amount: amountPercent / 100 }));
      if (sameRecipe(result, history.recipe)) {
        setApplied({ preset, base, result });
        setPresetUi((ui) => ({ ...ui, selectedId: preset.id }));
        toast(`“${preset.name}” is already on this photo`, { id: 'preset-applied', duration: 5000 });
        return;
      }
      history.commit(result, amountPercent === 100 ? `Preset ${preset.name}` : `Preset ${preset.name} ${amountPercent}%`);
      setApplied({ preset, base, result });
      setPresetUi((ui) => ({ ...ui, selectedId: preset.id }));
      // One toast at a time, so clicking down the list replaces it rather than stacking.
      toast.success(`Applied “${preset.name}”`, {
        id: 'preset-applied',
        duration: 5000,
        action: { label: 'Undo', onClick: () => history.undo() },
      });
    },
    [choices, commitDraft, fitted, history, presetBase, presetUi.amount, setPresetUi],
  );
  const amountRef = useRef(presetUi.amount);
  const onAmountDraft = useCallback(
    (amount: number) => {
      amountRef.current = amount;
      setPresetUi((ui) => ({ ...ui, amount }));
      if (appliedNow) setDraft(fitted(applyPreset(appliedNow.base, appliedNow.preset.settings, { ...choices, amount: amount / 100 })));
    },
    [appliedNow, choices, fitted, setDraft, setPresetUi],
  );
  const onAmountCommit = useCallback(() => {
    const pending = draftRef.current;
    if (!appliedNow || !pending) return;
    history.commit(pending, `${appliedNow.preset.name} ${amountRef.current}%`);
    setApplied({ ...appliedNow, result: pending });
    setDraft(null);
  }, [appliedNow, history, setDraft]);
  const onKeepChange = useCallback(
    (next: ApplyChoices) => {
      setPresetUi((ui) => ({ ...ui, keep: { keepCrop: next.keepCrop, keepWhiteBalance: next.keepWhiteBalance, keepExposure: next.keepExposure } }));
      if (!appliedNow) return;
      const result = fitted(applyPreset(appliedNow.base, appliedNow.preset.settings, { ...next, size: original }));
      history.commit(result, `Preset ${appliedNow.preset.name}`);
      setApplied({ ...appliedNow, result });
    },
    [appliedNow, fitted, history, original, setPresetUi],
  );

  const ownGroups = useMemo(
    () => [...new Set(presets.presets.filter((preset) => !preset.builtIn).map((preset) => preset.group))].sort(),
    [presets.presets],
  );

  const createPreset = useCallback(
    async (name: string, group: string, parts: GroupKey[], withLens = false) => {
      try {
        const settings = settingsFrom(history.recipe, parts);
        // Lens corrections go in only when asked: kept as "turn on", never as one lens.
        if (!withLens) for (const key of Object.keys(settings.crs)) if (key.startsWith('LensProfile')) delete settings.crs[key];
        const made = await presets.create({ name, group, settings: settings as unknown as Record<string, unknown> });
        setPresetUi((ui) => ({ ...ui, selectedId: made.id }));
        setNewPresetOpen(false);
        toast.success(`Saved “${made.name}” to ${made.group}`);
      } catch (err) {
        toast.error('Couldn’t save the preset', { description: err instanceof Error ? err.message : undefined });
      }
    },
    [history.recipe, presets, setPresetUi],
  );

  const importPresets = useCallback(
    async (found: ImportedPreset[], group: string) => {
      const importedAt = new Date().toISOString();
      let made = 0;
      try {
        for (const part of chunks(found, 500)) {
          const saved = await presets.importMany(
            part.map((preset) => ({
              name: preset.name,
              group,
              settings: preset.settings as unknown as Record<string, unknown>,
              source: { file: preset.file, kind: preset.kind, notes: preset.notes, importedAt },
            })),
          );
          made += saved.length;
        }
        setImportOpen(false);
        setTool('presets');
        toast.success(`Imported ${made} preset${made === 1 ? '' : 's'} into ${group}`);
      } catch (err) {
        toast.error(made ? `Imported ${made}, then stopped` : 'Couldn’t import the presets', {
          description: err instanceof Error ? err.message : undefined,
        });
      }
    },
    [presets, setTool],
  );

  const deletePresets = useCallback(
    async (gone: Preset[], what: string) => {
      try {
        await presets.remove(gone.map((preset) => preset.id));
        if (gone.some((preset) => preset.id === presetUi.selectedId)) setPresetUi((ui) => ({ ...ui, selectedId: null }));
        toast.success(gone.length === 1 ? `Deleted “${what}”` : `Deleted ${what} (${gone.length})`);
      } catch (err) {
        toast.error('Couldn’t delete', { description: err instanceof Error ? err.message : undefined });
      }
    },
    [presets, presetUi.selectedId, setPresetUi],
  );

  const renamePreset = useCallback(
    async (preset: Preset, name: string) => {
      try {
        await presets.rename(preset.id, name);
      } catch (err) {
        toast.error('Couldn’t rename the preset', { description: err instanceof Error ? err.message : undefined });
      }
    },
    [presets],
  );

  // Copy and paste.
  const copyEdits = useCallback(() => {
    commitDraft();
    const groups = clip?.groups ?? new Set(changedGroups(history.recipe).filter((key) => key !== 'crop' && key !== 'spots'));
    setClip({ from: file.originalName, key: file.key, recipe: history.recipe, groups });
    toast.success(`Copied the edits of ${file.originalName}`, { description: `${keyHint('ed.paste')} pastes them onto another photo.` });
  }, [clip?.groups, commitDraft, file.key, file.originalName, history.recipe, setClip]);

  const pasteHere = useCallback(() => {
    if (!clip) {
      toast('Nothing copied yet', { description: `${keyHint('ed.copy')} copies this photo’s edits.` });
      return;
    }
    commitDraft();
    history.commit(fitted(pasteGroups(history.recipe, clip.recipe, clip.groups)), `Paste from ${clip.from}`);
  }, [clip, commitDraft, fitted, history]);

  /** Ctrl Alt V: the photo before's edit, as it is now, without copying it first. Crop and spots stay. */
  const pastePrevious = useCallback(async () => {
    const prev = index > 0 ? files[index - 1] : null;
    if (!prev) {
      toast('This is the first photo, so there is no photo before it.');
      return;
    }
    commitDraft();
    // Edited here, its steps are in the session; otherwise as saved.
    const steps = store.get(prev.key);
    let source = steps ? steps.steps[steps.at]?.recipe ?? null : null;
    if (!source) {
      try {
        const [edit] = await editStore.lookup([prev.key]);
        source = edit?.recipe ? normaliseRecipe(edit.recipe) : null;
      } catch {
        source = null;
      }
    }
    if (!source || !changedGroups(source).length) {
      toast(`${prev.originalName} has no edit to paste.`);
      return;
    }
    const groups = new Set(changedGroups(source).filter((key) => key !== 'crop' && key !== 'spots'));
    history.commit(fitted(pasteGroups(history.recipe, source, groups)), `Paste from ${prev.originalName}`);
  }, [commitDraft, editStore, files, fitted, history, index, store]);

  const startPasting = useCallback(
    (next: Pasting, only?: readonly GroupKey[], picked?: Iterable<string>) => {
      commitDraft();
      if (!keepsEdits) {
        toast.error('This server can’t keep edits yet, so pasting onto other photos isn’t possible.');
        return;
      }
      const available = next.kind === 'edits' ? changedGroups(next.source) : next.preset.settings.groups;
      // Crop and spots start off: they rarely fit another photo.
      const wanted = only ? new Set(only) : next.kind === 'edits' && clip ? clip.groups : new Set(available.filter((key) => key !== 'crop' && key !== 'spots'));
      setChosen(new Set(available.filter((key) => wanted.has(key))));
      setPicks(new Set(picked ?? []));
      setAnchor(null);
      setPasting(next);
      setTool('edit');
    },
    [clip, commitDraft, keepsEdits, setTool],
  );

  const pasteAvailable = useMemo(
    () => (pasting ? (pasting.kind === 'edits' ? changedGroups(pasting.source) : pasting.preset.settings.groups) : []),
    [pasting],
  );

  const onPick = useCallback(
    (i: number, run: boolean) => {
      setPicks((prev) => {
        const next = new Set(prev);
        if (run && anchor !== null) {
          const [from, to] = anchor < i ? [anchor, i] : [i, anchor];
          for (let k = from; k <= to; k++) next.add(files[k].key);
        } else if (next.has(files[i].key)) next.delete(files[i].key);
        else next.add(files[i].key);
        return next;
      });
      setAnchor(i);
    },
    [anchor, files],
  );

  /** `compute` made to each of `keys` (one lookup's worth) and saved; each one undoable on its own. */
  const editOthers = useCallback(
    async (keys: readonly string[], compute: (was: Recipe, key: string) => Recipe, label: string): Promise<{ done: number; refused: string[] }> => {
      const known = new Map((await editStore.lookup([...keys])).map((edit) => [edit.key, normaliseRecipe(edit.recipe)]));
      const items = keys.map((key) => {
        const was = known.get(key) ?? freshRecipe();
        const now = compute(was, key);
        return { key, was, now };
      });
      const sending = items.map(({ key, now }) => ({ key, recipe: isDefaultRecipe(now) ? null : (now as unknown as Record<string, unknown>) }));
      const result: Awaited<ReturnType<EditStore['saveMany']>> = { saved: [], refused: [] };
      for (const batch of bySize(sending, PASTE_BYTES)) {
        const sent = await editStore.saveMany(batch);
        result.saved.push(...sent.saved);
        result.refused.push(...sent.refused);
      }
      const saved = new Set(result.saved.map((edit) => edit.key));
      let done = 0;
      for (const item of items) {
        if (!saved.has(item.key)) continue;
        recordElsewhere(store, item.key, item.was, item.now, label);
        queryClient.setQueryData<PhotoEdit>(photoEditKey(item.key), result.saved.find((edit) => edit.key === item.key));
        markEdited(item.key, !isDefaultRecipe(item.now));
        done++;
      }
      return { done, refused: result.refused.map((r) => r.message) };
    },
    [editStore, markEdited, queryClient, store],
  );

  const runPaste = useCallback(async () => {
    if (!pasting || picks.size === 0) return;
    const label = pasting.kind === 'edits' ? `Paste from ${pasting.from}` : `Preset ${pasting.preset.name}`;
    // Each photo's own size, for radial masks from Lightroom presets; taken as 3:2 when the listing has none.
    const sizeOf = (key: string) => {
      if (key === file.key) return original;
      const other = files.find((f) => f.key === key);
      return other?.width && other.height ? { width: other.width, height: other.height } : null;
    };
    const compute = (was: Recipe, key: string): Recipe =>
      pasting.kind === 'edits'
        ? pasteGroups(was, pasting.source, chosen)
        : applyPreset(was, { ...pasting.preset.settings, groups: pasting.preset.settings.groups.filter((group) => chosen.has(group)) }, { ...choices, size: sizeOf(key) });
    if (pasting.kind === 'edits' && clip) setClip({ ...clip, groups: new Set(chosen) });
    setPastingBusy(true);
    let done = 0;
    const refused: string[] = [];
    try {
      if (picks.has(file.key)) {
        history.commit(fitted(compute(history.recipe, file.key)), label);
        done++;
      }
      const others = [...picks].filter((key) => key !== file.key);
      for (const part of chunks(others, PASTE_CHUNK)) {
        const result = await editOthers(part, compute, label);
        done += result.done;
        refused.push(...result.refused);
      }
      setPasting(null);
      if (refused.length) {
        toast.warning(`Pasted onto ${done} photo${done === 1 ? '' : 's'}; ${refused.length} left as ${refused.length === 1 ? 'it was' : 'they were'}`, { description: refused[0] });
      } else {
        const lensPasted = Number(compute(freshRecipe(), file.key).crs.LensProfileEnable ?? 0) > 0;
        toast.success(`Pasted onto ${done} photo${done === 1 ? '' : 's'}`, {
          description: lensPasted
            ? 'Lens corrections use each photo’s own lens, or the one chosen for its camera. Open one and press Ctrl Z to take it back.'
            : 'Open one and press Ctrl Z to take it back.',
        });
      }
    } catch (err) {
      toast.error(done ? `Pasted onto ${done}, then stopped` : 'Couldn’t paste', { description: err instanceof Error ? err.message : undefined });
    } finally {
      setPastingBusy(false);
    }
  }, [chosen, choices, clip, editOthers, file.key, files, fitted, history, original, pasting, picks, setClip]);

  // ---- auto sync (L2b) ----
  // While on, each change to this photo goes to the photos chosen in the
  // Library, a moment after it is made. See lib/photo-edit/auto-sync.ts.
  const syncTo = useMemo(() => (selection ?? []).filter((key) => key !== file.key), [selection, file.key]);
  // This session is this photo's alone (see PhotoEditor), so it starts from the edit as opened.
  const syncBase = useRef<{ key: string; recipe: Recipe } | null>(null);
  const syncPending = useRef<SyncChange | null>(null);
  const syncTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flushSync = useCallback(async () => {
    syncTimer.current = null;
    const change = syncPending.current;
    syncPending.current = null;
    if (!change || !syncTo.length) return;
    let done = 0;
    const refused: string[] = [];
    try {
      for (const part of chunks(syncTo, PASTE_CHUNK)) {
        const result = await editOthers(part, (was) => applyChange(was, change), 'Auto sync');
        done += result.done;
        refused.push(...result.refused);
      }
      if (refused.length) toast.warning(`Synced to ${done}; ${refused.length} left as ${refused.length === 1 ? 'it was' : 'they were'}`, { description: refused[0] });
    } catch (err) {
      toast.error('Auto sync stopped', { description: err instanceof Error ? err.message : undefined });
      setAutoSync(false);
    }
  }, [editOthers, setAutoSync, syncTo]);
  useEffect(() => {
    const base = syncBase.current;
    syncBase.current = { key: file.key, recipe: history.recipe };
    // Opening a photo, or moving to another, is not a change to sync.
    if (!autoSync || !base || base.key !== file.key || !syncTo.length) return;
    const change = recipeChange(base.recipe, history.recipe);
    if (!change) return;
    syncPending.current = mergeChanges(syncPending.current, change);
    if (syncTimer.current) clearTimeout(syncTimer.current);
    syncTimer.current = setTimeout(() => void flushSync(), AUTO_SYNC_MS);
  }, [autoSync, file.key, flushSync, history.recipe, syncTo.length]);
  // Whatever is waiting goes before the photo changes or the editor closes.
  useEffect(
    () => () => {
      if (syncTimer.current) {
        clearTimeout(syncTimer.current);
        void flushSync();
      }
    },
    [file.key, flushSync],
  );

  // ---- leaving, moving, saving a copy ----
  const finish = useCallback(() => {
    commitDraft();
    onClose();
  }, [commitDraft, onClose]);
  const step = useCallback(
    (by: number) => {
      if (files.length < 2) return;
      commitDraft();
      onIndexChange((index + by + files.length) % files.length);
    },
    [commitDraft, files.length, index, onIndexChange],
  );

  const saveCopy = useCallback(
    async (saveChoices: SaveChoices) => {
      const engine = engineRef.current;
      if (!engine || !loaded) return;
      setExporting(true);
      // Let "Saving…" paint before the GPU and encoder take the thread.
      await new Promise((resolve) => setTimeout(resolve, 30));
      let canvas: HTMLCanvasElement | null = null;
      try {
        // A found part still being found is waited for, so the copy has it.
        const needed = mattesFor(recipeRef.current.masks);
        const found: MatteSet = {};
        for (const request of needed) found[request.key] = await maskFinder().find(file.key, request, loaded.preview);
        engine.setMattes(found);
        const source = await fullPixels(loaded, engine);
        let image: ImageData;
        try {
          image = engine.renderFull(source.pixels, recipeRef.current, saveChoices.longEdge ?? undefined);
        } finally {
          source.done();
        }
        canvas = document.createElement('canvas');
        canvas.width = image.width;
        canvas.height = image.height;
        const context = canvas.getContext('2d');
        if (!context) throw new Error('This computer could not make the JPEG.');
        context.putImageData(image, 0, 0);
        const drawn = canvas;
        let blob = await new Promise<Blob>((resolve, reject) =>
          drawn.toBlob((made) => (made ? resolve(made) : reject(new Error('This computer could not make the JPEG.'))), 'image/jpeg', saveChoices.quality / 100),
        );
        if (saveChoices.keepDetails) {
          const details = cameraDetails(new Uint8Array(await (loaded.original ?? (await editStore.loadOriginal(file))).arrayBuffer()), image.width, image.height);
          if (details) {
            const joined = withCameraDetails(new Uint8Array(await blob.arrayBuffer()), details);
            blob = new Blob([joined.slice()], { type: 'image/jpeg' });
          }
        }
        // Filed under a section: made now if it's new, so a name it can't
        // take stops the save before anything uploads.
        const placed = canFile && albumId && saveChoices.where !== 'computer'
          ? await placeSaved(albumId, saveChoices.section, albumSections, file.sectionId, saveChoices.where === 'replace')
          : undefined;
        if (canFile && albumId && saveChoices.where !== 'computer') {
          const keep: SectionChoice = placed?.id ? { kind: 'existing', id: placed.id } : saveChoices.section.kind === 'none' ? { kind: 'none' } : { kind: 'keep' };
          try {
            localStorage.setItem(SAVE_SECTION_KEY(albumId), JSON.stringify(keep));
          } catch {
            // Not remembered: the dialog starts at the default next time.
          }
          if (saveChoices.section.kind === 'new') void queryClient.invalidateQueries({ queryKey: queryKeys.albums.sections(albumId) });
        }
        const inSection = placed?.name ? ` · in ${placed.name}` : '';
        if (saveChoices.where === 'replace' && albumId) {
          // The edits are about to be in the pixels, so the recipe must not
          // follow: one still waiting to autosave would apply them twice the
          // next time the photo opens. The server deletes the stored one.
          const held = pendingRef.current;
          pendingRef.current = null;
          if (timerRef.current !== null) window.clearTimeout(timerRef.current);
          timerRef.current = null;
          const name = `${file.originalName.replace(/\.[^.]+$/, '')}.jpg`;
          setUploaded(0);
          try {
            await storageApi.uploadFile(new File([blob], name, { type: 'image/jpeg', lastModified: Date.now() }), {
              contentType: 'image/jpeg',
              scope: 'albums',
              albumId,
              replacing: file.key,
              onProgress: setUploaded,
            });
          } catch (error) {
            // Nothing was replaced: the edits it held back are kept after all.
            if (held) {
              pendingRef.current = held;
              sendRef.current();
            }
            throw error;
          }
          savedRef.current = freshRecipe();
          store.delete(file.key);
          markEdited(file.key, false);
          queryClient.setQueryData<PhotoEdit>(photoEditKey(file.key), { key: file.key, recipe: null, updatedAt: null });
          let filed = true;
          if (placed && placed.id !== file.sectionId) {
            filed = await albumSectionsApi.assign(albumId, [file.key], placed.id).then(() => true, () => false);
            void queryClient.invalidateQueries({ queryKey: queryKeys.albums.sections(albumId) });
          }
          void queryClient.invalidateQueries({ queryKey: ['storage', 'files'] });
          if (filed) toast.success(`Saved over ${name}`, { description: `${formatBytes(blob.size)} · the original is deleted${inSection}` });
          else toast.warning(`Saved over ${name}`, { description: `It couldn’t be moved into ${placed?.name ?? 'the section'}. Move it from the album.` });
          setSaveOpen(false);
          // Back to the album, where the new version now stands.
          onClose();
          return;
        }
        const name = `${saveChoices.name}.jpg`;
        if (saveChoices.where === 'album' && albumId) {
          enqueue([new File([blob], name, { type: 'image/jpeg', lastModified: Date.now() })], {
            scope: 'albums',
            albumId,
            albumName: albumName ?? undefined,
            sectionId: placed?.id ?? undefined,
          });
          toast.success(`Adding ${name} to ${albumName ?? 'the album'}`, { description: `${formatBytes(blob.size)} · the original stays as it is${inSection}` });
        } else {
          handOver(blob, name);
          toast.success(`Saved ${name}`, { description: formatBytes(blob.size) });
        }
        setSaveOpen(false);
      } catch (err) {
        toast.error('Couldn’t save the edited photo', { description: err instanceof Error ? err.message : undefined });
      } finally {
        if (canvas) {
          canvas.width = 0;
          canvas.height = 0;
        }
        setExporting(false);
        setUploaded(null);
      }
    },
    [albumId, albumName, albumSections, canFile, editStore, enqueue, file, loaded, markEdited, onClose, queryClient, store],
  );

  const chooseTool = useCallback(
    (next: Tool) => {
      commitDraft();
      setHover(null);
      setPicking(null);
      setCreating(null);
      setTool(next);
    },
    [commitDraft, setTool],
  );

  /** The subject, sky, background or people: nothing to drag, so it goes straight in and is found. */
  const addDetected = useCallback(
    (kind: Exclude<DetectedKind, 'object'>, mode: PartMode, target: string | null) => {
      const current = draftRef.current ?? history.recipe;
      if (!target && current.masks.length >= MAX_MASKS) {
        toast('A photo can have 8 masks. Delete one to add another.');
        return;
      }
      if (tool !== 'masks') chooseTool('masks');
      else commitDraft();
      setCreating(null);
      const part = { id: newId(), kind, mode } as MaskPart;
      const id = target ?? newId();
      const masks: Mask[] = target
        ? current.masks.map((mask) => (mask.id === target ? { ...mask, parts: [...mask.parts, part].slice(0, MAX_PARTS) } : mask))
        : [...current.masks, { id, name: maskName(current.masks, kind), parts: [part], invert: false, amount: 100, off: false, adjust: {} }];
      history.commit({ ...current, masks });
      setMaskSel({ mask: id, part: part.id });
    },
    [chooseTool, commitDraft, draftRef, history, tool],
  );

  /** Starts making a part: a new mask, or one more part of `target`. */
  const startCreating = useCallback(
    (kind: PartKind, mode: PartMode = 'add', target: string | null = null) => {
      // An object is found inside a box, which is dragged first like a gradient.
      if (isDetectedKind(kind) && kind !== 'object') {
        addDetected(kind, mode, target);
        return;
      }
      const masks = history.recipe.masks;
      if (!target && masks.length >= MAX_MASKS) {
        toast('A photo can have 8 masks. Delete one to add another.');
        return;
      }
      if (tool !== 'masks') chooseTool('masks');
      else commitDraft();
      setCreating({ kind, mode, mask: target, newId: newId(), name: maskName(masks, kind) });
      if (!target) setMaskSel({ mask: null, part: null });
    },
    [addDetected, chooseTool, commitDraft, history.recipe.masks, tool],
  );

  // ---- keys ----
  // Every key is in lib/keymap, which the ? sheet reads too.
  const zoomBy = useCallback((factor: number) => {
    if (!loaded || problem || cropping) return;
    setZoom(zoomAround(zoom, factor, { x: 0, y: 0 }, Infinity));
  }, [cropping, loaded, problem, setZoom, zoom]);

  /** . and , : the panel's next or previous slider takes focus, for the arrow keys to move. */
  const cycleSlider = useCallback((by: 1 | -1) => {
    const root = stageRef.current?.closest('[role=dialog]');
    const sliders = [...(root?.querySelectorAll<HTMLInputElement>('aside input[type=range]') ?? [])].filter((el) => el.offsetParent !== null && !el.disabled);
    if (!sliders.length) return;
    const at = sliders.indexOf(document.activeElement as HTMLInputElement);
    const next = at < 0 ? (by > 0 ? 0 : sliders.length - 1) : (at + by + sliders.length) % sliders.length;
    sliders[next].focus();
    sliders[next].scrollIntoView({ block: 'nearest' });
  }, []);

  const toggleRatio = useCallback(() => {
    const current = history.recipe;
    if (current.aspect !== 'free') {
      lastAspect.current = current.aspect;
      onAspect('free');
      toast('Ratio unlocked', { duration: 1200 });
    } else {
      onAspect(lastAspect.current);
      toast(`Ratio locked: ${ASPECTS.find((a) => a.value === lastAspect.current)?.label ?? lastAspect.current}`, { duration: 1200 });
    }
  }, [history, onAspect]);

  useEffect(() => {
    const handle = (event: KeyboardEvent) => {
      if (dialogOpen || event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      const typing = !!target?.matches('input:not([type=range]):not([type=checkbox]),select,textarea,[contenteditable="true"]');
      const is = (id: ShortcutId) => isKey(event, id);
      const run = (fn: () => void) => {
        event.preventDefault();
        fn();
      };

      // ---- with Ctrl (⌘ on a Mac)
      if (!typing) {
        if (is('ed.undo')) return run(() => {
          commitDraft();
          history.undo();
        });
        if (is('ed.redo')) return run(() => {
          commitDraft();
          history.redo();
        });
        if (is('ed.copy') && !window.getSelection()?.toString()) return run(copyEdits);
        if (is('ed.paste')) return run(pasteHere);
        if (is('ed.pasteMany')) {
          return run(() => startPasting(clip ? { kind: 'edits', from: clip.from, fromKey: clip.key, source: clip.recipe } : { kind: 'edits', from: file.originalName, fromKey: file.key, source: history.recipe }));
        }
        if (is('ed.pastePrevious')) return run(() => void pastePrevious());
        if (is('ed.auto')) return run(() => {
          commitDraft();
          auto();
        });
        if (is('ed.resetAll')) return run(() => {
          commitDraft();
          resetAll();
        });
        if (is('ed.resetCrop')) return run(onResetCrop);
        if (is('ed.turn') && !pasting) return run(() => turnBy(whichKey(event, 'ed.turn') === 1 ? 1 : -1));
        if (is('ed.zoomInOut')) return run(() => zoomBy(whichKey(event, 'ed.zoomInOut') === 0 ? 1.25 : 0.8));
        if (is('ed.fit')) return run(() => setZoom(FIT));
        if (is('ed.newVersion')) {
          return run(() => {
            if (!keepsEdits || !loaded) return;
            if (tool !== 'edit') chooseTool('edit');
            setVersionAsk((n) => n + 1);
          });
        }
      }
      if (is('ed.sync') && selection) {
        // Sync settings: this photo's edits onto the photos chosen in the Library.
        return run(() => {
          const others = selection.filter((key) => key !== file.key);
          if (!others.length) toast('Choose photos in the Library first, then sync this photo’s edits onto them.');
          else startPasting({ kind: 'edits', from: file.originalName, fromKey: file.key, source: history.recipe }, undefined, others);
        });
      }
      if (is('ed.save') || is('ed.sync')) {
        return run(() => {
          if (editStore.id !== 'album') saveNow();
          else if (loaded) setSaveOpen(true);
        });
      }
      if (is('ed.newPreset')) return run(() => presets.status !== 'off' && setNewPresetOpen(true));
      if (is('ed.importPresets')) return run(() => presets.status !== 'off' && setImportOpen(true));

      // ---- plain keys (Shift allowed)
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (typing) return;
      if (is('ed.leave')) {
        return run(() => {
          if (picking) setPicking(null);
          else if (pasting) setPasting(null);
          else if (creating) setCreating(null);
          else if (removeTool && spotSel) setSpotSel(null);
          else if (cropping || presetsTool || masksTool || removeTool) chooseTool('edit');
          else finish();
        });
      }
      if (is('ed.beforeOnly')) return run(() => setBefore((value) => !value));
      // The Library's cull keys, as in its grid; X stays portrait or landscape while cropping.
      // Before the slider check: a slider keeps focus after a drag, and it takes no letters or digits.
      if (cull && !pasting && !creating) {
        const digit = pressedDigit(event);
        const culled =
          is('ed.pick') ? () => cull.flag(file.key, 1)
          : is('ed.reject') && !cropping ? () => cull.flag(file.key, -1)
          : is('ed.unflag') ? () => cull.flag(file.key, 0)
          : is('ed.stars') && digit !== null ? () => cull.rate(file.key, digit)
          : is('ed.label') && digit !== null && cull.label ? () => {
            const label = LABELS[digit - 6];
            cull.label?.(file.key, cull.labels?.get(file.key) === label ? null : label);
          }
          : is('ed.grid') ? finish
          : null;
        if (culled) return run(culled);
      }
      if (is('ed.sliders')) return run(() => cycleSlider(pressedKey(event) === '.' ? 1 : -1));
      if (target?.matches('input[type=range]')) return;
      let handled = true;
      if (is('ed.split')) setSplit((value) => (value === null ? 0.5 : null));
      else if (is('ed.step') && !pasting) step(event.key === 'ArrowRight' ? 1 : -1);
      else if (is('ed.crop') && !pasting) chooseTool(cropping ? 'edit' : 'crop');
      else if (is('ed.presets') && !pasting) chooseTool(presetsTool ? 'edit' : 'presets');
      else if (is('ed.remove') && !pasting) chooseTool(removeTool ? 'edit' : 'remove');
      else if (is('ed.newSource') && removeTool) newSource();
      else if (is('ed.deletePart') && removeTool && spotSel) deleteSpot(spotSel);
      else if (is('ed.feather') && (removeTool || masksTool)) {
        const by = pressedKey(event) === ']' ? 10 : -10;
        const feather = (f: number) => Math.max(0, Math.min(100, f + by));
        if (removeTool) setRemoveBrush((b) => ({ ...b, feather: feather(b.feather) }));
        else setBrush((b) => ({ ...b, feather: feather(b.feather) }));
      } else if (is('ed.brushSize') && removeTool) {
        setRemoveBrush((b) => ({ ...b, size: Number(sizeFromSteps(Math.max(1, Math.min(100, stepsFromSize(b.size) + (event.key === ']' ? 5 : -5)))).toFixed(5)) }));
      }
      else if (is('ed.whiteBalance') && !cropping && !presetsTool && !masksTool && !removeTool && !pasting) setPicking((value) => (value === 'whiteBalance' ? null : 'whiteBalance'));
      else if (is('ed.mixer') && !cropping && !presetsTool && !masksTool && !removeTool && !pasting) setPicking((value) => (value === 'mixer' ? null : 'mixer'));
      else if (is('ed.cropSwap') && cropping) onSwap();
      else if (is('ed.ratioLock') && cropping) toggleRatio();
      else if (is('ed.linear') && !pasting) startCreating('linear');
      else if (is('ed.radial') && !pasting) startCreating('radial');
      else if (is('ed.brush') && !pasting) startCreating('brush');
      else if (is('ed.lasso') && !pasting) startCreating('lasso');
      else if (is('ed.autoMask') && masksTool && !pasting) {
        toast(brush.auto ? 'Auto Mask off' : 'Auto Mask on', { duration: 1200 });
        setBrush((b) => ({ ...b, auto: !b.auto }));
      }
      else if (is('ed.subject') && !pasting) startCreating('subject');
      else if (is('ed.overlay') && masksTool) setOverlayOn((on) => !on);
      else if (is('ed.pins') && (masksTool || removeTool)) setPinsHidden((h) => !h);
      else if (is('ed.deletePart') && masksTool && !creating) removeChosen();
      else if (is('ed.brushSize') && masksTool) {
        setBrush((b) => ({ ...b, size: brushSlider.toSize(Math.max(0, Math.min(100, brushSlider.fromSize(b.size) + (event.key === ']' ? 5 : -5)))) }));
      }
      else if (is('ed.cropDone') && cropping) chooseTool('edit');
      else if (is('ed.mono') && !pasting) {
        commitDraft();
        history.commit({ ...history.recipe, mono: !history.recipe.mono }, history.recipe.mono ? 'Colour' : 'Black and white');
      }
      else if (is('ed.info')) setInfoShown((v) => !v);
      else if (is('ed.zoom') && !pasting) toggleZoom();
      else handled = false;
      if (handled) event.preventDefault();
    };
    window.addEventListener('keydown', handle);
    return () => window.removeEventListener('keydown', handle);
  }, [auto, brush.auto, chooseTool, clip, commitDraft, copyEdits, creating, cropping, cull, cycleSlider, deleteSpot, dialogOpen, editStore.id, file.key, file.originalName, finish, history, keepsEdits, loaded, masksTool, newSource, onResetCrop, onSwap, pasteHere, pastePrevious, pasting, picking, presets.status, presetsTool, removeChosen, removeTool, resetAll, saveNow, selection, setZoom, spotSel, startCreating, startPasting, step, toggleRatio, toggleZoom, tool, turnBy, zoomBy]);

  // ---- what the bars say ----
  const shownSize = outputSize(recipe, original.width, original.height);
  // A RAW is named by its extension ("RAW CR3"), not "X-CANON-CR3".
  const rawExt = isRawFile(file) ? (file.originalName.match(/\.([a-z0-9]+)$/i)?.[1]?.toUpperCase() ?? '') : null;
  const details = [
    `${original.width.toLocaleString()} × ${original.height.toLocaleString()}`,
    formatBytes(file.sizeBytes),
    rawExt !== null ? `RAW ${rawExt}`.trim() : file.contentType?.replace('image/', '').toUpperCase(),
  ]
    .filter(Boolean)
    .join(' · ');
  const aspectLabel = ASPECTS.find((a) => a.value === recipe.aspect)?.label ?? 'Free';
  const cropLabel = `${aspectLabel} · ${shownSize.width.toLocaleString()} × ${shownSize.height.toLocaleString()} px${recipe.angle ? ` · tilted ${recipe.angle > 0 ? '+' : ''}${recipe.angle.toFixed(1)}°` : ''}`;
  const status: Record<SaveState, string> = {
    saved: editStore.keptText(openedEdit),
    pending: editStore.keptText(openedEdit),
    saving: 'Saving your edit…',
    failed: 'Couldn’t save your edit. It will try again with your next change.',
    off: 'This server can’t keep edits yet: save a copy before you close.',
  };
  const lockedRatio =
    recipe.aspect === 'free' ? null : (recipe.crop.w * frame.width) / Math.max(1e-6, recipe.crop.h * frame.height);

  const actions = cropping ? (
    <>
      <QuietButton onClick={onResetCrop}>Reset</QuietButton>
      <QuietButton fill onClick={() => chooseTool('edit')}>
        <Check size={14} aria-hidden />
        Done
      </QuietButton>
    </>
  ) : (
    <>
      <QuietButton label="Undo" title={`Undo (${keyHint('ed.undo')})`} onClick={history.undo} disabled={!history.canUndo} className="w-7 px-0">
        <Undo2 size={14} aria-hidden />
      </QuietButton>
      <QuietButton label="Redo" title={`Redo (${keyHint('ed.redo')})`} onClick={history.redo} disabled={!history.canRedo} className="w-7 px-0">
        <Redo2 size={14} aria-hidden />
      </QuietButton>
      <QuietButton pressed={before} onClick={() => setBefore((value) => !value)} title="Before and after (\). Y shows them side by side.">
        <SplitSquareHorizontal size={14} aria-hidden />
        Before
      </QuietButton>
      {/* Saving a copy goes into an album; the Library's photos go there by Send to Virgo. */}
      {editStore.id === 'album' ? (
        <QuietButton onClick={() => setSaveOpen(true)} disabled={!loaded} title={`Save (${keyHint('ed.save')})`}>
          Save…
        </QuietButton>
      ) : (
        keepsEdits && (
          // The Library keeps every change by itself: this says where that stands, and saves now when pressed.
          <QuietButton onClick={saveNow} title={`${status[saveState]} (${keyHint('ed.save')} saves now)`} className={saveState === 'failed' ? 'text-[#E09A6A]' : undefined}>
            {saveState === 'saving' || saveState === 'pending' ? (
              <Loader2 size={14} className="animate-spin" aria-hidden />
            ) : (
              <Check size={14} aria-hidden />
            )}
            {saveState === 'failed' ? 'Not saved' : saveState === 'saved' ? 'Saved' : 'Saving…'}
          </QuietButton>
        )
      )}
      <QuietButton fill onClick={finish}>
        <Check size={14} aria-hidden />
        Done
      </QuietButton>
    </>
  );

  const hints: [string, string][] = pasting
    ? [['Click', 'Pick a photo'], ['Shift click', 'Pick a run of photos'], ['Esc', 'Cancel']]
    : picking === 'whiteBalance'
      ? [['Click', 'Something that should be grey or white'], ['W · Esc', 'Stop']]
      : picking === 'mixer'
        ? [['Drag up or down', 'On a colour to change it'], ['T · Esc', 'Stop']]
        : masksTool && creating
          ? CREATING_HINTS[creating.kind]
          : removeTool
            ? [['Click', 'A spot to remove'], ['Paint', 'Over a stray thing'], ['Q', 'Back to Edit'], ['[ ]', 'Brush size'], [keyHint('ed.feather'), 'Feather'], ['/', 'New source'], ['Del', 'Delete the selected spot'], ['H', 'Hide the spots'], [keyHint('ed.undo'), 'Undo']]
          : masksTool
            ? [['M', 'Linear'], [keyHint('ed.radial'), 'Radial'], ['K', 'Brush'], ['O', 'Overlay'], ['[ ]', 'Brush size'], [keyHint('ed.feather'), 'Feather'], ['H', 'Hide the pins'], ['Delete', 'Remove the chosen part'], [keyHint('ed.undo'), 'Undo'], ['Z', 'Zoom'], [keyHint('ed.leave'), 'Back to Edit']]
        : cropping
      ? [['R', 'Back to Edit'], ['X', 'Portrait or landscape'], ['A', 'Lock the ratio'], [shownKeys(shortcut('ed.turn'), isMac()).join(' '), 'Turn left, right'], [keyHint('ed.resetCrop'), 'Reset'], [keyHint('ed.cropDone'), 'Done']]
      : presetsTool
        ? [['Hover', 'Preview a preset'], ['Click', 'Apply'], [keyHint('ed.newPreset'), 'Save these edits as a preset'], [keyHint('ed.importPresets'), 'Import presets'], cull ? [keyHint('ed.leave'), 'Back to Edit'] : ['P', 'Back to Edit']]
        : cull
          ? [['\\', 'Before only'], [keyHint('ed.undo'), 'Undo'], ['Z', 'Zoom'], ['← →', 'Next photo'], ['P · X', 'Pick, reject'], ['1–5', 'Stars'], ['R', 'Crop'], ['Q', 'Remove'], ['M · K', 'Masks'], [`${keyHint('ed.copy')} · ${keyHint('ed.paste')}`, 'Copy and paste edits'], ...(selection?.length ? [[keyHint('ed.sync'), 'Sync settings'] as [string, string]] : []), ['G', 'Back to the grid']]
          : [['\\', 'Before only'], ['Y', 'Before and after'], [keyHint('ed.undo'), 'Undo'], ['Z', 'Zoom'], ['← →', 'Next photo'], ['R', 'Crop'], ['Q', 'Remove'], ['M · K', 'Masks'], ['P', 'Presets'], ['W', 'White balance picker'], ['T', 'Drag a colour'], [`${keyHint('ed.copy')} · ${keyHint('ed.paste')}`, 'Copy and paste edits'], [keyHint('ed.pasteMany'), 'Paste to many'], [keyHint('ed.save'), 'Save']];

  const steps = [...history.steps].reverse();
  const stepValue = (label: string) => {
    const match = SLIDERS.find((spec) => label.startsWith(`${spec.label} `));
    const rest = match ? label.slice(match.label.length + 1) : '';
    // A number only: "Highlights wheel" is a step of its own, not the Highlights slider.
    return /^[-+−]?[\d.]/.test(rest) ? rest : '';
  };

  const dragSplit = (event: ReactPointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    setSplit(Math.min(0.98, Math.max(0.02, (event.clientX - box.left) / Math.max(1, box.width))));
  };

  return (
    <Shell
      file={file}
      files={files}
      index={index}
      albumName={albumName}
      edited={edited}
      onClose={finish}
      onIndexChange={(next) => {
        commitDraft();
        onIndexChange(next);
      }}
      tool={tool}
      onTool={chooseTool}
      actions={actions}
      status={<span className={saveState === 'failed' || saveState === 'off' ? 'text-[#E09A6A]' : undefined}>{status[saveState]}</span>}
      hints={hints}
      picks={pasting ? picks : null}
      flags={cull?.flags}
      onPick={onPick}
    >
      {presetsTool && !pasting ? (
        <PresetList
          presets={presets.presets}
          status={presets.status}
          appliedId={onPresetId}
          selectedId={presetUi.selectedId}
          amount={presetUi.amount}
          onAmountDraft={onAmountDraft}
          onAmountCommit={onAmountCommit}
          onHover={setHover}
          onApply={(preset) => applyOne(preset)}
          onNew={() => setNewPresetOpen(true)}
          onImport={() => setImportOpen(true)}
          onRename={(preset, name) => void renamePreset(preset, name)}
          onDelete={(gone, what) => void deletePresets(gone, what)}
        />
      ) : masksTool && !pasting ? (
        <MaskList
          masks={view.masks}
          aspect={original.width / Math.max(1, original.height)}
          selected={creating ? null : maskSel.mask}
          part={creating ? null : maskSel.part}
          creating={creating}
          mattes={photoMattes}
          finding={finding}
          onRetry={retryFinding}
          onSelect={(mask, part) => {
            commitDraft();
            setCreating(null);
            setMaskSel({ mask, part });
          }}
          onToggle={(id) => changeMask(id, (m) => ({ ...m, off: !m.off }))}
          onAdd={(kind) => (creating?.kind === kind && !creating.mask ? setCreating(null) : startCreating(kind))}
        />
      ) : (
        !cropping && (
          <aside aria-label="History" className="hidden w-[220px] shrink-0 flex-col border-r border-[#303030] lg:flex">
            {keepsEdits && loaded && (
              <VersionsPanel
                askNew={versionAsk}
                fileKey={file.key}
                recipe={history.recipe}
                onChoose={(chosen, label) => {
                  setDraft(null);
                  history.commit(fitted(chosen), label);
                }}
              />
            )}
            <h2 className="px-3.5 pb-1.5 pt-3 text-xs font-semibold uppercase tracking-[0.04em] text-[#A19D97]">History</h2>
            <ol className="flex min-h-0 flex-1 flex-col overflow-y-auto">
              {steps.map((entry) => {
                const on = entry.id === history.steps[history.at].id;
                const undone = history.steps.findIndex((s) => s.id === entry.id) > history.at;
                const value = stepValue(entry.label);
                return (
                  <li key={entry.id}>
                    <button
                      type="button"
                      aria-current={on ? 'step' : undefined}
                      onClick={() => {
                        setDraft(null);
                        history.goTo(entry.id);
                      }}
                      className={cn(
                        'mx-2 flex min-h-[30px] w-[calc(100%-16px)] items-center gap-2 rounded-[7px] px-2 py-1 text-left',
                        on ? 'bg-[#2A2A2A] font-semibold text-[#ECEAE7]' : 'font-medium text-[#C9C5BF] hover:bg-[#262626]',
                        undone && 'opacity-45',
                        FOCUS,
                      )}
                    >
                      <span className="min-w-0 flex-1 truncate">{value ? entry.label.slice(0, entry.label.length - value.length - 1) : entry.label}</span>
                      {value && <span className="text-xs tabular-nums text-[#A19D97]">{value}</span>}
                    </button>
                  </li>
                );
              })}
            </ol>
            <p className="px-3.5 py-3 text-xs leading-[17px] text-[#A19D97]">Every step is kept. Click one to go back to it.</p>
          </aside>
        )
      )}

      <div ref={stageRef} className="relative min-w-0 flex-1 overflow-hidden">
        <div className="absolute inset-0 flex items-center justify-center" style={{ paddingBottom: cropping ? 28 : 0 }}>
          <div
            className="relative shrink-0 shadow-[0_8px_32px_rgba(0,0,0,0.5)]"
            style={{ width: shown.width, height: shown.height, transform: zoom.scale > 1 ? `translate(${zoom.x}px, ${zoom.y}px)` : undefined }}
          >
            <canvas ref={canvasRef} className={cn('block size-full', !loaded && 'opacity-0')} aria-label={before ? 'The photo before editing' : 'The edited photo'} role="img" />
            {lensDragging && loaded && !cropping && (
              <div aria-hidden className={cn('pointer-events-none absolute inset-0', styles.lensGrid)} />
            )}
            {loaded && cropping && !problem && (
              <CropOverlay
                crop={recipe.crop}
                angle={recipe.angle}
                frame={frame}
                ratio={lockedRatio}
                label={cropLabel}
                onDraft={(crop) => setDraft({ ...(draftRef.current ?? history.recipe), crop })}
                onCommit={commitDraft}
              />
            )}
            {before && !cropping && loaded && (
              <span className="absolute left-3 top-3 rounded-full bg-black/65 px-2.5 py-1 text-xs font-semibold">Before</span>
            )}
            {splitShown !== null && loaded && !problem && (
              <div
                className="absolute inset-0 cursor-ew-resize touch-none select-none"
                onPointerDown={(event) => {
                  event.currentTarget.setPointerCapture(event.pointerId);
                  dragSplit(event);
                }}
                onPointerMove={(event) => {
                  if (event.currentTarget.hasPointerCapture(event.pointerId)) dragSplit(event);
                }}
              >
                <span className="absolute inset-y-0 -ml-px w-0.5 bg-white" style={{ left: `${splitShown * 100}%` }} />
                <span
                  className="absolute top-1/2 -ml-[15px] -mt-[15px] grid size-[30px] place-items-center rounded-full bg-white text-[#161616]"
                  style={{ left: `${splitShown * 100}%` }}
                  aria-hidden
                >
                  <SplitSquareHorizontal size={14} strokeWidth={2.4} />
                </span>
                <span className="absolute left-3 top-3 rounded-md bg-black/60 px-2 py-0.5 text-xs font-semibold">Before</span>
                <span className="absolute right-3 top-3 rounded-md bg-black/60 px-2 py-0.5 text-xs font-semibold">After</span>
              </div>
            )}
            {picking && !cropping && loaded && !problem && (
              <div
                aria-hidden
                className={cn('absolute inset-0 touch-none select-none', picking === 'mixer' ? 'cursor-ns-resize' : 'cursor-crosshair')}
                onPointerDown={onPickDown}
                onPointerMove={onPickMove}
                onPointerUp={onPickUp}
                onPointerCancel={onPickUp}
              />
            )}
            {removeTool && loaded && !problem && !before && !pasting && (
              <RemoveOverlay
                geometry={drawnGeometry}
                crs={view.crs}
                lens={drawnLens}
                original={original}
                display={shown}
                spots={view.spots}
                selected={spotSel}
                brush={removeBrush}
                onSelect={(id) => {
                  commitDraft();
                  setSpotSel(id);
                }}
                onMake={makeSpotAt}
                onChange={changeSpot}
                pinsHidden={pinsHidden}
              />
            )}
            {masksTool && loaded && !problem && !before && !pasting && (
              <MaskOverlay
                geometry={drawnGeometry}
                crs={view.crs}
                lens={drawnLens}
                original={original}
                display={shown}
                part={creating ? null : selectedPart}
                creating={creating}
                brush={brush}
                onShape={placePart}
                onPick={pickRange}
                pinsHidden={pinsHidden}
              />
            )}
          </div>
        </div>
        {dragPans && (
          <div
            aria-hidden
            className="absolute inset-0 z-[5] cursor-grab touch-none select-none active:cursor-grabbing"
            {...panHandlers}
          />
        )}
        {infoShown && loaded && (
          <div className="pointer-events-none absolute left-3 top-3 z-[6] flex max-w-[360px] flex-col gap-0.5 rounded-lg bg-[#141414]/90 px-3 py-2 text-xs leading-5">
            <span className="truncate font-semibold">{file.originalName}</span>
            <span className="text-[#C9C5BF]">
              {[`${original.width} × ${original.height}`, formatBytes(file.sizeBytes), new Date(file.createdAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })].join(' · ')}
            </span>
          </div>
        )}
        {zoom.scale > 1 && (
          <div className="absolute bottom-3 left-3 z-[6] flex items-center gap-1 rounded-full bg-[#141414]/90 py-1 pl-2.5 pr-1 text-xs tabular-nums">
            {zoomShown}%
            <button type="button" onClick={() => setZoom(FIT)} className={cn('rounded-full px-2 py-0.5 font-semibold hover:bg-white/10', FOCUS)} title="Fit the photo (Z)">
              Fit
            </button>
          </div>
        )}
        {masksTool && loaded && !problem && !pasting && (
          <MaskBar overlay={overlayOn} onOverlay={setOverlayOn} mask={creating ? null : selectedMask} onPart={(kind, mode) => selectedMask && startCreating(kind, mode, selectedMask.id)} />
        )}
        {masksTool && creating && loaded && !problem && (
          <div className="pointer-events-none absolute left-1/2 top-3.5 -translate-x-1/2 whitespace-nowrap rounded-full bg-[#141414]/90 px-2.5 py-1 text-xs">
            {CREATING_HINTS[creating.kind][0][0]} {CREATING_HINTS[creating.kind][0][1].replace(/^./, (c) => c.toLowerCase())}
          </div>
        )}
        {removeTool && dustShown !== undefined && loaded && !problem && (
          <div className="pointer-events-none absolute left-1/2 top-3.5 -translate-x-1/2 whitespace-nowrap rounded-full bg-[#141414]/90 px-2.5 py-1 text-xs">
            Find dust · click each ring to heal it
          </div>
        )}
        {picking && !cropping && loaded && !problem && (
          <div className="pointer-events-none absolute left-1/2 top-3.5 -translate-x-1/2 whitespace-nowrap rounded-full bg-[#141414]/90 px-2.5 py-1 text-xs">
            {picking === 'whiteBalance' ? 'Click something that should be grey or white' : 'Drag up or down on a colour to change it'}
          </div>
        )}
        {presetsTool && hover && loaded && !problem && (
          <div className="pointer-events-none absolute left-1/2 top-3.5 -translate-x-1/2 whitespace-nowrap rounded-full bg-[#141414]/90 px-2.5 py-1 text-xs">
            {isOn(hover) ? (
              <>
                <b>{hover.name}</b> is on this photo
              </>
            ) : (
              <>
                Previewing <b>{hover.name}</b> · click to apply
              </>
            )}
          </div>
        )}
        {!loaded && !problem && <div className="absolute inset-0"><Opening file={file} /></div>}
        {problem && <div className="absolute inset-0 bg-[#1A1A1A]"><Message>{problem}</Message></div>}
      </div>

      {pasting ? (
        <PastePanel
          title={pasting.kind === 'edits' ? `Paste edits to ${picks.size} photo${picks.size === 1 ? '' : 's'}` : `Apply ${pasting.preset.name} to ${picks.size} photo${picks.size === 1 ? '' : 's'}`}
          from={pasting.kind === 'edits' ? `From ${pasting.from}.` : `At ${presetUi.amount}%, as set in Presets.`}
          available={pasteAvailable}
          chosen={chosen}
          onChosen={setChosen}
          count={picks.size}
          busy={pastingBusy}
          onPaste={() => void runPaste()}
          onCancel={() => setPasting(null)}
          onPickAll={() => setPicks(new Set(files.map((f) => f.key).filter((key) => pasting?.kind !== 'edits' || key !== pasting.fromKey)))}
        />
      ) : masksTool ? (
        <MaskPanel
          mask={creating ? null : selectedMask}
          part={creating ? null : selectedPart}
          brush={brush}
          onBrush={setBrush}
          creatingBrush={creating?.kind === 'brush'}
          onDraft={draftMask}
          onCommit={commitDraft}
          onAdjustDraft={onMaskAdjust}
          finding={finding}
          onRetry={retryFinding}
          onRename={(name) => selectedMask && changeMask(selectedMask.id, (m) => ({ ...m, name }))}
          onDuplicate={duplicateMask}
          onDelete={() => {
            if (!selectedMask) return;
            commitMasks(history.recipe.masks.filter((m) => m.id !== selectedMask.id));
            setMaskSel({ mask: null, part: null });
          }}
          onRemovePart={(id) => {
            if (!selectedMask) return;
            changeMask(selectedMask.id, (m) => ({ ...m, parts: m.parts.filter((p) => p.id !== id) }));
            setMaskSel({ mask: selectedMask.id, part: null });
          }}
          onResetSliders={() => selectedMask && changeMask(selectedMask.id, resetMaskSettings, `Reset ${selectedMask.name}`)}
        />
      ) : removeTool ? (
        <RemovePanel
          brush={removeBrush}
          onBrush={setRemoveBrush}
          spots={view.spots}
          selected={spotSel}
          onSelect={(id) => {
            commitDraft();
            setSpotSel(id);
          }}
          onSpotDraft={(spot) => changeSpot(spot, 'draft')}
          onCommit={commitDraft}
          onKind={setSpotKind}
          onDelete={deleteSpot}
          onClear={() => {
            commitSpots([], 'Remove all spots');
            setSpotSel(null);
          }}
          dust={dust}
          onDust={setDust}
          onPasteMany={() => startPasting({ kind: 'edits', from: file.originalName, fromKey: file.key, source: history.recipe }, ['spots'])}
          canPasteMany={files.length > 1 && keepsEdits}
        />
      ) : presetsTool ? (
        <PresetDetail
          preset={shownPreset}
          applied={!!shownPreset && isOn(shownPreset)}
          histogram={histogram}
          details={details}
          choices={choices}
          onChoices={onKeepChange}
          onApply={() => selected && applyOne(selected)}
          onApplyMany={() => selected && startPasting({ kind: 'preset', preset: selected })}
          canApplyMany={files.length > 1 && keepsEdits}
        />
      ) : (
        <aside aria-label={cropping ? 'Crop' : 'Adjustments'} className="flex w-[320px] shrink-0 flex-col overflow-y-auto border-l border-[#303030] bg-[#212121]">
          {cropping ? (
            <CropPanel
              recipe={recipe}
              angle={recipe.angle}
              onAspect={onAspect}
              onTurn={onTurn}
              onFlip={onFlip}
              onSwap={onSwap}
              onAngleDraft={onAngleDraft}
              onAngleCommit={onAngleCommit}
              onReset={onResetCrop}
            />
          ) : (
            <AdjustPanel
              recipe={recipe}
              histogram={histogram}
              details={details}
              lens={{ lookup: lensLookup, failed: lensTableFailed, onChoose: () => setLensPickerOpen(true) }}
              picking={picking}
              mixer={mixerUi}
              profile={profileUi}
              onDraft={onSliderDraft}
              onCommit={commitDraft}
              onCrsDraft={onCrsDraft}
              onAuto={auto}
              onMono={() => history.commit({ ...history.recipe, mono: !history.recipe.mono })}
              onResetAll={resetAll}
              onResetSection={resetKeys}
              onResetGroup={resetGroup}
              onPicking={setPicking}
              onMixer={setMixerUi}
              sync={
                syncTo.length
                  ? {
                      count: syncTo.length,
                      auto: autoSync,
                      onSync: () => startPasting({ kind: 'edits', from: file.originalName, fromKey: file.key, source: history.recipe }, undefined, syncTo),
                      onAuto: () => setAutoSync(!autoSync),
                    }
                  : undefined
              }
            />
          )}
        </aside>
      )}

      {saveOpen && (
        <SaveDialog
          albumName={albumId ? albumName ?? 'the album' : null}
          canReplace={!!albumId && file.capabilities.delete}
          sections={canFile ? albumSections : null}
          initialSection={rememberedSection(albumId, albumSections)}
          progress={uploaded}
          defaultName={`${file.originalName.replace(/\.[^.]+$/, '')}-edit`}
          size={shownSize}
          saving={exporting}
          onSave={saveCopy}
          onClose={() => setSaveOpen(false)}
        />
      )}
      {newPresetOpen && (
        <NewPresetDialog
          recipe={history.recipe}
          groups={ownGroups.length ? ownGroups : [OWN_GROUP]}
          defaultGroup={OWN_GROUP}
          onCreate={createPreset}
          onClose={() => setNewPresetOpen(false)}
        />
      )}
      {importOpen && <ImportDialog groups={ownGroups} onImport={importPresets} onClose={() => setImportOpen(false)} />}
      {lensPickerOpen && lensTable && (
        <LensPicker
          table={lensTable}
          camera={lensLookup?.profile ? lensLookup.profile.camera : (lensLookup?.camera ?? null)}
          details={photoCamera}
          current={lensLookup?.profile ? lensKey(lensLookup.profile.lens) : null}
          remembers={lensRemembers}
          onUse={useLens}
          onClose={() => setLensPickerOpen(false)}
        />
      )}
    </Shell>
  );
}
