/**
 * The photo editor on phones (Phase 6a, boards 185–192; masks, 6b, 193–194).
 *
 * The same recipe as the computer's editor, drawn by the same develop
 * pipeline in a Skia shader (src/lib/photo-edit/skia-shader.ts): an edit
 * made on either opens on the other as it was left. The photograph on screen
 * is the 2048 display copy; the original is fetched only to save a copy.
 *
 * Edits are kept as they are made (a moment after each change), so X closes
 * without asking. Save makes a JPEG: a new photo in the album, or one in the
 * phone's Photos.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Alert, PixelRatio, Pressable, Text, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { Gesture, GestureDetector, ScrollView } from 'react-native-gesture-handler';
import * as FileSystem from 'expo-file-system/legacy';
import { File } from 'expo-file-system';
import * as MediaLibrary from 'expo-media-library';
import * as Haptics from 'expo-haptics';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Canvas, Picture, Skia, type SkImage } from '@shopify/react-native-skia';
import { BlendIcon, CropIcon, DropletIcon, Redo2Icon, SparklesIcon, SunIcon, SwatchBookIcon, Undo2Icon, XIcon, type LucideIcon } from 'lucide-react-native';
import { displaySourceAtLeast, type StoredFile } from '@/src/api';
import { photoEditsApi, type PhotoEdit } from '@/src/api/endpoints/photoEdits';
import { useUploadActions } from '@/src/providers/UploadProvider';
import { canSaveToPhotos } from '@/src/lib/photo-permission';
import { downloadOriginal } from '@/src/lib/download-original';
import { photoEditKey, photoForEditor, type EditorPhoto } from '@/src/lib/photo-edit/editor-handoff';
import { PhotoEngine, MAX_SAVE_EDGE, type Size } from '@/src/lib/photo-edit/skia-engine';
import { uprightOriginal } from '@/src/lib/photo-edit/orientation';
import { mattesFor, missingMattes } from '@/src/lib/photo-edit/skia-masks';
import { usePhotoMattes } from '@/src/lib/photo-edit/use-photo-mattes';
import {
  BRUSH_DEFAULTS,
  MAX_MASKS,
  MAX_PARTS,
  MAX_SAMPLES,
  isDetectedKind,
  maskName,
  newId,
  type LocalKey,
  type Mask,
  type MaskPart,
  type PartKind,
  type PartMode,
} from '@/src/lib/photo-edit/masks';
import { useEditHistory, type HistoryStore } from '@/src/lib/photo-edit/use-edit-history';
import { usePhotoPresets } from '@/src/lib/photo-edit/use-photo-presets';
import { autoLight } from '@/src/lib/photo-edit/auto';
import { cameraDetails, readCameraDetails, withCameraDetails } from '@/src/lib/photo-edit/exif';
import { lensWarp, lookupLens, type CameraDetails, type LensLookup, type LensTable } from '@/src/lib/photo-edit/lens';
import { loadLensTable, originalHead } from '@/src/lib/photo-edit/lens-table';
import { crsNumber, crsSpec, crsStart, type MixerColour } from '@/src/lib/photo-edit/crs';
import { mixerBands, neutralBalance, whiteBalanceGains } from '@/src/lib/photo-edit/develop';
import { cropForAspect, fitCrop, flipCrop, outputSize, turnCrop, turnedSize, type Geometry } from '@/src/lib/photo-edit/geometry';
import { APPLY_DEFAULTS, applyPreset, settingsFrom, type Preset } from '@/src/lib/photo-edit/presets';
import {
  FULL_CROP,
  MAX_RECIPE_BYTES,
  freshRecipe,
  isDefaultRecipe,
  normaliseRecipe,
  recipeBytes,
  sameRecipe,
  type CropAspect,
  type CropRect,
  type CrsSettings,
  type QuarterTurns,
  type Recipe,
} from '@/src/lib/photo-edit/recipe';
import { EDITOR } from '@/components/photo-edit/theme';
import type { CrsPatch, EditApi } from '@/components/photo-edit/edit-api';
import { ColourPanel, EffectsPanel, LightPanel, type ColourMode } from '@/components/photo-edit/panels';
import { CropOverlay, CropPanel } from '@/components/photo-edit/crop';
import { PresetsPanel, type Thumb } from '@/components/photo-edit/presets-panel';
import { ProfileRow, phoneLabel } from '@/components/photo-edit/profile-row';
import { withLook, type LookSpec } from '@/src/lib/photo-edit/looks';
import { SavePhotoSheet, SavePresetSheet, type SaveProgress, type SaveWhere } from '@/components/photo-edit/sheets';
import { MaskOverlay, type BrushSettings, type Creating } from '@/components/photo-edit/mask-overlay';
import { AddMaskSheet, MAKING_HINTS, MasksPanel, partHint } from '@/components/photo-edit/masks-panel';

const AUTOSAVE_MS = 800;
const PREVIEW_EDGE = 2048;
/** The editor's surround, as the shader takes it (0–1). */
const SURROUND: [number, number, number] = [0x0e / 255, 0x0d / 255, 0x0c / 255];
const TAB_BAR = 56;
const PANEL_HEIGHT = 320;

/** Each photo's undo history while the app is open, so closing and reopening keeps it. */
const HISTORIES: HistoryStore = new Map();
/** Presets applied lately, newest first, for the Recent chip. */
let recentPresets: string[] = [];
let holdHintShown = false;

type Tab = 'presets' | 'light' | 'colour' | 'effects' | 'crop' | 'masks';

const TABS: { key: Tab; label: string; icon: LucideIcon }[] = [
  { key: 'presets', label: 'Presets', icon: SwatchBookIcon },
  { key: 'light', label: 'Light', icon: SunIcon },
  { key: 'colour', label: 'Colour', icon: DropletIcon },
  { key: 'effects', label: 'Effects', icon: SparklesIcon },
  { key: 'crop', label: 'Crop', icon: CropIcon },
  { key: 'masks', label: 'Masks', icon: BlendIcon },
];

async function bytesOf(url: string): Promise<Uint8Array> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`The photo could not be fetched (${response.status}).`);
  return new Uint8Array(await response.arrayBuffer());
}

function decode(bytes: Uint8Array): SkImage | null {
  return Skia.Image.MakeImageFromEncoded(Skia.Data.fromBytes(bytes));
}

/** The original's size, upright: the file's own, turned to match the display copy. */
function uprightSize(file: StoredFile, preview: SkImage): Size {
  const width = file.width ?? preview.width();
  const height = file.height ?? preview.height();
  const previewTall = preview.height() > preview.width();
  return previewTall !== height > width && width !== height ? { width: height, height: width } : { width, height };
}

// ---------------------------------------------------------------- loading

export default function EditPhotoScreen() {
  const { key } = useLocalSearchParams<{ albumId: string; key: string }>();
  const [photo] = useState<EditorPhoto | null>(() => (key ? photoForEditor(key) : null));
  const [preview, setPreview] = useState<SkImage | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  const edit = useQuery({
    queryKey: photoEditKey(key ?? ''),
    queryFn: () => photoEditsApi.get(key!),
    enabled: !!key && !!photo,
    staleTime: 0,
  });

  useEffect(() => {
    if (!photo) return;
    let gone = false;
    setProblem(null);
    const url = displaySourceAtLeast(photo.file, PREVIEW_EDGE) ?? photo.file.url;
    if (!url) {
      setProblem('This photo has no copy to edit yet.');
      return;
    }
    bytesOf(url)
      .then((bytes) => {
        if (gone) return;
        const image = decode(bytes);
        if (!image) throw new Error('This phone could not read the photo.');
        setPreview(image);
      })
      .catch((err: unknown) => {
        if (!gone) setProblem(err instanceof Error ? err.message : 'Check your connection and try again.');
      });
    return () => {
      gone = true;
    };
  }, [photo, attempt]);

  if (!photo) {
    return (
      <Shell>
        <Message title="This photo isn’t open any more" detail="Open it again from the album." />
      </Shell>
    );
  }
  if (problem || edit.isError) {
    return (
      <Shell>
        <Message
          title="Couldn’t open the editor"
          detail={problem ?? 'Check your connection and try again.'}
          action={{
            label: 'Try again',
            onPress: () => {
              setAttempt((n) => n + 1);
              void edit.refetch();
            },
          }}
        />
      </Shell>
    );
  }
  if (!preview || !edit.data) {
    return (
      <Shell>
        <ActivityIndicator color="#FFFFFF" />
      </Shell>
    );
  }
  return <Editor photo={photo} preview={preview} opened={normaliseRecipe(edit.data.recipe)} />;
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <View style={{ flex: 1, backgroundColor: EDITOR.background }}>
      <SafeAreaView edges={['top']}>
        <View style={{ flexDirection: 'row', paddingHorizontal: 8, height: 52, alignItems: 'center' }}>
          <IconButton icon={XIcon} label="Close the editor" onPress={() => router.back()} size={24} />
        </View>
      </SafeAreaView>
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32 }}>{children}</View>
    </View>
  );
}

function Message({ title, detail, action }: { title: string; detail: string; action?: { label: string; onPress: () => void } }) {
  return (
    <>
      <Text style={{ color: EDITOR.text, fontSize: 17, fontWeight: '600', textAlign: 'center' }}>{title}</Text>
      <Text style={{ color: EDITOR.muted, fontSize: 14, lineHeight: 20, textAlign: 'center', marginTop: 8 }}>{detail}</Text>
      {action && (
        <Pressable
          onPress={action.onPress}
          accessibilityRole="button"
          style={({ pressed }) => ({ marginTop: 20, backgroundColor: '#FFFFFF', borderRadius: 999, paddingHorizontal: 24, paddingVertical: 12, opacity: pressed ? 0.7 : 1 })}
        >
          <Text style={{ color: '#000', fontWeight: '600' }}>{action.label}</Text>
        </Pressable>
      )}
    </>
  );
}

function IconButton({ icon: Icon, label, onPress, disabled = false, size = 22 }: { icon: LucideIcon; label: string; onPress: () => void; disabled?: boolean; size?: number }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      style={({ pressed }) => ({ width: 44, height: 44, alignItems: 'center', justifyContent: 'center', opacity: disabled ? 0.35 : pressed ? 0.6 : 1 })}
    >
      <Icon size={size} color="#FFFFFF" />
    </Pressable>
  );
}

// ---------------------------------------------------------------- the editor

function Editor({ photo, preview, opened }: { photo: EditorPhoto; preview: SkImage; opened: Recipe }) {
  const { file, albumId, albumName } = photo;
  const queryClient = useQueryClient();
  const insets = useSafeAreaInsets();
  const { enqueue } = useUploadActions();
  const density = PixelRatio.get();

  const original = useMemo(() => uprightSize(file, preview), [file, preview]);
  const engine = useMemo(() => {
    const made = new PhotoEngine();
    made.setSource(preview, original);
    return made;
  }, [preview, original]);
  useEffect(() => () => engine.dispose(), [engine]);

  // ---- the recipe: history, and a draft while something is dragged ----
  const history = useEditHistory(opened, HISTORIES, file.key);
  const historyRef = useRef(history);
  historyRef.current = history;
  const [draft, setDraftState] = useState<Recipe | null>(null);
  const draftRef = useRef<Recipe | null>(null);
  const setDraft = useCallback((next: Recipe | null) => {
    draftRef.current = next;
    setDraftState(next);
  }, []);
  const recipe = draft ?? history.recipe;
  const current = () => draftRef.current ?? historyRef.current.recipe;

  const commit = useCallback(
    (label?: string) => {
      const pending = draftRef.current;
      if (!pending) return;
      historyRef.current.commit(pending, label);
      setDraft(null);
    },
    [setDraft],
  );
  const change = useCallback(
    (next: Recipe, label?: string) => {
      setDraft(null);
      historyRef.current.commit(next, label);
    },
    [setDraft],
  );
  const patch = useCallback((part: Partial<Recipe>) => setDraft({ ...(draftRef.current ?? historyRef.current.recipe), ...part }), [setDraft]);
  const patchCrs = useCallback(
    (part: CrsPatch) => {
      const base = draftRef.current ?? historyRef.current.recipe;
      const crs = { ...base.crs };
      for (const [name, value] of Object.entries(part)) {
        if (value === undefined || value === crsStart(name)) delete crs[name];
        else crs[name] = value;
      }
      setDraft({ ...base, crs });
    },
    [setDraft],
  );
  const edit: EditApi = { recipe, patch, patchCrs, commit, change };

  // ---- keeping the edit ----
  const keepsEdits = file.capabilities.manage;
  const savedRef = useRef<Recipe>(opened);
  const pendingRef = useRef<Recipe | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [keepFailed, setKeepFailed] = useState(false);
  const sendRef = useRef<() => void>(() => {});
  const sendNow = () => {
    const toSend = pendingRef.current;
    pendingRef.current = null;
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
    if (!toSend || !keepsEdits) return;
    const previous = savedRef.current;
    savedRef.current = toSend;
    const request: Promise<PhotoEdit | void> = isDefaultRecipe(toSend)
      ? photoEditsApi.reset(file.key)
      : photoEditsApi.save(file.key, toSend as unknown as Record<string, unknown>);
    request.then(
      (result) => {
        queryClient.setQueryData<PhotoEdit>(photoEditKey(file.key), (result as PhotoEdit | undefined) ?? { key: file.key, recipe: null, updatedAt: null });
        void queryClient.invalidateQueries({ queryKey: ['photo-edits-lookup'] });
        setKeepFailed(false);
      },
      () => {
        savedRef.current = previous;
        setKeepFailed(true);
      },
    );
  };
  useLayoutEffect(() => {
    sendRef.current = sendNow;
  });
  useEffect(() => {
    if (!keepsEdits || sameRecipe(history.recipe, savedRef.current)) return;
    pendingRef.current = history.recipe;
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => sendRef.current(), AUTOSAVE_MS);
  }, [history.recipe, keepsEdits]);
  // Closing sends what is waiting rather than dropping it.
  useEffect(() => () => sendRef.current(), []);
  const retryKeep = () => {
    pendingRef.current = historyRef.current.recipe;
    sendRef.current();
  };

  // ---- what is on screen ----
  const [tab, setTab] = useState<Tab>('presets');

  // ---- lens corrections (Phase 7, board 198) ----
  // The copy edited here has no camera details, so they come from the
  // original's first part, and only once lens corrections could matter.
  const lensWanted = tab === 'effects' || crsNumber(history.recipe.crs, 'LensProfileEnable') > 0;
  const [camera, setCamera] = useState<CameraDetails | null | undefined>(undefined);
  const [lensTable, setLensTable] = useState<LensTable | null>(null);
  const [lensFailed, setLensFailed] = useState(false);
  useEffect(() => {
    if (!lensWanted || camera !== undefined) return;
    let live = true;
    const source = file.downloadUrl ?? file.url;
    void (source ? originalHead(source) : Promise.resolve(null)).then((head) => {
      if (live) setCamera(head ? readCameraDetails(head) : null);
    });
    return () => {
      live = false;
    };
  }, [lensWanted, camera, file.downloadUrl, file.url]);
  useEffect(() => {
    if (!lensWanted || lensTable) return;
    let live = true;
    loadLensTable().then(
      (table) => live && setLensTable(table),
      () => live && setLensFailed(true),
    );
    return () => {
      live = false;
    };
  }, [lensWanted, lensTable]);
  const lensChoices = useQuery({
    queryKey: ['photo-edits', 'lens-choices'],
    queryFn: () => photoEditsApi.lensChoices(),
    enabled: lensWanted,
    staleTime: 5 * 60_000,
    retry: false,
  });
  const lensSetup = recipe.crs.LensProfileSetup;
  const lensName = recipe.crs.LensProfileName;
  const lensFocal = recipe.crs.LensProfileFocalLength;
  const lensLookup: LensLookup | null = useMemo(() => {
    if (!lensTable || camera === undefined) return null;
    const own: CrsSettings = {};
    if (lensSetup !== undefined) own.LensProfileSetup = lensSetup;
    if (lensName !== undefined) own.LensProfileName = lensName;
    if (lensFocal !== undefined) own.LensProfileFocalLength = lensFocal;
    return lookupLens(lensTable, camera ?? {}, own, lensChoices.data ?? []);
  }, [lensTable, camera, lensSetup, lensName, lensFocal, lensChoices.data]);
  const lensProfile = lensLookup?.profile ?? null;

  const masksTab = tab === 'masks';

  // ---- masks: what is chosen, what is being made (6b) ----
  const [maskSel, setMaskSel] = useState<{ mask: string | null; part: string | null }>({ mask: null, part: null });
  const [creating, setCreating] = useState<(Creating & { mask: string | null; newId: string; name: string }) | null>(null);
  const [overlayOn, setOverlayOn] = useState(true);
  const [brush, setBrush] = useState<BrushSettings>({ ...BRUSH_DEFAULTS, auto: false, erase: false });
  const [addSheet, setAddSheet] = useState<{ mode: PartMode; target: string | null } | null>(null);
  const selectedMask = recipe.masks.find((mask) => mask.id === maskSel.mask) ?? null;
  const selectedPart = selectedMask ? (selectedMask.parts.find((part) => part.id === maskSel.part) ?? selectedMask.parts[0] ?? null) : null;
  const overlayId = creating ? (creating.mask ?? creating.newId) : maskSel.mask;
  const overlayIndex = masksTab && overlayOn && overlayId ? recipe.masks.findIndex((mask) => mask.id === overlayId) : -1;

  // What the computer found, for Subject, Sky, Background, People and Object masks.
  const wantedModels = useMemo(
    () => (addSheet ? ['subject', 'sky', 'person'] : mattesFor(history.recipe.masks)),
    [addSheet, history.recipe.masks],
  );
  const photoMattes = usePhotoMattes(file.key, wantedModels);
  const mattes = photoMattes.mattes;
  const missing = missingMattes(recipe.masks, mattes);
  const [before, setBefore] = useState(false);
  // What the lens profile does to the picture, for the mask overlay to find points as drawn.
  const drawnLens = useMemo(
    () => (before ? null : lensWarp(lensProfile, recipe.crs, original.width, original.height)),
    [before, lensProfile, recipe.crs, original.width, original.height],
  );
  const [stage, setStage] = useState<Size>({ width: 0, height: 0 });
  const [hint, setHint] = useState<string | null>(null);
  const hintTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const say = useCallback((text: string, ms = 3200) => {
    setHint(text);
    if (hintTimer.current) clearTimeout(hintTimer.current);
    hintTimer.current = setTimeout(() => setHint(null), ms);
  }, []);
  useEffect(() => () => {
    if (hintTimer.current) clearTimeout(hintTimer.current);
  }, []);

  const cropping = tab === 'crop';
  const geometry: Geometry = useMemo(
    () => (cropping ? { crop: FULL_CROP, angle: recipe.angle, turns: recipe.turns, flipH: recipe.flipH, flipV: recipe.flipV } : recipe),
    [cropping, recipe],
  );
  const frame = turnedSize(original.width, original.height, recipe.turns);
  const drawnSize = cropping ? frame : outputSize(recipe, original.width, original.height);
  const margin = cropping ? 20 : 8;
  const fit = Math.min((stage.width - margin * 2) / drawnSize.width, (stage.height - margin * 2) / drawnSize.height);
  const display: Size = { width: Math.max(1, Math.floor(drawnSize.width * fit)), height: Math.max(1, Math.floor(drawnSize.height * fit)) };
  const ready = stage.width > 0 && stage.height > 0;

  const { picture, drawProblem } = useMemo(() => {
    if (!ready) return { picture: null, drawProblem: null };
    try {
      engine.setMattes(mattes);
      engine.setLensProfile(lensProfile);
      return { picture: engine.picture(recipe, geometry, display, before, SURROUND, density, before ? -1 : overlayIndex), drawProblem: null };
    } catch (err) {
      return { picture: null, drawProblem: err instanceof Error ? err.message : 'This phone could not draw the photo.' };
    }
    // display is derived from these.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, recipe, geometry, display.width, display.height, before, density, ready, mattes, overlayIndex, lensProfile]);

  useEffect(() => {
    if (tab === 'light' && !holdHintShown) {
      holdHintShown = true;
      say('Hold the photo: the original');
    }
  }, [tab, say]);

  // ---- undo, redo ----
  const undo = () => {
    commit();
    history.undo();
  };
  const redo = () => {
    commit();
    history.redo();
  };

  // ---- a crop carried in from elsewhere, made to fit this photo ----
  const fitted = useCallback(
    (next: Recipe): Recipe => {
      const now = historyRef.current.recipe;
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
    [original],
  );

  // ---- presets ----
  const presets = usePhotoPresets();
  const [applied, setApplied] = useState<{ preset: Preset; base: Recipe; result: Recipe } | null>(null);
  const [amount, setAmount] = useState(100);
  const appliedNow = applied && sameRecipe(history.recipe, applied.result) ? applied : null;
  const presetBase = appliedNow ? appliedNow.base : history.recipe;
  const applyOne = (preset: Preset) => {
    commit();
    const result = fitted(applyPreset(presetBase, preset.settings, { ...APPLY_DEFAULTS, size: original }));
    history.commit(result, `Preset ${preset.name}`);
    setApplied({ preset, base: presetBase, result });
    setAmount(100);
    recentPresets = [preset.id, ...recentPresets.filter((id) => id !== preset.id)].slice(0, 9);
  };
  const onAmountDraft = (value: number) => {
    setAmount(value);
    if (appliedNow) setDraft(fitted(applyPreset(appliedNow.base, appliedNow.preset.settings, { ...APPLY_DEFAULTS, amount: value / 100, size: original })));
  };
  const onAmountCommit = () => {
    const pending = draftRef.current;
    if (!appliedNow || !pending) return;
    history.commit(pending, `${appliedNow.preset.name} ${Math.round(amount)}%`);
    setApplied({ ...appliedNow, result: pending });
    setDraft(null);
  };
  const thumb = useCallback(
    (preset: Preset, width: number, height: number): Thumb | null => {
      try {
        const look = fitted(applyPreset(presetBase, preset.settings, { ...APPLY_DEFAULTS, size: original }));
        const size = outputSize(look, original.width, original.height);
        const scale = Math.max(width / size.width, height / size.height);
        const view = { width: Math.ceil(size.width * scale), height: Math.ceil(size.height * scale) };
        return { picture: engine.picture(look, look, view, false, SURROUND, density), ...view };
      } catch {
        return null;
      }
    },
    [engine, fitted, presetBase, original, density],
  );
  // ---- profile ----
  const profileThumb = useCallback(
    (look: LookSpec, width: number, height: number): Thumb | null => {
      try {
        const drawn = { ...history.recipe, crs: withLook(history.recipe.crs, look, false) };
        const size = outputSize(drawn, original.width, original.height);
        const scale = Math.max(width / size.width, height / size.height);
        const view = { width: Math.ceil(size.width * scale), height: Math.ceil(size.height * scale) };
        return { picture: engine.picture(drawn, drawn, view, false, SURROUND, density), ...view };
      } catch {
        return null;
      }
    },
    [engine, history.recipe, original, density],
  );
  const chooseProfile = (look: LookSpec) => {
    commit();
    const now = history.recipe;
    const next = { ...now, crs: withLook(now.crs, look, false) };
    if (JSON.stringify(next.crs) !== JSON.stringify(now.crs)) history.commit(next, `Profile ${phoneLabel(look)}`);
  };
  const [presetSheet, setPresetSheet] = useState(false);
  const savePreset = async (name: string, parts: Parameters<typeof settingsFrom>[1]) => {
    const settings = settingsFrom(history.recipe, parts);
    // As on the computer, a preset carries lens corrections only when asked, and the phone doesn't ask.
    for (const key of Object.keys(settings.crs)) if (key.startsWith('LensProfile')) delete settings.crs[key];
    const made = await presets.create({ name, group: 'Yours', settings: settings as unknown as Record<string, unknown> });
    recentPresets = [made.id, ...recentPresets].slice(0, 9);
    say(`Saved “${made.name}” to your presets`);
  };

  // ---- light ----
  const auto = () => {
    const now = historyRef.current.recipe;
    const plain = { ...freshRecipe(), crop: now.crop, angle: now.angle, turns: now.turns, flipH: now.flipH, flipV: now.flipV };
    const counted = engine.histogram(plain);
    if (!counted) return;
    change({ ...now, ...autoLight(counted) }, 'Auto');
  };

  // ---- colour ----
  const [colourMode, setColourMode] = useState<ColourMode>('balance');
  const [picking, setPicking] = useState(false);
  const [mixerColour, setMixerColour] = useState<MixerColour>('Orange');
  const autoBalance = useMemo(() => {
    const average = engine.averageColour();
    return average ? neutralBalance(average) : { temp: 0, tint: 0 };
  }, [engine]);
  const balance: 'shot' | 'auto' | 'custom' =
    recipe.temp === 0 && recipe.tint === 0 ? 'shot' : recipe.temp === autoBalance.temp && recipe.tint === autoBalance.tint ? 'auto' : 'custom';
  const onBalance = (choice: 'shot' | 'auto') => {
    const now = historyRef.current.recipe;
    if (choice === 'shot') change({ ...now, temp: 0, tint: 0 }, 'White balance As shot');
    else change({ ...now, ...autoBalance }, 'White balance Auto');
  };
  useEffect(() => {
    if (tab !== 'colour' || colourMode !== 'balance') setPicking(false);
  }, [tab, colourMode]);
  useEffect(() => {
    if (picking) say('Tap something that should be grey or white', 4000);
  }, [picking, say]);

  // ---- crop ----
  const angleStart = useRef<CropRect | null>(null);
  const onAngleDraft = (angle: number) => {
    const base = current();
    angleStart.current ??= base.crop;
    const size = turnedSize(original.width, original.height, base.turns);
    setDraft({ ...base, angle, crop: fitCrop(angleStart.current, angle, size.width, size.height) });
  };
  const onAngleCommit = () => {
    angleStart.current = null;
    commit('Straighten');
  };
  const onAspect = (aspect: CropAspect) => {
    const now = historyRef.current.recipe;
    const crop = aspect === 'free' ? now.crop : cropForAspect(aspect, now.angle, original.width, original.height, now.turns);
    change({ ...now, aspect, crop }, `Shape ${aspect === 'free' ? 'Free' : aspect === 'original' ? 'Original' : aspect}`);
  };
  const onSwap = () => {
    const now = historyRef.current.recipe;
    if (now.aspect === 'free' || now.aspect === '1:1') return;
    const size = turnedSize(original.width, original.height, now.turns);
    const cropTall = now.crop.h * size.height > now.crop.w * size.width;
    const frameTall = size.height > size.width;
    change({ ...now, crop: cropForAspect(now.aspect, now.angle, original.width, original.height, now.turns, cropTall === frameTall) }, 'Swap sides');
  };
  const onTurn = () => {
    const now = historyRef.current.recipe;
    const turns = ((now.turns + 1) % 4) as QuarterTurns;
    const size = turnedSize(original.width, original.height, turns);
    change({ ...now, turns, crop: fitCrop(turnCrop(now.crop), now.angle, size.width, size.height) }, 'Turn');
  };
  const onFlip = () => {
    const now = historyRef.current.recipe;
    // Mirrored, a picture levelled one way needs levelling the other.
    change({ ...now, flipH: !now.flipH, angle: -now.angle, crop: flipCrop(now.crop, true) }, 'Flip');
  };
  const onResetCrop = () => {
    const now = historyRef.current.recipe;
    change({ ...now, crop: { ...FULL_CROP }, aspect: 'original', angle: 0, turns: 0, flipH: false, flipV: false }, 'Reset crop');
  };
  const onAutoStraighten = () => {
    const now = historyRef.current.recipe;
    const angle = engine.straightenAngle(now);
    if (angle === null) {
      say('No horizon or upright lines to level by in this photo');
      return;
    }
    if (angle === now.angle) {
      say('It’s level already');
      return;
    }
    const size = turnedSize(original.width, original.height, now.turns);
    change({ ...now, angle, crop: fitCrop(now.crop, angle, size.width, size.height) }, 'Auto straighten');
  };
  const cropUntouched =
    recipe.angle === 0 && recipe.turns === 0 && !recipe.flipH && !recipe.flipV && recipe.aspect === 'original' && sameCrop(recipe.crop, FULL_CROP);
  const cropTall = recipe.crop.h * frame.height > recipe.crop.w * frame.width;
  const cropRatio = recipe.aspect === 'free' ? null : (recipe.crop.w * frame.width) / Math.max(1e-6, recipe.crop.h * frame.height);

  // ---- masks ----
  // Opening the tab chooses the first mask, as the board shows one chosen.
  useEffect(() => {
    if (!masksTab) {
      setCreating(null);
      return;
    }
    if (!maskSel.mask && historyRef.current.recipe.masks.length) setMaskSel({ mask: historyRef.current.recipe.masks[0].id, part: null });
    // Only when the tab opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [masksTab]);

  /** A part made or moved on the photo: into the mask being made, or the chosen one. */
  const placePart = (part: MaskPart, phase: 'draft' | 'commit') => {
    const now = historyRef.current.recipe;
    const target = creating ? (creating.mask ?? creating.newId) : maskSel.mask;
    if (!target) return;
    const exists = now.masks.some((mask) => mask.id === target);
    const masks: Mask[] = exists
      ? now.masks.map((mask) =>
          mask.id !== target
            ? mask
            : {
                ...mask,
                parts: mask.parts.some((p) => p.id === part.id) ? mask.parts.map((p) => (p.id === part.id ? part : p)) : [...mask.parts, part].slice(0, MAX_PARTS),
              },
        )
      : [...now.masks, { id: target, name: creating?.name ?? 'Mask', parts: [part], invert: false, amount: 100, off: false, adjust: {} }];
    const next = { ...now, masks };
    if (phase === 'draft') {
      setDraft(next);
      return;
    }
    setDraft(null);
    if (recipeBytes(next) > MAX_RECIPE_BYTES) {
      say('This photo’s masks are as detailed as an edit can be. Erase a brush, or use a gradient instead.', 5000);
      return;
    }
    historyRef.current.commit(next, exists ? undefined : `Add ${creating?.name ?? 'mask'}`);
    setMaskSel({ mask: target, part: part.id });
    setCreating(null);
  };

  /** A tap on the photo for a colour or brightness range. */
  const pickRange = (u: number, v: number) => {
    const linear = engine.sourceColour(historyRef.current.recipe, geometry, u, v);
    if (!linear) return;
    const srgb = linear.map((c) => Number((c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055).toFixed(3))) as [number, number, number];
    const mode: PartMode = creating?.mode ?? 'add';
    const kind = creating ? creating.kind : selectedPart?.kind;
    if (kind === 'colour') {
      placePart(
        !creating && selectedPart?.kind === 'colour'
          ? { ...selectedPart, samples: [...selectedPart.samples, srgb].slice(-MAX_SAMPLES) }
          : { id: newId(), kind: 'colour', mode, samples: [srgb], refine: 50 },
        'commit',
      );
    } else if (kind === 'brightness') {
      const y = Math.round((0.2126 * srgb[0] + 0.7152 * srgb[1] + 0.0722 * srgb[2]) * 100);
      placePart(
        !creating && selectedPart?.kind === 'brightness'
          ? { ...selectedPart, lo: Math.max(0, y - 15), hi: Math.min(100, y + 15) }
          : { id: newId(), kind: 'brightness', mode, lo: Math.max(0, y - 15), hi: Math.min(100, y + 15), smooth: 30 },
        'commit',
      );
    }
    void Haptics.selectionAsync();
  };

  /** Starts making a part: a new mask, or one more part of `target`. Found ones go straight in. */
  const startPart = (kind: PartKind, mode: PartMode, target: string | null) => {
    commit();
    const now = historyRef.current.recipe;
    if (!target && now.masks.length >= MAX_MASKS) {
      say('A photo can have 8 masks. Delete one to add another.');
      return;
    }
    if (isDetectedKind(kind)) {
      // An object is boxed on the computer, which finds it; the phone can't.
      if (kind === 'object') return;
      const part = { id: newId(), kind, mode } as MaskPart;
      const id = target ?? newId();
      const masks: Mask[] = target
        ? now.masks.map((mask) => (mask.id === target ? { ...mask, parts: [...mask.parts, part].slice(0, MAX_PARTS) } : mask))
        : [...now.masks, { id, name: maskName(now.masks, kind), parts: [part], invert: false, amount: 100, off: false, adjust: {} }];
      change({ ...now, masks }, target ? undefined : `Add ${maskName(now.masks, kind)}`);
      setCreating(null);
      setMaskSel({ mask: id, part: part.id });
      return;
    }
    setCreating({ kind, mode, mask: target, newId: newId(), name: maskName(now.masks, kind) });
    if (!target) setMaskSel({ mask: null, part: null });
  };

  const draftMask = (mask: Mask) => {
    const base = current();
    setDraft({ ...base, masks: base.masks.map((m) => (m.id === mask.id ? mask : m)) });
  };
  const onMaskAdjust = (key: LocalKey, value: number) => {
    const mask = current().masks.find((m) => m.id === maskSel.mask);
    if (!mask) return;
    const adjust = { ...mask.adjust, [key]: value };
    if (value === 0) delete adjust[key];
    draftMask({ ...mask, adjust });
  };
  const onPartDraft = (part: MaskPart) => {
    const mask = current().masks.find((m) => m.id === maskSel.mask);
    if (mask) draftMask({ ...mask, parts: mask.parts.map((p) => (p.id === part.id ? part : p)) });
  };
  const changeMask = (mask: Mask, label: string) => {
    const now = historyRef.current.recipe;
    change({ ...now, masks: now.masks.map((m) => (m.id === mask.id ? mask : m)) }, label);
  };
  const deletePart = () => {
    const now = historyRef.current.recipe;
    const mask = now.masks.find((m) => m.id === maskSel.mask);
    if (!mask || !selectedPart || mask.parts.length < 2) return;
    change({ ...now, masks: now.masks.map((m) => (m.id === mask.id ? { ...m, parts: m.parts.filter((p) => p.id !== selectedPart.id) } : m)) }, `Remove part of ${mask.name}`);
    setMaskSel({ mask: mask.id, part: null });
  };
  const deleteMask = () => {
    const now = historyRef.current.recipe;
    const at = now.masks.findIndex((m) => m.id === maskSel.mask);
    if (at < 0) return;
    const name = now.masks[at].name;
    const masks = now.masks.filter((_, i) => i !== at);
    change({ ...now, masks }, `Delete ${name}`);
    const next = masks[Math.min(at, masks.length - 1)];
    setMaskSel({ mask: next?.id ?? null, part: null });
    say(`Deleted ${name}. Undo brings it back.`);
  };
  const maskHint = masksTab ? (creating ? MAKING_HINTS[creating.kind] : partHint(selectedPart)) : null;
  const addTarget = addSheet?.target ? (history.recipe.masks.find((m) => m.id === addSheet.target) ?? null) : null;

  // ---- touching the photo ----
  const latest = useRef({ tab, picking, colourMode, recipe, geometry, display });
  latest.current = { tab, picking, colourMode, recipe, geometry, display };
  const mixerDrag = useRef<{ label: string; names: { name: string; weight: number; start: number }[] } | null>(null);

  const colourAt = (x: number, y: number) => {
    const { recipe: now, geometry: shown, display: size } = latest.current;
    return engine.sourceColour(now, shown, x / size.width, y / size.height);
  };
  const pickBalance = (x: number, y: number) => {
    const colour = colourAt(x, y);
    if (!colour) return;
    const { temp, tint } = neutralBalance(colour);
    change({ ...historyRef.current.recipe, temp, tint }, 'White balance picker');
    setPicking(false);
    void Haptics.selectionAsync();
  };
  const startMixerDrag = (x: number, y: number) => {
    const colour = colourAt(x, y);
    mixerDrag.current = null;
    if (!colour) return;
    const now = historyRef.current.recipe;
    const gains = whiteBalanceGains(now.temp, now.tint);
    const bands = mixerBands([colour[0] * gains[0], colour[1] * gains[1], colour[2] * gains[2]]);
    if (!bands.length) {
      say('That spot is grey: no colour to change. Try one with some colour in it.');
      return;
    }
    const top = bands.reduce((a, b) => (b.weight > a.weight ? b : a));
    setMixerColour(top.colour);
    const prefix = now.mono ? 'GrayMixer' : 'LuminanceAdjustment';
    mixerDrag.current = {
      label: `Mixer ${now.mono ? 'B&W mix' : 'luminance'} · ${bands.map((band) => band.colour).join(' and ')}`,
      names: bands.map((band) => ({ name: `${prefix}${band.colour}`, weight: band.weight / top.weight, start: crsNumber(now.crs, `${prefix}${band.colour}`) })),
    };
    void Haptics.selectionAsync();
  };
  const moveMixerDrag = (dy: number) => {
    const drag = mixerDrag.current;
    if (!drag) return;
    // 200 points of travel is the whole of one side of a slider.
    const moved = -dy / 2;
    const part: CrsPatch = {};
    for (const { name, weight, start } of drag.names) {
      const spec = crsSpec(name);
      if (!spec) continue;
      part[name] = Math.max(spec.min, Math.min(spec.max, Math.round(start + moved * weight)));
    }
    patchCrs(part);
  };
  const endMixerDrag = () => {
    const drag = mixerDrag.current;
    mixerDrag.current = null;
    if (drag) commit(drag.label);
  };

  const touchRef = useRef({ pickBalance, startMixerDrag, moveMixerDrag, endMixerDrag });
  touchRef.current = { pickBalance, startMixerDrag, moveMixerDrag, endMixerDrag };
  const photoGesture = useMemo(() => {
    const hold = Gesture.LongPress()
      .runOnJS(true)
      .minDuration(180)
      .maxDistance(12)
      .onStart(() => setBefore(true))
      .onFinalize(() => setBefore(false));
    if (tab === 'colour' && colourMode === 'balance' && picking) {
      const tap = Gesture.Tap()
        .runOnJS(true)
        .onEnd((event, success) => {
          if (success) touchRef.current.pickBalance(event.x, event.y);
        });
      return Gesture.Exclusive(tap, hold);
    }
    if (tab === 'colour' && colourMode === 'mixer') {
      const drag = Gesture.Pan()
        .runOnJS(true)
        .activeOffsetY([-8, 8])
        .onStart((event) => touchRef.current.startMixerDrag(event.x, event.y))
        .onUpdate((event) => touchRef.current.moveMixerDrag(event.translationY))
        .onEnd(() => touchRef.current.endMixerDrag());
      return Gesture.Race(drag, hold);
    }
    return hold;
  }, [tab, colourMode, picking]);

  // ---- saving a copy ----
  const [saveSheet, setSaveSheet] = useState(false);
  const [progress, setProgress] = useState<SaveProgress | null>(null);
  const [saveProblem, setSaveProblem] = useState<string | null>(null);
  const savedSize = useMemo(() => {
    const size = outputSize(history.recipe, original.width, original.height);
    const factor = Math.min(1, MAX_SAVE_EDGE / Math.max(size.width, size.height));
    return { width: Math.round(size.width * factor), height: Math.round(size.height * factor) };
  }, [history.recipe, original]);
  const openSave = () => {
    commit();
    if (missing.length) {
      Alert.alert(
        photoMattes.loading ? 'One moment' : 'Open it on the computer first',
        photoMattes.loading
          ? `Still getting the ${missing.join(' and ')} the computer found for this photo. Try again in a moment.`
          : `This edit has a ${missing.join(' and ')} mask the computer hasn’t found for this photo yet. Open the photo in the editor on the computer once, then save here.`,
      );
      return;
    }
    setSaveProblem(null);
    setSaveSheet(true);
  };
  const saveCopy = async (where: SaveWhere) => {
    const source = file.downloadUrl ?? file.url;
    if (!source) {
      setSaveProblem('This photo’s original isn’t available.');
      return;
    }
    if (where === 'phone' && !(await canSaveToPhotos('the edited photo'))) return;
    const toSave = historyRef.current.recipe;
    const folder = `${FileSystem.cacheDirectory}photo-edit-${Date.now()}/`;
    const stem = file.originalName.replace(/\.[^.]+$/, '') || 'photo';
    const name = `${stem}-edit.jpg`;
    const target = `${folder}${name}`;
    let keepFolder = false;
    setSaveProblem(null);
    try {
      await FileSystem.makeDirectoryAsync(folder, { intermediates: true });
      setProgress({ label: 'Getting the original', share: 0 });
      const originalPath = `${folder}original`;
      await downloadOriginal(source, originalPath, {
        sizeBytes: file.sizeBytes,
        split: true,
        onProgress: (share) => setProgress({ label: 'Getting the original', share }),
      });
      const bytes = await new File(originalPath).bytes();
      setProgress({ label: 'Drawing', share: 0 });
      // Let the label paint before the drawing takes the thread.
      await new Promise((resolve) => setTimeout(resolve, 30));
      const decoded = decode(bytes);
      if (!decoded) throw new Error('This phone could not read the original file.');
      const full = uprightOriginal(decoded, bytes, preview);
      engine.setMattes(mattes);
      engine.setLensProfile(lensProfile);
      const made = await engine.saveJpeg(full, toSave, 95, (share) => setProgress({ label: 'Drawing', share }));
      const details = cameraDetails(bytes, made.width, made.height);
      const jpeg = details ? withCameraDetails(made.bytes, details) : made.bytes;
      await FileSystem.deleteAsync(originalPath, { idempotent: true }).catch(() => {});
      const out = new File(target);
      out.write(jpeg);
      if (where === 'album') {
        keepFolder = true;
        enqueue([{ uri: target, name, mimeType: 'image/jpeg', sizeBytes: jpeg.length, albumId }]);
        say(`Adding ${name} to ${albumName ?? 'the album'}`);
      } else {
        await MediaLibrary.saveToLibraryAsync(target);
        say('Saved to Photos');
      }
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setSaveSheet(false);
    } catch (err) {
      setSaveProblem(`Couldn’t save the edited photo. ${err instanceof Error && err.message ? err.message : 'Check your connection and try again.'}`);
    } finally {
      // The upload reads the file later; it lives in the cache until then.
      if (!keepFolder) await FileSystem.deleteAsync(folder, { idempotent: true }).catch(() => {});
      setProgress(null);
    }
  };

  // ---- the screen ----
  const panel = (() => {
    switch (tab) {
      case 'presets':
        return (
          <PresetsPanel
            presets={presets.presets}
            recent={recentPresets}
            selectedId={appliedNow?.preset.id ?? null}
            amount={amount}
            onApply={applyOne}
            onAmountDraft={onAmountDraft}
            onAmountCommit={onAmountCommit}
            onSaveAsPreset={() => {
              commit();
              setPresetSheet(true);
            }}
            thumb={thumb}
            loading={presets.loading}
          />
        );
      case 'light':
        return (
          <>
            <ProfileRow edit={edit} thumb={profileThumb} onChoose={chooseProfile} />
            <LightPanel edit={edit} onAuto={auto} />
          </>
        );
      case 'colour':
        return (
          <ColourPanel
            edit={edit}
            mode={colourMode}
            onMode={setColourMode}
            balance={balance}
            onBalance={onBalance}
            picking={picking}
            onPicking={setPicking}
            mixerColour={mixerColour}
            onMixerColour={setMixerColour}
          />
        );
      case 'effects':
        return <EffectsPanel edit={edit} lens={{ lookup: lensLookup, failed: lensFailed }} />;
      case 'crop':
        return (
          <CropPanel
            aspect={recipe.aspect}
            tall={cropTall}
            angle={recipe.angle}
            onAspect={onAspect}
            onSwap={onSwap}
            onAngleDraft={onAngleDraft}
            onAngleCommit={onAngleCommit}
            onAuto={onAutoStraighten}
            onTurn={onTurn}
            onFlip={onFlip}
            onReset={onResetCrop}
            untouched={cropUntouched}
          />
        );
      case 'masks':
        return (
          <MasksPanel
            masks={recipe.masks}
            mask={creating ? null : selectedMask}
            part={creating ? null : selectedPart}
            creating={creating}
            overlay={overlayOn}
            brush={brush}
            missing={missing}
            mattesLoading={photoMattes.loading}
            mattesFailed={photoMattes.failed}
            onRetryMattes={photoMattes.retry}
            onOverlay={setOverlayOn}
            onChoose={(id) => {
              commit();
              setCreating(null);
              setMaskSel({ mask: id, part: null });
            }}
            onChoosePart={(id) => setMaskSel((now) => ({ ...now, part: id }))}
            onAdd={(mode, target) => {
              commit();
              setAddSheet({ mode, target });
            }}
            onCancel={() => setCreating(null)}
            onBrush={setBrush}
            onAdjustDraft={onMaskAdjust}
            onPartDraft={onPartDraft}
            onMaskDraft={draftMask}
            onCommit={(label) => commit(label)}
            onChange={changeMask}
            onDeletePart={deletePart}
            onDeleteMask={deleteMask}
          />
        );
    }
  })();

  return (
    <View style={{ flex: 1, backgroundColor: EDITOR.background }}>
      <SafeAreaView edges={['top']}>
        <View style={{ flexDirection: 'row', alignItems: 'center', paddingLeft: 8, paddingRight: 12, height: 52, gap: 2 }}>
          <IconButton icon={XIcon} label="Close the editor (your edits are kept)" onPress={() => router.back()} size={24} />
          <View style={{ flex: 1, alignItems: 'center' }}>
            {keepFailed && (
              <Pressable onPress={retryKeep} accessibilityRole="button" accessibilityLabel="The edit wasn’t kept. Try again">
                <Text style={{ color: EDITOR.danger, fontSize: 13, fontWeight: '600' }}>Not kept · Try again</Text>
              </Pressable>
            )}
          </View>
          <IconButton icon={Undo2Icon} label="Undo" onPress={undo} disabled={!history.canUndo && !draft} />
          <IconButton icon={Redo2Icon} label="Redo" onPress={redo} disabled={!history.canRedo} />
          <Pressable
            onPress={openSave}
            accessibilityRole="button"
            accessibilityLabel="Save the edited photo"
            style={({ pressed }) => ({
              marginLeft: 6,
              height: 34,
              paddingHorizontal: 16,
              borderRadius: 999,
              backgroundColor: EDITOR.fill,
              justifyContent: 'center',
              opacity: pressed ? 0.8 : 1,
            })}
          >
            <Text style={{ color: EDITOR.text, fontSize: 14, fontWeight: '700' }}>Save</Text>
          </Pressable>
        </View>
      </SafeAreaView>

      <View style={{ flex: 1 }} onLayout={(event) => setStage({ width: event.nativeEvent.layout.width, height: event.nativeEvent.layout.height })}>
        {ready && (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
            <GestureDetector gesture={photoGesture}>
              <View
                accessible
                accessibilityRole="image"
                accessibilityLabel={before ? 'The photo as it was' : `The photo being edited: ${file.originalName}`}
                accessibilityHint="Hold to see the original"
                style={{ width: display.width, height: display.height }}
              >
                {picture && (
                  <Canvas style={{ width: display.width, height: display.height }} pointerEvents="none">
                    <Picture picture={picture} />
                  </Canvas>
                )}
                {masksTab && !before && (
                  <MaskOverlay
                    geometry={geometry}
                    crs={recipe.crs}
                    lens={drawnLens}
                    original={original}
                    display={display}
                    part={creating ? null : selectedPart}
                    creating={creating}
                    brush={brush}
                    onShape={placePart}
                    onPick={pickRange}
                  />
                )}
                {cropping && !before && (
                  <CropOverlay
                    crop={recipe.crop}
                    size={display}
                    frame={frame}
                    angle={recipe.angle}
                    ratio={cropRatio}
                    onDraft={(crop) => setDraft({ ...current(), crop })}
                    onCommit={() => commit('Crop')}
                  />
                )}
              </View>
            </GestureDetector>
          </View>
        )}
        {(hint || before || drawProblem || maskHint) && (
          <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, bottom: 10, alignItems: 'center' }}>
            <View style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, backgroundColor: 'rgba(0,0,0,0.6)', maxWidth: '90%' }}>
              <Text style={{ color: drawProblem ? EDITOR.danger : '#FFFFFF', fontSize: 12, fontWeight: '600', textAlign: 'center' }}>
                {drawProblem ?? (before ? 'Original' : (hint ?? maskHint))}
              </Text>
            </View>
          </View>
        )}
      </View>

      <View style={{ height: PANEL_HEIGHT, backgroundColor: EDITOR.panel, borderTopLeftRadius: 20, borderTopRightRadius: 20, overflow: 'hidden' }}>
        <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 4, paddingBottom: 20 }} keyboardShouldPersistTaps="handled">
          {panel}
        </ScrollView>
      </View>

      <View
        accessibilityRole="tablist"
        accessibilityLabel="Edit tools"
        style={{ flexDirection: 'row', paddingHorizontal: 6, paddingBottom: insets.bottom, backgroundColor: EDITOR.panel, borderTopWidth: 1, borderTopColor: EDITOR.line }}
      >
        {TABS.map(({ key, label, icon: Icon }) => {
          const on = key === tab;
          return (
            <Pressable
              key={key}
              onPress={() => {
                commit();
                setTab(key);
              }}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              style={{ flex: 1, height: TAB_BAR, alignItems: 'center', justifyContent: 'center', gap: 4 }}
            >
              <Icon size={22} color={on ? EDITOR.accent : 'rgba(255,255,255,0.6)'} />
              <Text style={{ fontSize: 11, fontWeight: on ? '700' : '500', color: on ? EDITOR.text : EDITOR.muted }}>{label}</Text>
            </Pressable>
          );
        })}
      </View>

      <AddMaskSheet
        visible={addSheet !== null}
        mode={addSheet?.mode ?? 'add'}
        target={addTarget}
        found={{ subject: !!mattes.subject, sky: !!mattes.sky, people: !!mattes.person }}
        onClose={() => setAddSheet(null)}
        onPick={(kind) => {
          const asked = addSheet;
          setAddSheet(null);
          if (asked) startPart(kind, asked.mode, asked.target);
        }}
      />
      <SavePresetSheet visible={presetSheet} recipe={history.recipe} onClose={() => setPresetSheet(false)} onSave={savePreset} />
      <SavePhotoSheet
        visible={saveSheet}
        albumName={albumName}
        canAddToAlbum={file.capabilities.manage}
        size={savedSize}
        progress={progress}
        problem={saveProblem}
        onClose={() => setSaveSheet(false)}
        onSave={(where) => void saveCopy(where)}
      />
    </View>
  );
}

function sameCrop(a: CropRect, b: CropRect): boolean {
  return Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6 && Math.abs(a.w - b.w) < 1e-6 && Math.abs(a.h - b.h) < 1e-6;
}
