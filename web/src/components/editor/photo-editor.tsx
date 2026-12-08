'use client';
/* eslint-disable @next/next/no-img-element */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, Check, Crop, Loader2, Redo2, SlidersHorizontal, SplitSquareHorizontal, Undo2 } from 'lucide-react';
import { toast } from 'sonner';
import { ApiError, formatBytes, type StoredFile } from '@/api';
import { photoEditsApi, type PhotoEdit } from '@/api/endpoints/photoEdits';
import { handOver } from '@/components/media/save-button';
import { useUploadQueue } from '@/components/upload/upload-provider';
import { IS_DESKTOP, IS_WINDOWS } from '@/lib/desktop';
import { autoLight } from '@/lib/photo-edit/auto';
import { EditorUnsupported, PhotoEngine, type Histogram } from '@/lib/photo-edit/engine';
import { cameraDetails, withCameraDetails } from '@/lib/photo-edit/exif';
import {
  cropForAspect,
  fitCrop,
  flipCrop,
  outputSize,
  turnCrop,
  turnedSize,
  type Geometry,
} from '@/lib/photo-edit/geometry';
import {
  FULL_CROP,
  SLIDERS,
  freshRecipe,
  isDefaultRecipe,
  normaliseRecipe,
  sameRecipe,
  type CropAspect,
  type CropRect,
  type QuarterTurns,
  type Recipe,
  type SliderKey,
} from '@/lib/photo-edit/recipe';
import { decodePhoto, loadOriginal, previewOf } from '@/lib/photo-edit/source';
import { cn } from '@/lib/utils';
import { CropOverlay } from './crop-overlay';
import { ASPECTS, CropPanel, EditPanel, FOCUS, QuietButton } from './edit-panels';
import { SaveDialog, type SaveChoices } from './save-dialog';
import styles from './editor.module.css';
import { useEditHistory } from './use-edit-history';

/**
 * The photo editor ships in the desktop app first. One flag, so the web gets
 * it by changing this line once the desktop has been lived with.
 */
export const PHOTO_EDITOR = IS_DESKTOP;

/** Long edge of the copy drawn while editing. */
const PREVIEW_EDGE = 2560;
/** How long after the last change the recipe is sent. */
const AUTOSAVE_MS = 800;

const photoEditKey = (key: string) => ['photo-edit', key] as const;

type Tool = 'edit' | 'crop';

export interface PhotoEditorProps {
  /** The photos that can be edited, in the album's order. */
  files: StoredFile[];
  index: number;
  albumId: string | null;
  albumName: string | null;
  onIndexChange: (index: number) => void;
  onClose: (lastKey: string) => void;
}

export function PhotoEditor(props: PhotoEditorProps) {
  const file = props.files[props.index];
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);
  if (!file) return null;
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Editing ${file.originalName}`}
      className={cn('dark fixed inset-0 z-[60] flex flex-col bg-[#161311] text-[13px] text-[#ECEAE7]', styles.root)}
    >
      {/* One session per photo: its own history, pixels and graphics. */}
      <PhotoSession key={file.key} file={file} {...props} />
    </div>
  );
}

function PhotoSession({ file, files, index, albumId, albumName, onIndexChange, onClose }: PhotoEditorProps & { file: StoredFile }) {
  const edit = useQuery({
    queryKey: photoEditKey(file.key),
    queryFn: () => photoEditsApi.get(file.key),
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

  if (refused) {
    return (
      <Shell file={file} files={files} index={index} albumName={albumName} onClose={close} onIndexChange={onIndexChange}>
        <Message>{edit.error instanceof Error ? edit.error.message : 'This photo can’t be edited.'}</Message>
      </Shell>
    );
  }
  if (!ready) {
    return (
      <Shell file={file} files={files} index={index} albumName={albumName} onClose={close} onIndexChange={onIndexChange}>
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
      saving={!missingRoute}
      onIndexChange={onIndexChange}
      onClose={close}
    />
  );
}

function Message({ children }: { children: ReactNode }) {
  return <div className="grid h-full place-items-center px-6 text-center text-[#C9C5BF]"><p className="max-w-md">{children}</p></div>;
}

function Opening({ file }: { file: StoredFile }) {
  return (
    <div className="relative grid h-full place-items-center">
      {file.blurDataUrl && (
        <img src={file.blurDataUrl} alt="" aria-hidden className="absolute inset-6 m-auto max-h-[calc(100%-3rem)] max-w-[calc(100%-3rem)] object-contain opacity-60 blur-sm" />
      )}
      <span className="relative inline-flex items-center gap-2 rounded-full bg-black/60 px-3 py-1.5 text-xs text-[#ECEAE7]">
        <Loader2 size={14} className="animate-spin" aria-hidden />
        Opening the original…
      </span>
    </div>
  );
}

/** The frame around the picture: the bar, the filmstrip and the hints. */
function Shell({
  file,
  files,
  index,
  albumName,
  onClose,
  onIndexChange,
  children,
  tool,
  onTool,
  actions,
  status,
  hints,
}: {
  file: StoredFile;
  files: StoredFile[];
  index: number;
  albumName: string | null;
  onClose: () => void;
  onIndexChange: (index: number) => void;
  children: ReactNode;
  tool?: Tool;
  onTool?: (tool: Tool) => void;
  actions?: ReactNode;
  status?: ReactNode;
  hints?: [string, string][];
}) {
  return (
    <>
      <header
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
        <span className="flex-1" />
        {tool && onTool && (
          <nav aria-label="Tools" className="flex gap-0.5 rounded-[9px] bg-[#212121] p-[3px]">
            {([['edit', 'Edit', SlidersHorizontal], ['crop', 'Crop', Crop]] as const).map(([value, label, Icon]) => (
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
        <span className="flex-1" />
        {actions}
      </header>
      <div className="relative flex min-h-0 flex-1 bg-[#1A1A1A]">{children}</div>
      <Filmstrip files={files} index={index} onChoose={onIndexChange} />
      <footer className="flex min-h-[30px] flex-wrap items-center gap-x-3.5 gap-y-1 border-t border-[#303030] bg-[#1A1A1A] px-4 py-1 text-xs text-[#A19D97]">
        {hints?.map(([key, text]) => (
          <span key={key} className="flex items-center gap-1.5">
            <kbd className="whitespace-nowrap rounded bg-[#2A2A2A] px-1.5 py-px font-sans text-[11px] font-semibold text-[#C9C5BF]">{key}</kbd>
            {text}
          </span>
        ))}
        <span className="flex-1" />
        {status}
      </footer>
    </>
  );
}

function Filmstrip({ files, index, onChoose }: { files: StoredFile[]; index: number; onChoose: (index: number) => void }) {
  const currentRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    currentRef.current?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [index]);
  if (files.length < 2) return null;
  return (
    <div className="flex items-center gap-1.5 overflow-x-auto border-t border-[#303030] bg-[#1A1A1A] px-3.5 py-2.5" role="list" aria-label="Photos">
      {files.map((file, i) => (
        <button
          key={file.key}
          ref={i === index ? currentRef : undefined}
          type="button"
          role="listitem"
          aria-label={`${file.originalName}${i === index ? ', open' : ''}`}
          aria-current={i === index ? 'true' : undefined}
          onClick={() => onChoose(i)}
          className={cn(
            'relative h-[52px] w-[78px] shrink-0 overflow-hidden rounded-[3px] bg-[#2A2A2A]',
            i === index ? 'shadow-[0_0_0_2px_#E09A6A]' : 'opacity-80 shadow-[0_0_0_1px_rgba(255,255,255,0.06)] hover:opacity-100',
            FOCUS,
          )}
        >
          {(file.thumbnailUrl ?? file.blurDataUrl) && (
            <img src={file.thumbnailUrl ?? file.blurDataUrl ?? undefined} alt="" loading="lazy" draggable={false} className="size-full object-cover" />
          )}
        </button>
      ))}
    </div>
  );
}

type Loaded = { full: ImageBitmap; preview: ImageBitmap; original: Blob };

type SaveState = 'saved' | 'pending' | 'saving' | 'failed' | 'off';

function Workbench({
  file,
  files,
  index,
  albumId,
  albumName,
  opened,
  saving: keepsEdits,
  onIndexChange,
  onClose,
}: {
  file: StoredFile;
  files: StoredFile[];
  index: number;
  albumId: string | null;
  albumName: string | null;
  opened: Recipe;
  /** False when the API cannot store edits; the editor still works. */
  saving: boolean;
  onIndexChange: (index: number) => void;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const { enqueue } = useUploadQueue();
  const history = useEditHistory(opened);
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

  const [tool, setTool] = useState<Tool>('edit');
  const [before, setBefore] = useState(false);
  const [histogram, setHistogram] = useState<Histogram | null>(null);
  const [saveOpen, setSaveOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [saveState, setSaveState] = useState<SaveState>(keepsEdits ? 'saved' : 'off');
  const [problem, setProblem] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<PhotoEngine | null>(null);
  const [stage, setStage] = useState({ width: 0, height: 0 });

  // The original's size, upright: from the decoded photo once it is here,
  // from the listing until then.
  const original = useMemo(
    () =>
      loaded
        ? { width: loaded.full.width, height: loaded.full.height }
        : { width: file.width ?? 3, height: file.height ?? 2 },
    [loaded, file.width, file.height],
  );
  const frame = turnedSize(original.width, original.height, recipe.turns);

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
    let made: Loaded | null = null;
    (async () => {
      try {
        const blob = await loadOriginal(file, controller.signal);
        const full = await decodePhoto(blob);
        const engine = engineRef.current;
        if (controller.signal.aborted || !engine) {
          full.close();
          return;
        }
        const preview = await previewOf(full, Math.min(PREVIEW_EDGE, engine.maxTextureSize));
        made = { full, preview, original: blob };
        engine.setSource(preview, { width: full.width, height: full.height });
        setLoaded(made);
      } catch (err) {
        if (controller.signal.aborted) return;
        setProblem(err instanceof Error ? err.message : 'This photo could not be opened.');
      }
    })();
    return () => {
      controller.abort();
      if (made) {
        if (made.preview !== made.full) made.preview.close();
        made.full.close();
      }
    };
  }, [file]);

  useLayoutEffect(() => {
    const node = stageRef.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) => {
      setStage({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  // ---- what is drawn, and how big ----
  const cropping = tool === 'crop';
  const drawnGeometry: Geometry = useMemo(
    () =>
      cropping
        ? { crop: FULL_CROP, angle: recipe.angle, turns: recipe.turns, flipH: recipe.flipH, flipV: recipe.flipV }
        : recipe,
    [cropping, recipe],
  );
  const drawnSize = cropping ? frame : outputSize(recipe, original.width, original.height);
  const padding = 24;
  const room = { width: Math.max(1, stage.width - padding * 2), height: Math.max(1, stage.height - padding * 2 - (cropping ? 28 : 0)) };
  const fit = Math.min(room.width / drawnSize.width, room.height / drawnSize.height);
  const display = { width: Math.max(1, Math.floor(drawnSize.width * fit)), height: Math.max(1, Math.floor(drawnSize.height * fit)) };

  useEffect(() => {
    const engine = engineRef.current;
    const canvas = canvasRef.current;
    if (!engine || !canvas || !loaded || problem) return;
    const frameId = requestAnimationFrame(() => {
      const dpr = window.devicePixelRatio || 1;
      const width = Math.max(1, Math.round(display.width * dpr));
      const height = Math.max(1, Math.round(display.height * dpr));
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      engine.draw(recipe, { before, geometry: drawnGeometry, background: [0.1, 0.1, 0.1] });
    });
    return () => cancelAnimationFrame(frameId);
  }, [recipe, before, drawnGeometry, display.width, display.height, loaded, problem]);

  // The histogram reads pixels back, which stalls the GPU: a little behind.
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine || !loaded || problem) return;
    const timer = window.setTimeout(() => setHistogram(engine.histogram(recipe, before)), draft ? 140 : 40);
    return () => window.clearTimeout(timer);
  }, [recipe, before, loaded, problem, draft]);

  // ---- saving the recipe ----
  const savedRef = useRef<Recipe>(opened);
  const pendingRef = useRef<Recipe | null>(null);
  const timerRef = useRef<number | null>(null);
  const sendRef = useRef<() => void>(() => {});
  const sendNow = () => {
    const recipeToSend = pendingRef.current;
    pendingRef.current = null;
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = null;
    if (!recipeToSend || !keepsEdits) return;
    const previous = savedRef.current;
    savedRef.current = recipeToSend;
    setSaveState('saving');
    const request: Promise<PhotoEdit | void> = isDefaultRecipe(recipeToSend)
      ? photoEditsApi.reset(file.key)
      : photoEditsApi.save(file.key, recipeToSend as unknown as Record<string, unknown>);
    request.then(
      (result) => {
        queryClient.setQueryData<PhotoEdit>(photoEditKey(file.key), result ?? { key: file.key, recipe: null, updatedAt: null });
        setSaveState((state) => (state === 'saving' ? 'saved' : state));
      },
      () => {
        savedRef.current = previous;
        setSaveState('failed');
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
  useEffect(() => () => sendRef.current(), []);

  // ---- changes ----
  const commitDraft = useCallback(() => {
    const pending = draftRef.current;
    if (!pending) return;
    history.commit(pending);
    setDraft(null);
  }, [history, setDraft]);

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
    const plain = { ...freshRecipe(), crop: current.crop, angle: current.angle, turns: current.turns, flipH: current.flipH, flipV: current.flipV };
    const counted = engine.histogram(plain);
    if (!counted) return;
    history.commit({ ...current, ...autoLight(counted) }, 'Auto');
  }, [history]);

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
  const onTurn = useCallback(() => {
    const current = history.recipe;
    const turns = ((current.turns + 1) % 4) as QuarterTurns;
    const size = turnedSize(original.width, original.height, turns);
    history.commit({ ...current, turns, crop: fitCrop(turnCrop(current.crop), current.angle, size.width, size.height) }, 'Turn');
  }, [history, original]);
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
    async (choices: SaveChoices) => {
      const engine = engineRef.current;
      if (!engine || !loaded) return;
      setExporting(true);
      // Let "Saving…" paint before the GPU and encoder take the thread.
      await new Promise((resolve) => setTimeout(resolve, 30));
      let canvas: HTMLCanvasElement | null = null;
      try {
        const source =
          Math.max(loaded.full.width, loaded.full.height) > engine.maxTextureSize
            ? await previewOf(loaded.full, engine.maxTextureSize)
            : loaded.full;
        const image = engine.renderFull(source, recipeRef.current, choices.longEdge ?? undefined);
        if (source !== loaded.full) source.close();
        canvas = document.createElement('canvas');
        canvas.width = image.width;
        canvas.height = image.height;
        const context = canvas.getContext('2d');
        if (!context) throw new Error('This computer could not make the JPEG.');
        context.putImageData(image, 0, 0);
        const drawn = canvas;
        let blob = await new Promise<Blob>((resolve, reject) =>
          drawn.toBlob((made) => (made ? resolve(made) : reject(new Error('This computer could not make the JPEG.'))), 'image/jpeg', choices.quality / 100),
        );
        if (choices.keepDetails) {
          const details = cameraDetails(new Uint8Array(await loaded.original.arrayBuffer()), image.width, image.height);
          if (details) {
            const joined = withCameraDetails(new Uint8Array(await blob.arrayBuffer()), details);
            blob = new Blob([joined.slice()], { type: 'image/jpeg' });
          }
        }
        const name = `${choices.name}.jpg`;
        if (choices.where === 'album' && albumId) {
          enqueue([new File([blob], name, { type: 'image/jpeg', lastModified: Date.now() })], {
            scope: 'albums',
            albumId,
            albumName: albumName ?? undefined,
          });
          toast.success(`Adding ${name} to ${albumName ?? 'the album'}`, { description: `${formatBytes(blob.size)} · the original stays as it is` });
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
      }
    },
    [albumId, albumName, enqueue, loaded],
  );

  // ---- keys ----
  useEffect(() => {
    const handle = (event: KeyboardEvent) => {
      if (saveOpen) return;
      const target = event.target as HTMLElement | null;
      const mod = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      if (mod && key === 'z') {
        event.preventDefault();
        commitDraft();
        if (event.shiftKey) history.redo();
        else history.undo();
        return;
      }
      if (mod && key === 'y') {
        event.preventDefault();
        history.redo();
        return;
      }
      if (mod && key === 's') {
        event.preventDefault();
        if (loaded) setSaveOpen(true);
        return;
      }
      if (mod || event.altKey) return;
      if (target?.matches('input:not([type=range]),select,textarea,[contenteditable="true"]')) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        if (cropping) setTool('edit');
        else finish();
        return;
      }
      if (event.key === '\\') {
        event.preventDefault();
        setBefore((value) => !value);
        return;
      }
      if (target?.matches('input[type=range]')) return;
      if (event.key === 'ArrowRight') step(1);
      else if (event.key === 'ArrowLeft') step(-1);
      else if (key === 'r') setTool((value) => (value === 'crop' ? 'edit' : 'crop'));
      else if (key === 'x' && cropping) onSwap();
      else if (event.key === 'Enter' && cropping) setTool('edit');
    };
    window.addEventListener('keydown', handle);
    return () => window.removeEventListener('keydown', handle);
  }, [commitDraft, cropping, finish, history, loaded, onSwap, saveOpen, step]);

  // ---- what the bars say ----
  const shownSize = outputSize(recipe, original.width, original.height);
  const details = [
    `${original.width.toLocaleString()} × ${original.height.toLocaleString()}`,
    formatBytes(file.sizeBytes),
    file.contentType?.replace('image/', '').toUpperCase(),
  ]
    .filter(Boolean)
    .join(' · ');
  const aspectLabel = ASPECTS.find((a) => a.value === recipe.aspect)?.label ?? 'Free';
  const cropLabel = `${aspectLabel} · ${shownSize.width.toLocaleString()} × ${shownSize.height.toLocaleString()} px${recipe.angle ? ` · tilted ${recipe.angle > 0 ? '+' : ''}${recipe.angle.toFixed(1)}°` : ''}`;
  const status: Record<SaveState, string> = {
    saved: 'Edits saved to Virgo · the original is never changed',
    pending: 'Edits saved to Virgo · the original is never changed',
    saving: 'Saving your edit…',
    failed: 'Couldn’t save your edit. It will try again with your next change.',
    off: 'This server can’t keep edits yet: save a copy before you close.',
  };
  const lockedRatio =
    recipe.aspect === 'free' ? null : (recipe.crop.w * frame.width) / Math.max(1e-6, recipe.crop.h * frame.height);

  const actions = cropping ? (
    <>
      <QuietButton onClick={onResetCrop}>Reset</QuietButton>
      <QuietButton fill onClick={() => setTool('edit')}>
        <Check size={14} aria-hidden />
        Done
      </QuietButton>
    </>
  ) : (
    <>
      <QuietButton label="Undo" title="Undo (Ctrl Z)" onClick={history.undo} disabled={!history.canUndo} className="w-7 px-0">
        <Undo2 size={14} aria-hidden />
      </QuietButton>
      <QuietButton label="Redo" title="Redo (Ctrl Shift Z)" onClick={history.redo} disabled={!history.canRedo} className="w-7 px-0">
        <Redo2 size={14} aria-hidden />
      </QuietButton>
      <QuietButton pressed={before} onClick={() => setBefore((value) => !value)} title="Before and after (\)">
        <SplitSquareHorizontal size={14} aria-hidden />
        Before
      </QuietButton>
      <QuietButton onClick={() => setSaveOpen(true)} disabled={!loaded} title="Save a copy (Ctrl S)">
        Save a copy…
      </QuietButton>
      <QuietButton fill onClick={finish}>
        <Check size={14} aria-hidden />
        Done
      </QuietButton>
    </>
  );

  const steps = [...history.steps].reverse();
  const stepValue = (label: string) => {
    const match = SLIDERS.find((spec) => label.startsWith(`${spec.label} `));
    return match ? label.slice(match.label.length + 1) : '';
  };

  return (
    <Shell
      file={file}
      files={files}
      index={index}
      albumName={albumName}
      onClose={finish}
      onIndexChange={(next) => {
        commitDraft();
        onIndexChange(next);
      }}
      tool={tool}
      onTool={(next) => {
        commitDraft();
        setTool(next);
      }}
      actions={actions}
      status={<span className={saveState === 'failed' || saveState === 'off' ? 'text-[#E09A6A]' : undefined}>{status[saveState]}</span>}
      hints={
        cropping
          ? [['R', 'Back to Edit'], ['X', 'Portrait or landscape'], ['Enter', 'Done']]
          : [['\\', 'Before and after'], ['Ctrl Z', 'Undo'], ['← →', 'Next photo'], ['R', 'Crop'], ['Ctrl S', 'Save a copy'], ['Double-click', 'Reset a slider']]
      }
    >
      {!cropping && (
        <aside aria-label="History" className="hidden w-[220px] shrink-0 flex-col border-r border-[#303030] lg:flex">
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
      )}

      <div ref={stageRef} className="relative min-w-0 flex-1">
        <div className="absolute inset-0 flex items-center justify-center" style={{ paddingBottom: cropping ? 28 : 0 }}>
          <div className="relative shadow-[0_8px_32px_rgba(0,0,0,0.5)]" style={{ width: display.width, height: display.height }}>
            <canvas ref={canvasRef} className={cn('block size-full', !loaded && 'opacity-0')} aria-label={before ? 'The photo before editing' : 'The edited photo'} role="img" />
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
          </div>
        </div>
        {!loaded && !problem && <div className="absolute inset-0"><Opening file={file} /></div>}
        {problem && <div className="absolute inset-0 bg-[#1A1A1A]"><Message>{problem}</Message></div>}
      </div>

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
          <EditPanel
            recipe={recipe}
            histogram={histogram}
            details={details}
            onDraft={onSliderDraft}
            onCommit={commitDraft}
            onAuto={auto}
            onMono={() => history.commit({ ...history.recipe, mono: !history.recipe.mono })}
            onResetAll={() => {
              const next = { ...history.recipe, mono: false };
              for (const spec of SLIDERS) next[spec.key] = 0;
              history.commit(next, 'Reset');
            }}
            onResetSection={resetKeys}
          />
        )}
      </aside>

      {saveOpen && (
        <SaveDialog
          albumName={albumId ? albumName ?? 'the album' : null}
          defaultName={`${file.originalName.replace(/\.[^.]+$/, '')}-edit`}
          size={shownSize}
          saving={exporting}
          onSave={saveCopy}
          onClose={() => setSaveOpen(false)}
        />
      )}
    </Shell>
  );
}
