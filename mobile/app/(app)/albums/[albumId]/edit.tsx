/**
 * The photo editor on phones (Phase 6a, boards 185–192; masks, 6b, 193–194;
 * round 2, boards 210–217: the photo first, tools along the bottom, tips on
 * every slider, ⋯ for compare, copy and paste, and presets as Lightroom has
 * them: tap to try, ✓ to keep, groups, and presets brought in from Files).
 *
 * The same recipe as the computer's editor, drawn by the same develop
 * pipeline in a Skia shader (src/lib/photo-edit/skia-shader.ts): an edit
 * made on either opens on the other as it was left. The photograph on screen
 * is the 2048 display copy; the original is fetched only to save a copy.
 *
 * Edits are kept as they are made (a moment after each change), so X closes
 * without asking. Save makes a JPEG: a new photo in the album, or one in the
 * phone's Photos.
 *
 * Offline (round 2, boards 218–220): the editor opens on any photo the phone
 * has kept or shown (offline/editor-source), edits are kept on the phone and
 * sent when there is a connection (offline/edits-outbox), and a save waits for
 * one (offline/pending-saves).
 */
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Alert, PixelRatio, Text, View } from 'react-native';
import { useConfirm } from '@/components/ConfirmSheet';
import { LightStatusBar } from '@/components/LightStatusBar';
import { Pressable } from '@/components/pressable';
import { goBackOr } from '@/components/ScreenHeader';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLocalSearchParams } from 'expo-router';
import { Gesture, GestureDetector, ScrollView } from 'react-native-gesture-handler';
import * as FileSystem from 'expo-file-system/legacy';
import { File } from 'expo-file-system';
import * as MediaLibrary from 'expo-media-library';
import * as Haptics from 'expo-haptics';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as DocumentPicker from 'expo-document-picker';
import { Canvas, Group, Picture, Skia, type SkImage } from '@shopify/react-native-skia';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import {
  ApertureIcon,
  BandageIcon,
  BlendIcon,
  CheckIcon,
  ChevronUpIcon,
  CloudOffIcon,
  CropIcon,
  DropletIcon,
  EllipsisIcon,
  FocusIcon,
  Grid3x3Icon,
  Redo2Icon,
  SparklesIcon,
  SunIcon,
  SwatchBookIcon,
  Undo2Icon,
  WandSparklesIcon,
  XIcon,
  type LucideIcon,
} from 'lucide-react-native';
import { photoEditsApi } from '@/src/api/endpoints/photoEdits';
import { useUploadActions } from '@/src/providers/UploadProvider';
import { canSaveToPhotos } from '@/src/lib/photo-permission';
import { useOffline } from '@/src/hooks/useOffline';
import { photoForEditor, type EditorPhoto } from '@/src/lib/photo-edit/editor-handoff';
import { flushEditsOutbox, keepEdit, useEditsOutbox, waitingEdit } from '@/src/lib/photo-edit/offline/edits-outbox';
import { loadEditorCopy, loadEditorEdit, type OpenedEdit } from '@/src/lib/photo-edit/offline/editor-source';
import { decodePhoto, drawSavedJpeg, uprightSize } from '@/src/lib/photo-edit/offline/draw-save';
import { queueSave } from '@/src/lib/photo-edit/offline/pending-saves';
import { assetIdOf, isPhoneKey, phoneOriginalBytes } from '@/src/lib/photo-edit/phone/phone-photos';
import { isShootKey, shootFinding, useComputerShoots } from '@/src/lib/photo-edit/offline/computer-shoots';
import { keepPhoneEdit } from '@/src/lib/photo-edit/phone/phone-marks';
import { drawPhonePhoto } from '@/src/lib/photo-edit/phone/phone-export';
import { ExportSheet } from '@/components/photo-edit/export-sheet';
import { PhotoEngine, MAX_SAVE_EDGE, type DrawExtras, type Size } from '@/src/lib/photo-edit/skia-engine';
import { fallbackSource, makeSpot, MAX_SPOTS, searchBox, sourcesIn, SPOT_DEFAULTS, type Spot, type SpotKind } from '@/src/lib/photo-edit/spots';
import { fillScale, findUpright, UPRIGHT_EDGE, type UprightMode } from '@/src/lib/photo-edit/upright';
import { uprightOn, withoutUpright, withUpright } from '@/src/lib/photo-edit/upright-done';
import { setUprightNotes, useUprightNotes } from '@/src/lib/photo-edit/upright-notes';
import { DownloadStopped } from '@/src/lib/download-parts';
import { mattesFor, missingMattes } from '@/src/lib/photo-edit/skia-masks';
import { rememberFound, usePhotoMattes } from '@/src/lib/photo-edit/use-photo-mattes';
import { findOnPhonePhoto } from '@/src/lib/photo-edit/phone/phone-mattes';
import {
  BRUSH_DEFAULTS,
  MAX_MASKS,
  MAX_PARTS,
  MAX_SAMPLES,
  isDetected,
  isDetectedKind,
  maskName,
  matteKeys,
  newId,
  type DetectedKind,
  type LocalKey,
  type Mask,
  type MaskPart,
  type PartKind,
  type PartMode,
} from '@/src/lib/photo-edit/masks';
import { recordElsewhere, useEditHistory, type HistoryStore } from '@/src/lib/photo-edit/use-edit-history';
import { OWN_GROUP, usePhotoPresets } from '@/src/lib/photo-edit/use-photo-presets';
import { ownGroupNames, presetGroups } from '@/src/lib/photo-edit/preset-groups';
import { setEditorPrefs, useEditorPrefs } from '@/src/lib/photo-edit/editor-prefs';
import { copyEdits, pasted, useEditClip } from '@/src/lib/photo-edit/edit-clipboard';
import { readPresetFiles, type ImportFailure } from '@/src/lib/photo-edit/lightroom';
import { ensureTextDecoder } from '@/src/lib/photo-edit/text-decoder';
import { autoLight } from '@/src/lib/photo-edit/auto';
import { readCameraDetails } from '@/src/lib/photo-edit/exif';
import { lensWarp, lookupLens, type CameraDetails, type LensLookup, type LensTable } from '@/src/lib/photo-edit/lens';
import { loadLensTable, originalHead } from '@/src/lib/photo-edit/lens-table';
import { crsNumber, crsSpec, crsStart, type MixerColour } from '@/src/lib/photo-edit/crs';
import { mixerBands, neutralBalance, whiteBalanceGains } from '@/src/lib/photo-edit/develop';
import { cropForAspect, fitCrop, flipCrop, outputSize, turnCrop, turnedSize, warpFrom, type Geometry } from '@/src/lib/photo-edit/geometry';
import { APPLY_DEFAULTS, applyPreset, changedGroups, settingsFrom, type GroupKey, type Preset } from '@/src/lib/photo-edit/presets';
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
import { DarkButton } from '@/components/photo-edit/bits';
import { EDITOR } from '@/components/photo-edit/theme';
import type { CrsPatch, EditApi } from '@/components/photo-edit/edit-api';
import { ColourPanel, EffectsPanel, LightPanel, type ColourMode } from '@/components/photo-edit/panels';
import { DetailPanel, GeometryPanel, OpticsPanel, RemovePanel, type RemoveBrush } from '@/components/photo-edit/pro-panels';
import { SpotOverlay } from '@/components/photo-edit/spot-overlay';
import { HistogramCard } from '@/components/photo-edit/histogram-card';
import { CopySheet, HistorySheet, type VersionsUi } from '@/components/photo-edit/pro-sheets';
import { MASK_NAME_MAX, MaskMenuSheet, type MaskMenuAction } from '@/components/photo-edit/mask-menu';
import type { PhotoEditVersion } from '@/src/api/endpoints/photoEdits';
import { CropOverlay, CropPanel } from '@/components/photo-edit/crop';
import { PRESETS_PANEL_HEIGHT, PresetsPanel, type Thumb } from '@/components/photo-edit/presets-panel';
import { GroupsSheet, MoveSheet, NewPresetSheet, PRESET_NAME_MAX, PresetMenu, type PresetAction } from '@/components/photo-edit/preset-sheets';
import { RenameSheet } from '@/components/photo-edit/sheet-parts';
import { IntroSheet, MoreSheet, type MoreAction } from '@/components/photo-edit/editor-sheets';
import { TipsContext } from '@/components/photo-edit/tips-context';
import { ProfileRow, phoneLabel } from '@/components/photo-edit/profile-row';
import { withLook, type LookSpec } from '@/src/lib/photo-edit/looks';
import { SavePhotoSheet, type SaveProgress, type SaveWhere } from '@/components/photo-edit/sheets';
import { MaskOverlay, type BrushSettings, type Creating, type ObjectBox } from '@/components/photo-edit/mask-overlay';
import { AddMaskSheet, FindAskSheet, MAKING_HINTS, MasksPanel, partHint, type FinderState } from '@/components/photo-edit/masks-panel';
import { errorLine, sayErrorLine } from '@/src/lib/say-error';
import { alertError } from '@/src/lib/toast';

const AUTOSAVE_MS = 800;
/** The editor's surround, as the shader takes it (0–1). */
const SURROUND: [number, number, number] = [0x0e / 255, 0x0d / 255, 0x0c / 255];
const TOOL_BAR = 60;
/** How tall each tool's panel is: Presets low, so the photo stays big while trying them. */
const PANEL_HEIGHTS: Record<Tab, number> = {
  presets: PRESETS_PANEL_HEIGHT,
  light: 322,
  colour: 322,
  effects: 322,
  detail: 322,
  optics: 322,
  geometry: 322,
  crop: 280,
  masks: 322,
  remove: 300,
};
/** A panel put down (board 244): a strip with its name, so the photo takes the screen. */
const PANEL_DOWN = 58;
/** How far in a double tap and the Detail and Optics peek go (board 245): of the 2048 copy on screen. */
const ZOOM_IN = 3;
const ZOOM_MAX = 8;
/** The tools along the bottom are this wide, and scroll sideways (board 249). */
const TOOL_WIDTH = 64;
/** The biggest preset file or pack read from Files. */
const MAX_PICKED_BYTES = 64 * 1024 * 1024;

/** Each photo's undo history while the app is open, so closing and reopening keeps it. */
const HISTORIES: HistoryStore = new Map();
/** Presets applied lately, newest first, for the Recent chip. */
let recentPresets: string[] = [];
let holdHintShown = false;
let aloneHintShown = false;

type Tab = 'presets' | 'light' | 'colour' | 'effects' | 'detail' | 'optics' | 'geometry' | 'crop' | 'masks' | 'remove';

/** The tools along the bottom (board 210). Auto is a tap, not a panel. */
const TOOLS: { key: Tab | 'auto'; label: string; icon: LucideIcon }[] = [
  { key: 'presets', label: 'Presets', icon: SwatchBookIcon },
  { key: 'auto', label: 'Auto', icon: WandSparklesIcon },
  { key: 'light', label: 'Light', icon: SunIcon },
  { key: 'colour', label: 'Colour', icon: DropletIcon },
  { key: 'effects', label: 'Effects', icon: SparklesIcon },
  { key: 'detail', label: 'Detail', icon: FocusIcon },
  { key: 'optics', label: 'Optics', icon: ApertureIcon },
  { key: 'geometry', label: 'Geometry', icon: Grid3x3Icon },
  { key: 'crop', label: 'Crop', icon: CropIcon },
  { key: 'masks', label: 'Masks', icon: BlendIcon },
  { key: 'remove', label: 'Remove', icon: BandageIcon },
];

interface Zoom {
  /** 1 is the whole photo. */
  scale: number;
  /** The middle of what shows, 0–1 of the finished picture. */
  cx: number;
  cy: number;
}
const FIT: Zoom = { scale: 1, cx: 0.5, cy: 0.5 };

/** The part of the picture a zoom shows: left, top, width, height, 0–1. */
function tileOf(zoom: Zoom): [number, number, number, number] {
  const w = 1 / zoom.scale;
  const clamp = (c: number) => Math.max(0, Math.min(1 - w, c - w / 2));
  return [clamp(zoom.cx), clamp(zoom.cy), w, w];
}

// ---------------------------------------------------------------- loading

export default function EditPhotoScreen() {
  const { key } = useLocalSearchParams<{ albumId: string; key: string }>();
  const [photo] = useState<EditorPhoto | null>(() => (key ? photoForEditor(key) : null));
  const queryClient = useQueryClient();
  const [opened, setOpened] = useState<{ preview: SkImage; edit: OpenedEdit } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  // The copy and the edit: from Virgo, or from what the phone kept (board 218).
  useEffect(() => {
    if (!photo) return;
    let gone = false;
    setProblem(null);
    Promise.all([loadEditorCopy(photo.file), loadEditorEdit(queryClient, photo.file.key)])
      .then(([copy, edit]) => {
        if (gone) return;
        const image = decodePhoto(copy.bytes);
        if (!image) throw new Error('This phone couldn’t read the photo.');
        setOpened({ preview: image, edit });
      })
      .catch((err: unknown) => {
        if (!gone) setProblem(errorLine(err));
      });
    return () => {
      gone = true;
    };
  }, [photo, attempt, queryClient]);

  if (!photo) {
    return (
      <Shell>
        <Message title="This photo isn’t open any more" detail="Open it again from the album." />
      </Shell>
    );
  }
  if (problem) {
    return (
      <Shell>
        <Message
          title="Couldn’t open the editor"
          detail={problem}
          action={{ label: 'Try again', onPress: () => setAttempt((n) => n + 1) }}
        />
      </Shell>
    );
  }
  if (!opened) {
    return (
      <Shell>
        <ActivityIndicator color="#FFFFFF" />
      </Shell>
    );
  }
  return <Editor photo={photo} preview={opened.preview} opened={normaliseRecipe(opened.edit.recipe)} openedFrom={opened.edit.from} />;
}

/** Out of the editor: to the album, or to the Photo editor tab for a photo that is in none. */
const leave = (albumId?: string) => goBackOr(albumId ? `/albums/${albumId}` : '/(app)/(tabs)/photo-editor');

function Shell({ children }: { children: ReactNode }) {
  const { albumId } = useLocalSearchParams<{ albumId?: string }>();
  return (
    <View style={{ flex: 1, backgroundColor: EDITOR.background }}>
      <LightStatusBar />
      <SafeAreaView edges={['top']}>
        <View style={{ flexDirection: 'row', paddingHorizontal: 8, height: 52, alignItems: 'center' }}>
          <IconButton icon={XIcon} label="Close the editor" onPress={() => leave(albumId)} size={24} />
        </View>
      </SafeAreaView>
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32 }}>{children}</View>
    </View>
  );
}

function Message({ title, detail, action }: { title: string; detail: string; action?: { label: string; onPress: () => void } }) {
  return (
    <>
      <Text style={{ color: EDITOR.text, fontSize: 17, lineHeight: 22, fontWeight: '700', textAlign: 'center' }}>{title}</Text>
      <Text style={{ color: EDITOR.muted, fontSize: 15, lineHeight: 21, textAlign: 'center', marginTop: 8 }}>{detail}</Text>
      {action && (
        <View style={{ marginTop: 20 }}>
          <DarkButton fill label={action.label} onPress={action.onPress} />
        </View>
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

function Editor({ photo, preview, opened, openedFrom }: { photo: EditorPhoto; preview: SkImage; opened: Recipe; openedFrom: OpenedEdit['from'] }) {
  const { file, albumId, albumName } = photo;
  // A photo from the phone's own library (the Photo editor tab, boards 221–225):
  // its edit is kept on the phone and Save exports it into Photos.
  const phone = isPhoneKey(file.key);
  const queryClient = useQueryClient();
  const { isOffline } = useOffline();
  const outbox = useEditsOutbox();
  const waitingEdits = outbox.length;
  // This photo's edit is still on the phone only (sent later by the outbox's own sender).
  const waitingHere = outbox.some((item) => item.key === photo.file.key);
  const insets = useSafeAreaInsets();
  const { enqueue } = useUploadActions();
  const density = PixelRatio.get();
  const prefs = useEditorPrefs();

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
  // A preset being tried (board 214): on the photo, not yet a step to undo,
  // and not kept until ✓.
  const [trial, setTrialState] = useState<{ preset: Preset; base: Recipe; amount: number; result: Recipe } | null>(null);
  const trialRef = useRef(trial);
  const setTrial = useCallback((next: typeof trial) => {
    trialRef.current = next;
    setTrialState(next);
  }, []);
  const recipe = draft ?? trial?.result ?? history.recipe;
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
  const keepsEditsRef = useRef(keepsEdits);
  keepsEditsRef.current = keepsEdits;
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
    savedRef.current = toSend;
    if (phone) {
      keepPhoneEdit(assetIdOf(file.key), isDefaultRecipe(toSend) ? null : (toSend as unknown as Record<string, unknown>));
      return;
    }
    // Kept on the phone first, so no signal loses nothing; sent from there.
    keepEdit(file.key, isDefaultRecipe(toSend) ? null : (toSend as unknown as Record<string, unknown>));
    void flushEditsOutbox(queryClient).then(() => setKeepFailed(!!waitingEdit(file.key)));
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
  /*
   * Closing sends what is waiting rather than dropping it — including a
   * preset still being tried, or a slider let go of mid-drag. The close
   * button promises the edits are kept, and a preset on the photo is what
   * the person saw last. It goes into the photo's kept history as a step,
   * so opening the photo again can still undo it.
   */
  useEffect(
    () => () => {
      const trying = trialRef.current;
      const was = historyRef.current.recipe;
      const last = trying ? trying.result : draftRef.current;
      if (keepsEditsRef.current && last && !sameRecipe(last, was)) {
        const label = trying
          ? `Preset ${trying.preset.name}${trying.amount !== 100 ? ` ${Math.round(trying.amount)}%` : ''}`
          : 'Edit';
        recordElsewhere(HISTORIES, file.key, was, last, label);
        pendingRef.current = last;
      }
      sendRef.current();
    },
    // Once, on the way out: everything it reads is a ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const retryKeep = () => void flushEditsOutbox(queryClient).then(() => setKeepFailed(!!waitingEdit(file.key)));

  // ---- what is on screen ----
  // No tool open: the photo takes the screen (board 210).
  const [tab, setTab] = useState<Tab | null>(null);
  // The photo alone (board 245): a tap hides the bars and the panel, another brings them back.
  const [alone, setAlone] = useState(false);
  const [allTips, setAllTips] = useState(false);
  const tips = useMemo(() => ({ all: allTips, toggleAll: () => setAllTips((on) => !on) }), [allTips]);
  /** Before and after side by side: where the line is, 0–1 across; null when off. */
  const [compare, setCompare] = useState<number | null>(null);

  // ---- lens corrections (Phase 7, board 198) ----
  // The copy edited here has no camera details, so they come from the
  // original's first part, and only once lens corrections could matter.
  const lensWanted = tab === 'optics' || crsNumber(history.recipe.crs, 'LensProfileEnable') > 0;
  const [camera, setCamera] = useState<CameraDetails | null | undefined>(undefined);
  const [lensTable, setLensTable] = useState<LensTable | null>(null);
  const [lensFailed, setLensFailed] = useState(false);
  const [lensTries, setLensTries] = useState(0);
  useEffect(() => {
    if (!lensWanted || camera !== undefined) return;
    let live = true;
    const source = file.downloadUrl ?? file.url;
    const head = phone ? phoneOriginalBytes(assetIdOf(file.key)).catch(() => null) : source ? originalHead(source) : Promise.resolve(null);
    void head.then((head) => {
      if (live) setCamera(head ? readCameraDetails(head) : null);
    });
    return () => {
      live = false;
    };
  }, [lensWanted, camera, file.downloadUrl, file.url, phone, file.key]);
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
  }, [lensWanted, lensTable, lensTries]);
  // The table forgets an answer that failed, so asking again fetches it again.
  const retryLens = () => {
    setLensFailed(false);
    setLensTries((n) => n + 1);
  };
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
  // What was picked in Add a mask, started once the sheet has gone: a pick can
  // open the ask sheet (board 242), and iOS shows nothing, and takes every tap,
  // if a sheet opens while another is still closing.
  const addPicked = useRef<{ kind: PartKind; mode: PartMode; target: string | null } | null>(null);
  const selectedMask = recipe.masks.find((mask) => mask.id === maskSel.mask) ?? null;
  const selectedPart = selectedMask ? (selectedMask.parts.find((part) => part.id === maskSel.part) ?? selectedMask.parts[0] ?? null) : null;
  const overlayId = creating ? (creating.mask ?? creating.newId) : maskSel.mask;
  const overlayIndex = masksTab && overlayOn && overlayId ? recipe.masks.findIndex((mask) => mask.id === overlayId) : -1;
  const [maskMenu, setMaskMenu] = useState<string | null>(null);
  const [maskRenaming, setMaskRenaming] = useState<Mask | null>(null);
  const maskMenuNext = useRef<Mask | null>(null);

  // What the computer found, for Subject, Sky, Background, People and Object masks.
  const wantedModels = useMemo(
    () => (addSheet ? ['subject', 'sky', 'person'] : mattesFor(history.recipe.masks)),
    [addSheet, history.recipe.masks],
  );
  const photoMattes = usePhotoMattes(file.key, wantedModels);
  const mattes = photoMattes.mattes;
  const missing = missingMattes(recipe.masks, mattes);
  // A copy from the computer's Library: how finding its subject, sky and people stands there.
  const shootsNow = useComputerShoots();
  const finding = useMemo(() => (isShootKey(file.key) ? shootFinding(file.key) : null), [file.key, shootsNow]); // eslint-disable-line react-hooks/exhaustive-deps
  // Virgo's server finds the rest (boards 238–243): an album photo's, or a phone photo's from a small copy.
  const finderStatus = useQuery({
    queryKey: ['photo-edits', 'finder'],
    queryFn: () => photoEditsApi.finder(),
    enabled: masksTab && !isShootKey(file.key),
    staleTime: 10 * 60_000,
    retry: false,
  });
  // Until the server answers, it is taken to find them; one that can't (or an older one) says so.
  const finderOff = isShootKey(file.key) || finderStatus.data?.available === false || (!isOffline && finderStatus.isError);
  const finderState: FinderState = finderOff ? 'off' : isOffline ? 'offline' : 'ready';
  const [seeking, setSeeking] = useState<{ what: string; stop: AbortController } | null>(null);
  const [objectBox, setObjectBox] = useState<ObjectBox | null>(null);
  // A phone photo's find waits for a yes first (board 242); `only` finds a matte a shown mask lacks.
  const [askFind, setAskFind] = useState<{ kind: DetectedKind; mode: PartMode; target: string | null; box?: ObjectBox; only?: boolean } | null>(null);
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
  // Offline on a photo whose edit the phone never saw: say it starts as the photo is.
  useEffect(() => {
    if (openedFrom === 'unknown') say('Offline: an edit made on another device isn’t on this phone yet. This starts from the photo as it is.', 6000);
  }, [openedFrom, say]);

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

  // ---- zoom (board 245): pinch, double tap, and a peek while Detail or Optics slide ----
  const [zoomState, setZoom] = useState<Zoom>(FIT);
  const [peek, setPeek] = useState(false);
  const remove = tab === 'remove';
  const zoomable = !cropping && !masksTab && compare === null;
  const zoom = !zoomable ? FIT : peek && zoomState.scale < ZOOM_IN ? { scale: ZOOM_IN, cx: zoomState.cx, cy: zoomState.cy } : zoomState;
  const zoomed = zoom.scale > 1;
  const tile = zoomed ? tileOf(zoom) : null;
  const tileKey = tile ? tile.join(',') : '';
  // The pinch as it happens, on the UI thread; the sharp picture comes when it ends.
  const liveScale = useSharedValue(1);
  const liveX = useSharedValue(0);
  const liveY = useSharedValue(0);
  const liveStyle = useAnimatedStyle(() => ({ transform: [{ translateX: liveX.value }, { translateY: liveY.value }, { scale: liveScale.value }] as const }));
  useEffect(() => {
    liveScale.value = 1;
    liveX.value = 0;
    liveY.value = 0;
  }, [tileKey, liveScale, liveX, liveY]);

  // ---- the histogram and clipping (board 255) ----
  const [histogramOn, setHistogramOn] = useState(false);
  const [clipShown, setClipShown] = useState({ highlights: false, shadows: false });
  const counted = useMemo(() => (histogramOn ? engine.histogram(history.recipe) : null), [histogramOn, engine, history.recipe]);

  const extras: DrawExtras = useMemo(
    () => ({
      tile: tile ?? undefined,
      overlayColour: prefs.maskOverlay,
      clip: histogramOn && (clipShown.highlights || clipShown.shadows) ? clipShown : undefined,
    }),
    // tile is derived from tileKey.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tileKey, prefs.maskOverlay, histogramOn, clipShown],
  );
  const { picture, drawProblem } = useMemo(() => {
    if (!ready) return { picture: null, drawProblem: null };
    try {
      engine.setMattes(mattes);
      engine.setLensProfile(lensProfile);
      return { picture: engine.picture(recipe, geometry, display, before, SURROUND, density, before ? -1 : overlayIndex, extras), drawProblem: null };
    } catch {
      return { picture: null, drawProblem: 'This phone couldn’t draw the photo.' };
    }
    // display is derived from these.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, recipe, geometry, display.width, display.height, before, density, ready, mattes, overlayIndex, lensProfile, extras]);
  // The original at the same size and crop, for Before and after (board 213).
  const comparing = compare !== null;
  const beforePicture = useMemo(() => {
    if (!ready || !comparing) return null;
    try {
      return engine.picture(recipe, geometry, display, true, SURROUND, density);
    } catch {
      return null;
    }
    // display is derived from these.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, comparing, recipe, geometry, display.width, display.height, density, ready]);

  useEffect(() => {
    if (tab === 'light' && !holdHintShown) {
      holdHintShown = true;
      say('Hold the photo: the original');
    }
  }, [tab, say]);

  // ---- undo, redo ----
  const undo = () => {
    // Trying a preset isn't a step yet: undo puts the photo back as it was.
    if (trialRef.current) {
      setTrial(null);
      return;
    }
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

  // ---- presets: try, then keep (boards 214–217) ----
  const presets = usePhotoPresets();
  const [recentIds, setRecentIds] = useState<string[]>(recentPresets);
  const noteRecent = (id: string) => {
    recentPresets = [id, ...recentPresets.filter((one) => one !== id)].slice(0, 9);
    setRecentIds(recentPresets);
  };
  const presetBase = trial?.base ?? history.recipe;
  const lookOf = useCallback(
    (base: Recipe, preset: Preset, amount: number) => fitted(applyPreset(base, preset.settings, { ...APPLY_DEFAULTS, amount: amount / 100, size: original })),
    [fitted, original],
  );
  const tryPreset = (preset: Preset) => {
    commit();
    const base = trialRef.current?.base ?? historyRef.current.recipe;
    setTrial({ preset, base, amount: 100, result: lookOf(base, preset, 100) });
    void Haptics.selectionAsync();
  };
  const onAmountDraft = (amount: number) => {
    const now = trialRef.current;
    if (now) setTrial({ ...now, amount, result: lookOf(now.base, now.preset, amount) });
  };
  /** ✓: the preset becomes one step to undo. */
  const keepPreset = () => {
    const now = trialRef.current;
    if (now) {
      history.commit(now.result, `Preset ${now.preset.name}${now.amount !== 100 ? ` ${Math.round(now.amount)}%` : ''}`);
      noteRecent(now.preset.id);
    }
    setTrial(null);
    setTab(null);
  };
  /** ✕: the photo as it was before the presets were opened. */
  const closePresets = () => {
    setTrial(null);
    setTab(null);
  };
  const thumb = useCallback(
    (preset: Preset, width: number, height: number): Thumb | null => {
      try {
        const look = lookOf(presetBase, preset, 100);
        const size = outputSize(look, original.width, original.height);
        const scale = Math.max(width / size.width, height / size.height);
        const view = { width: Math.ceil(size.width * scale), height: Math.ceil(size.height * scale) };
        return { picture: engine.picture(look, look, view, false, SURROUND, density), ...view };
      } catch {
        return null;
      }
    },
    [engine, lookOf, presetBase, original, density],
  );

  // Groups: one shown at a time; the list hides what this phone was told to.
  const allGroups = useMemo(() => presetGroups(presets.presets, recentIds), [presets.presets, recentIds]);
  const hiddenGroups = prefs.hiddenGroups;
  const shownGroups = allGroups.filter((group) => !hiddenGroups.includes(group.name));
  const [chosenGroup, setChosenGroup] = useState<string | null>(null);
  const showable = (name: string | null) => (name && shownGroups.some((group) => group.name === name) ? name : null);
  const groupName =
    showable(chosenGroup) ??
    showable(prefs.lastGroup) ??
    shownGroups.find((group) => group.kind !== 'recent')?.name ??
    shownGroups[0]?.name ??
    null;
  const groupPresets = allGroups.find((group) => group.name === groupName)?.presets ?? [];
  const ownGroups = useMemo(() => ownGroupNames(presets.presets), [presets.presets]);
  const [groupsOpen, setGroupsOpen] = useState(false);
  const chooseGroup = (name: string) => {
    setChosenGroup(name);
    setEditorPrefs({ lastGroup: name });
  };
  const toggleHidden = (name: string) => {
    const now = prefs.hiddenGroups;
    setEditorPrefs({ hiddenGroups: now.includes(name) ? now.filter((one) => one !== name) : [...now, name] });
  };

  // Holding a preset (board 216).
  const [held, setHeld] = useState<Preset | null>(null);
  const [renaming, setRenaming] = useState<Preset | null>(null);
  const [moving, setMoving] = useState<Preset | null>(null);
  // What was picked in the menu, opened once it has gone: iOS won't show a
  // sheet while another is still closing.
  const menuNext = useRef<(() => void) | null>(null);
  const afterMenu = (open: () => void) => {
    menuNext.current = open;
    setHeld(null);
  };
  const confirm = useConfirm();
  const failed = (what: string, err: unknown) =>
    alertError(`Couldn’t ${what}`, err);
  const onPresetAction = (action: PresetAction) => {
    const preset = held;
    if (!preset) return;
    if (action === 'hide') {
      setHeld(null);
      if (!hiddenGroups.includes(preset.group)) toggleHidden(preset.group);
      if (groupName === preset.group) setChosenGroup(null);
      say(`Hid “${preset.group}”. Show it again from the group list.`, 4000);
    } else if (action === 'rename') afterMenu(() => setRenaming(preset));
    else if (action === 'move') afterMenu(() => setMoving(preset));
    else if (action === 'update') {
      afterMenu(() =>
        Alert.alert(`Update “${preset.name}”?`, 'It takes this photo’s settings for what it carries. On the computer too.', [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Update',
            onPress: () => {
              const settings = settingsFrom(historyRef.current.recipe, preset.settings.groups);
              const hadLens = Object.keys(preset.settings.crs).some((key) => key.startsWith('LensProfile'));
              if (!hadLens) for (const key of Object.keys(settings.crs)) if (key.startsWith('LensProfile')) delete settings.crs[key];
              presets.update(preset.id, { settings: settings as unknown as Record<string, unknown> }).then(
                () => say(`Updated “${preset.name}”`),
                (err: unknown) => failed('update the preset', err),
              );
            },
          },
        ]),
      );
    } else if (action === 'delete') {
      afterMenu(() =>
        confirm.ask({
          title: `Delete “${preset.name}”?`,
          message: 'It goes from the computer and the website too.',
          onConfirm: () => {
            if (trialRef.current?.preset.id === preset.id) setTrial(null);
            return presets.remove([preset.id]);
          },
          onDone: () => say(`Deleted “${preset.name}”`),
        }),
      );
    }
  };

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

  // New preset, with what it carries (board 217).
  const [presetSheet, setPresetSheet] = useState(false);
  const savePreset = async (name: string, group: string, parts: GroupKey[], withLens: boolean) => {
    const settings = settingsFrom(history.recipe, parts);
    // As on the computer: lens corrections go in only when asked.
    if (!withLens) for (const key of Object.keys(settings.crs)) if (key.startsWith('LensProfile')) delete settings.crs[key];
    const made = await presets.create({ name, group, settings: settings as unknown as Record<string, unknown> });
    noteRecent(made.id);
    chooseGroup(made.group);
    say(`Saved “${made.name}” to ${made.group}`);
  };

  // Bringing presets in from Files (board 215): the computer's reader, here.
  const [bringing, setBringing] = useState<string | null>(null);
  const bringIn = async () => {
    let picked: DocumentPicker.DocumentPickerResult;
    try {
      picked = await DocumentPicker.getDocumentAsync({ type: '*/*', multiple: true, copyToCacheDirectory: true });
    } catch (err) {
      failed('open Files', err);
      return;
    }
    if (picked.canceled || !picked.assets.length) return;
    setBringing('Reading…');
    const tooBig: ImportFailure[] = [];
    try {
      const files: { name: string; bytes: Uint8Array }[] = [];
      for (const asset of picked.assets) {
        if ((asset.size ?? 0) > MAX_PICKED_BYTES) tooBig.push({ file: asset.name, message: 'Too large to be a preset or a pack of them.' });
        else files.push({ name: asset.name, bytes: await new File(asset.uri).bytes() });
      }
      ensureTextDecoder();
      const result = await readPresetFiles(files);
      const failures = [...tooBig, ...result.failures];
      const why = failures
        .slice(0, 3)
        .map((failure) => `${failure.file.split('/').pop()}: ${failure.message}`)
        .join('\n');
      const more = failures.length > 3 ? `\n…and ${failures.length - 3} more.` : '';
      if (!result.presets.length) {
        Alert.alert('No presets to bring in', `${why}${more}` || 'Choose .xmp, .lrtemplate or .zip files.');
        return;
      }
      const count = result.presets.length;
      const group = result.suggestedGroup;
      const go = await new Promise<boolean>((resolve) =>
        Alert.alert(
          `Bring in ${count} preset${count === 1 ? '' : 's'}?`,
          `Into “${group}”, in your account: on the computer too.${failures.length ? `\n\nLeft out:\n${why}${more}` : ''}`,
          [
            { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
            { text: 'Bring in', onPress: () => resolve(true) },
          ],
          { cancelable: true, onDismiss: () => resolve(false) },
        ),
      );
      if (!go) return;
      setBringing(`Bringing in ${count}…`);
      const importedAt = new Date().toISOString();
      const made = await presets.importMany(
        result.presets.map((preset) => ({
          name: preset.name,
          group,
          settings: preset.settings as unknown as Record<string, unknown>,
          source: { file: preset.file, kind: preset.kind, notes: preset.notes, importedAt },
        })),
      );
      chooseGroup(group);
      setGroupsOpen(false);
      say(`Brought in ${made} preset${made === 1 ? '' : 's'} to ${group}`, 4000);
    } catch (err) {
      failed('bring the presets in', err);
    } finally {
      setBringing(null);
      for (const asset of picked.assets) void FileSystem.deleteAsync(asset.uri, { idempotent: true }).catch(() => {});
    }
  };

  // ---- light ----
  const auto = () => {
    const now = historyRef.current.recipe;
    const plain = { ...freshRecipe(), crop: now.crop, angle: now.angle, turns: now.turns, flipH: now.flipH, flipV: now.flipV };
    const counted = engine.histogram(plain);
    if (!counted) return false;
    const next = { ...now, ...autoLight(counted) };
    if (sameRecipe(next, now)) return false;
    change(next, 'Auto');
    return true;
  };
  /** Auto as its own tool (board 210): one tap sets the light, ↶ takes it back. */
  const autoTool = () => {
    commit();
    if (auto()) {
      void Haptics.selectionAsync();
      say('Auto light set. Undo takes it back.');
    } else say('Auto has nothing to change on this photo.');
  };

  // ---- what changed, for the dots on the tools ----
  const changedTools = useMemo(() => {
    const groups = new Set(changedGroups(history.recipe));
    const any = (...keys: GroupKey[]) => keys.some((key) => groups.has(key));
    return new Set<Tab>([
      ...(any('light', 'profile', 'curve') ? (['light'] as const) : []),
      ...(any('whiteBalance', 'colour', 'mixer', 'grading', 'calibration') ? (['colour'] as const) : []),
      ...(any('effects') ? (['effects'] as const) : []),
      ...(any('detail') ? (['detail'] as const) : []),
      ...(any('optics') ? (['optics'] as const) : []),
      ...(any('geometry') ? (['geometry'] as const) : []),
      ...(any('crop') ? (['crop'] as const) : []),
      ...(history.recipe.masks.length ? (['masks'] as const) : []),
      ...(history.recipe.spots.length ? (['remove'] as const) : []),
    ]);
  }, [history.recipe]);

  // ---- ⋯ (board 213) and the guide (board 211) ----
  const clip = useEditClip();
  const [moreOpen, setMoreOpen] = useState(false);
  const moreNext = useRef<MoreAction | null>(null);
  const [introOpen, setIntroOpen] = useState(false);
  useEffect(() => {
    if (prefs.loaded && !prefs.introSeen) setIntroOpen(true);
  }, [prefs.loaded, prefs.introSeen]);
  const closeIntro = () => {
    setIntroOpen(false);
    if (!prefs.introSeen) setEditorPrefs({ introSeen: true });
  };
  const edited = !isDefaultRecipe(history.recipe);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [copyOpen, setCopyOpen] = useState(false);
  const onMore = (action: MoreAction) => {
    commit();
    if (action === 'preset' || action === 'guide' || action === 'history' || action === 'copy') {
      // Another sheet follows once this one has gone.
      moreNext.current = action;
      setMoreOpen(false);
      return;
    }
    setMoreOpen(false);
    const now = historyRef.current.recipe;
    if (action === 'compare') {
      setTrial(null);
      setTab(null);
      setCompare(0.5);
    } else if (action === 'histogram') {
      setHistogramOn((on) => !on);
    } else if (action === 'paste' && clip) {
      change(pasted(now, clip), `Paste edits from ${clip.from}`);
      say(`Pasted the edits from ${clip.from}`);
    } else if (action === 'reset') {
      change(freshRecipe(), 'Reset all edits');
      say('Back to the original. Undo brings your edits back.', 4000);
    }
  };
  const afterMore = () => {
    const next = moreNext.current;
    moreNext.current = null;
    if (next === 'preset') setPresetSheet(true);
    else if (next === 'guide') setIntroOpen(true);
    else if (next === 'history') setHistoryOpen(true);
    else if (next === 'copy') setCopyOpen(true);
  };
  const copyChosen = (groups: GroupKey[]) => {
    setCopyOpen(false);
    copyEdits(file.originalName, file.key, historyRef.current.recipe, groups);
    say('Copied. Paste them on another photo from ⋯, or on many from the album.', 4000);
  };

  // ---- versions (board 256): an album photo's, shared with the computer ----
  const versionsHere = !phone && !isShootKey(file.key) && keepsEdits;
  const versionsKey = ['photo-edits', 'versions', file.key] as const;
  const versions = useQuery({
    queryKey: versionsKey,
    queryFn: () => photoEditsApi.versions(file.key),
    enabled: historyOpen && versionsHere && !isOffline,
    staleTime: 30_000,
    retry: false,
  });
  const [savingVersion, setSavingVersion] = useState(false);
  const versionsUi: VersionsUi = {
    available: versionsHere && !isOffline,
    why: !versionsHere
      ? phone
        ? 'Versions are for photos in an album. This one is on the phone.'
        : 'Versions are for photos in an album.'
      : 'Versions need internet.',
    list: versions.data ?? null,
    loading: versions.isLoading,
    failed: versions.isError,
    onRetry: () => void versions.refetch(),
    saving: savingVersion,
  };
  const saveVersion = (name: string) => {
    setSavingVersion(true);
    photoEditsApi
      .addVersion(file.key, name, historyRef.current.recipe as unknown as Record<string, unknown>)
      .then(
        () => {
          void queryClient.invalidateQueries({ queryKey: versionsKey });
          say(`Saved the version “${name}”`);
        },
        (err: unknown) => failed('save the version', err),
      )
      .finally(() => setSavingVersion(false));
  };
  const applyVersion = (version: PhotoEditVersion | null) => {
    setHistoryOpen(false);
    if (!version) {
      change(freshRecipe(), 'Original');
      return;
    }
    change(normaliseRecipe(version.recipe), `Version ${version.name}`);
    say(`Using “${version.name}”. Undo goes back.`);
  };
  const deleteVersion = (version: PhotoEditVersion) =>
    photoEditsApi.deleteVersion(version.id).then(() => void queryClient.invalidateQueries({ queryKey: versionsKey }));
  const lookThumb = useCallback(
    (look: Recipe | null): Thumb | null => {
      try {
        const drawn = look ? normaliseRecipe(look) : freshRecipe();
        const size = outputSize(drawn, original.width, original.height);
        const scale = Math.max(104 / size.width, 70 / size.height);
        const view = { width: Math.ceil(size.width * scale), height: Math.ceil(size.height * scale) };
        return { picture: engine.picture(drawn, drawn, view, false, SURROUND, density), ...view };
      } catch {
        return null;
      }
    },
    [engine, original, density],
  );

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

  // ---- geometry (board 252): Upright from the photo's lines ----
  const [upright, setUpright] = useState<UprightMode | null>(null);
  const uprightNotes = useUprightNotes(file.key);
  const uprightDone = uprightOn(uprightNotes, recipe);
  const onUprightOff = () => {
    commit();
    const now = historyRef.current.recipe;
    const done = uprightOn(uprightNotes, now);
    if (done) change(withoutUpright(now, done), 'Upright off');
  };
  const onUpright = (mode: UprightMode) => {
    commit();
    setUpright(mode);
    // A frame for the spinner first: finding the lines takes a moment.
    setTimeout(() => {
      try {
        const now = historyRef.current.recipe;
        const grey = engine.plainGrey(now, 0, UPRIGHT_EDGE);
        const found = grey ? findUpright(grey, { turns: now.turns, flipH: now.flipH, flipV: now.flipV }, original.width, original.height, mode) : null;
        if (!found) {
          say('No lines to straighten by in this photo');
          return;
        }
        // Upright levels it, so Straighten goes back to 0 and the crop is fitted again.
        const size = turnedSize(original.width, original.height, now.turns);
        const made = withUpright(now, uprightNotes, mode, found, fitCrop(now.crop, 0, size.width, size.height));
        setUprightNotes(file.key, made.notes);
        const label = mode === 'auto' ? 'Auto' : mode === 'level' ? 'Level' : mode === 'vertical' ? 'Vertical' : 'Full';
        change(made.recipe, `Upright ${label}`);
        // Nothing to move, so nothing lights up: say why.
        if (!uprightOn(made.notes, made.recipe)) say('Already straight');
        void Haptics.selectionAsync();
      } finally {
        setUpright(null);
      }
    }, 30);
  };
  const onFillFrame = () => {
    commit();
    const now = historyRef.current.recipe;
    const plain: Geometry = { crop: { ...FULL_CROP }, angle: now.angle, turns: now.turns, flipH: now.flipH, flipV: now.flipV };
    const scale = fillScale(plain, { ...warpFrom(now.crs), scale: 100 }, original.width, original.height);
    const crs = { ...now.crs };
    if (scale === 100) delete crs.PerspectiveScale;
    else crs.PerspectiveScale = scale;
    if (crsNumber(now.crs, 'PerspectiveScale') === scale) {
      say('No empty corners to fill');
      return;
    }
    change({ ...now, crs }, 'Fill the frame');
  };

  // ---- remove (board 254): heal and clone spots ----
  const [removeBrush, setRemoveBrush] = useState<RemoveBrush>({ ...SPOT_DEFAULTS });
  const [spotSel, setSpotSel] = useState<string | null>(null);
  const [spotsShown, setSpotsShown] = useState(true);
  // A spot being moved or resized: drawn by the overlay, healed once the finger lifts.
  const [spotDraft, setSpotDraftState] = useState<Spot | null>(null);
  // Read when a slider lets go: its handler can be one made before the last draft.
  const spotDraftRef = useRef<Spot | null>(null);
  const setSpotDraft = useCallback((spot: Spot | null) => {
    spotDraftRef.current = spot;
    setSpotDraftState(spot);
  }, []);
  const aspect = original.width / Math.max(1, original.height);
  const spotsOnScreen = spotDraft ? recipe.spots.map((spot) => (spot.id === spotDraft.id ? spotDraft : spot)) : recipe.spots;
  const chosenSpot = spotsOnScreen.find((spot) => spot.id === spotSel) ?? null;
  useEffect(() => {
    if (!remove) {
      setSpotSel(null);
      setSpotDraft(null);
    }
  }, [remove, setSpotDraft]);
  /** Where `spot` could copy from, best first, healing the other spots first. */
  const sourcesFor = (spot: Spot, others: readonly Spot[]): [number, number][] => {
    const region = engine.retouchedPixels(others, searchBox(spot, aspect));
    const found = region ? sourcesIn(region, spot) : [];
    return found.length ? found : [fallbackSource(spot, aspect)];
  };
  const makeSpotHere = (points: number[]) => {
    commit();
    const now = historyRef.current.recipe;
    if (now.spots.length >= MAX_SPOTS) {
      say(`A photo can have ${MAX_SPOTS} spots. Delete some to add more.`);
      return;
    }
    const made = makeSpot(points, removeBrush, aspect);
    const [dx, dy] = sourcesFor(made, now.spots)[0];
    const spot = { ...made, dx, dy };
    change({ ...now, spots: [...now.spots, spot] }, removeBrush.kind === 'heal' ? 'Heal a spot' : 'Clone a spot');
    setSpotSel(spot.id);
    void Haptics.selectionAsync();
  };
  const putSpot = (spot: Spot, label: string) => {
    setSpotDraft(null);
    const now = historyRef.current.recipe;
    change({ ...now, spots: now.spots.map((s) => (s.id === spot.id ? spot : s)) }, label);
  };
  const anotherSource = () => {
    const now = historyRef.current.recipe;
    const spot = now.spots.find((s) => s.id === spotSel);
    if (!spot) return;
    const found = sourcesFor(spot, now.spots.filter((s) => s.id !== spot.id));
    const at = found.findIndex(([dx, dy]) => Math.abs(dx - spot.dx) < 1e-4 && Math.abs(dy - spot.dy) < 1e-4);
    const next = found[(at + 1) % found.length];
    if (!next || (found.length === 1 && at === 0)) {
      say('No other clean patch nearby. Drag the dashed circle to choose one.');
      return;
    }
    putSpot({ ...spot, dx: next[0], dy: next[1] }, 'Spot source');
  };
  const removeSpots = (all: boolean) => {
    const now = historyRef.current.recipe;
    const spots = all ? [] : now.spots.filter((s) => s.id !== spotSel);
    change({ ...now, spots }, all ? 'Clear spots' : 'Delete a spot');
    setSpotSel(null);
    say(all ? 'Cleared every spot. Undo brings them back.' : 'Deleted the spot. Undo brings it back.');
  };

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
      if (kind === 'object') {
        // Boxed on the photo first, then found (board 241).
        if (finderState === 'off') return;
        setObjectBox(null);
        setCreating({ kind, mode, mask: target, newId: newId(), name: maskName(now.masks, kind) });
        if (!target) setMaskSel({ mask: null, part: null });
        return;
      }
      const need = kind === 'people' ? 'person' : kind === 'sky' ? 'sky' : 'subject';
      if (!mattes[need]) {
        void findPart(kind, mode, target);
        return;
      }
      addDetected({ id: newId(), kind, mode } as MaskPart, target);
      return;
    }
    setCreating({ kind, mode, mask: target, newId: newId(), name: maskName(now.masks, kind) });
    if (!target) setMaskSel({ mask: null, part: null });
  };

  /** A found part into `target`, or a new mask of its own; `name` and `id` for a mask that was being made. */
  const addDetected = (part: MaskPart, target: string | null, made?: { id: string; name: string }) => {
    const now = historyRef.current.recipe;
    const exists = !!target && now.masks.some((mask) => mask.id === target);
    if (!exists && now.masks.length >= MAX_MASKS) {
      say('A photo can have 8 masks. Delete one to add another.');
      return;
    }
    const id = exists ? target! : (made?.id ?? newId());
    const name = made?.name ?? maskName(now.masks, part.kind);
    const masks: Mask[] = exists
      ? now.masks.map((mask) => (mask.id === id ? { ...mask, parts: [...mask.parts, part].slice(0, MAX_PARTS) } : mask))
      : [...now.masks, { id, name, parts: [part], invert: false, amount: 100, off: false, adjust: {} }];
    change({ ...now, masks }, exists ? undefined : `Add ${name}`);
    setCreating(null);
    setObjectBox(null);
    setMaskSel({ mask: id, part: part.id });
  };

  /**
   * Finds a part on Virgo's server (boards 239–242), then adds it: a phone
   * photo's from a small copy, after asking once.
   */
  const findPart = async (kind: DetectedKind, mode: PartMode, target: string | null, box?: ObjectBox, asked = false) => {
    const model = kind === 'background' ? 'subject' : kind;
    const what = kind === 'object' ? 'the object' : kind === 'people' ? 'people' : `the ${model}`;
    if (finderState !== 'ready') {
      say(finderState === 'offline' ? `Finding ${what} needs internet.` : 'Virgo’s mask finder isn’t on for now.', 4000);
      return;
    }
    if (phone && !asked && !prefs.findWithoutAsking) {
      setAskFind({ kind, mode, target, box });
      return;
    }
    seeking?.stop.abort();
    const stop = new AbortController();
    setSeeking({ what, stop });
    const making = creating;
    try {
      const found = phone ? await findOnPhonePhoto(file.key, model, box, stop.signal) : await photoEditsApi.find(file.key, model, box, stop.signal);
      if (stop.signal.aborted) return;
      rememberFound(file.key, found);
      if (kind === 'object' && box) {
        addDetected({ id: newId(), kind: 'object', mode, box: [...box] } as MaskPart, target, making ? { id: making.mask ?? making.newId, name: making.name } : undefined);
      } else if (target === null || historyRef.current.recipe.masks.some((mask) => mask.id === target)) {
        addDetected({ id: newId(), kind, mode } as MaskPart, target);
      }
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      say(`Found ${what}. It’s kept with the photo.`, 2400);
    } catch (err) {
      if (!stop.signal.aborted) say(sayErrorLine(err, `Virgo couldn’t find ${what}`), 5000);
    } finally {
      setSeeking((now) => (now?.stop === stop ? null : now));
    }
  };

  /** Finds what a shown mask needs and nobody has found yet (the note under its chips). */
  const findMissing = () => {
    const mask = selectedMask;
    if (!mask) return;
    const part = mask.parts.filter(isDetected).find((p) => matteKeys(p).some((key) => missing.includes(key)));
    if (!part) return;
    const model: DetectedKind = part.kind === 'people' ? 'people' : part.kind;
    // The part is there already: only its matte is wanted, so nothing is added.
    void findPartOnly(model, part.kind === 'object' ? (part.box as ObjectBox) : undefined);
  };
  const findPartOnly = async (kind: DetectedKind, box?: ObjectBox, asked = false) => {
    const model = kind === 'background' ? 'subject' : kind;
    const what = kind === 'object' ? 'the object' : kind === 'people' ? 'people' : `the ${model}`;
    if (finderState !== 'ready') {
      say(finderState === 'offline' ? `Finding ${what} needs internet.` : 'Virgo’s mask finder isn’t on for now.', 4000);
      return;
    }
    if (phone && !asked && !prefs.findWithoutAsking) {
      setAskFind({ kind, mode: 'add', target: null, box, only: true });
      return;
    }
    const stop = new AbortController();
    setSeeking({ what, stop });
    try {
      const found = phone ? await findOnPhonePhoto(file.key, model, box, stop.signal) : await photoEditsApi.find(file.key, model, box, stop.signal);
      if (!stop.signal.aborted) rememberFound(file.key, found);
    } catch (err) {
      if (!stop.signal.aborted) say(sayErrorLine(err, `Virgo couldn’t find ${what}`), 5000);
    } finally {
      setSeeking((now) => (now?.stop === stop ? null : now));
    }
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
  const deleteMask = (id = maskSel.mask) => {
    const now = historyRef.current.recipe;
    const at = now.masks.findIndex((m) => m.id === id);
    if (at < 0) return;
    const name = now.masks[at].name;
    const masks = now.masks.filter((_, i) => i !== at);
    change({ ...now, masks }, `Delete ${name}`);
    const next = masks[Math.min(at, masks.length - 1)];
    setMaskSel({ mask: next?.id ?? null, part: null });
    say(`Deleted ${name}. Undo brings it back.`);
  };
  /** A copy of `mask` beside it (board 247): Edit the rest too is the copy turned inside out, with sliders of its own. */
  const copyMask = (mask: Mask, rest: boolean) => {
    const now = historyRef.current.recipe;
    if (now.masks.length >= MAX_MASKS) {
      say('A photo can have 8 masks. Delete one to add another.');
      return;
    }
    const { colour, crs, ...plain } = mask;
    const copy: Mask = rest
      ? { ...plain, id: newId(), name: `Rest of ${mask.name}`.slice(0, 60), invert: !mask.invert, off: false, adjust: {}, parts: mask.parts.map((part) => ({ ...part, id: newId() })) }
      : { ...mask, id: newId(), name: `${mask.name} copy`.slice(0, 60), parts: mask.parts.map((part) => ({ ...part, id: newId() })) };
    if (!rest) {
      if (colour) copy.colour = colour;
      if (crs) copy.crs = crs;
    }
    const at = now.masks.findIndex((m) => m.id === mask.id);
    const masks = [...now.masks.slice(0, at + 1), copy, ...now.masks.slice(at + 1)];
    change({ ...now, masks }, rest ? `Edit the rest of ${mask.name}` : `Duplicate ${mask.name}`);
    setMaskSel({ mask: copy.id, part: null });
    say(rest ? `${copy.name}: its sliders change everything outside ${mask.name}.` : `Made ${copy.name}`, 4000);
  };
  const onMaskMenu = (action: MaskMenuAction) => {
    const mask = history.recipe.masks.find((m) => m.id === maskMenu);
    setMaskMenu(null);
    if (!mask) return;
    if (action === 'rest') copyMask(mask, true);
    else if (action === 'duplicate') copyMask(mask, false);
    else if (action === 'hide') changeMask({ ...mask, off: !mask.off }, mask.off ? `Show ${mask.name}` : `Hide ${mask.name}`);
    else if (action === 'delete') deleteMask(mask.id);
    // Renaming opens its own sheet once this one has gone.
    else if (action === 'rename') maskMenuNext.current = mask;
  };
  const maskThumbs = useMemo(() => {
    if (!masksTab) return {};
    const now = history.recipe;
    const size = outputSize(now, original.width, original.height);
    const scale = Math.min(40 / size.width, 30 / size.height);
    const view = { width: Math.max(1, Math.round(size.width * scale)), height: Math.max(1, Math.round(size.height * scale)) };
    const thumbs: Record<string, Thumb | null> = {};
    now.masks.forEach((mask, index) => {
      try {
        thumbs[mask.id] = { picture: engine.picture(now, now, view, false, SURROUND, density, index, { overlayColour: 'bw' }), ...view };
      } catch {
        thumbs[mask.id] = null;
      }
    });
    return thumbs;
  }, [masksTab, history.recipe, mattes, engine, original, density]); // eslint-disable-line react-hooks/exhaustive-deps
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

  /** Moves the Before and after line to where the finger is. */
  const slideCompare = (x: number) => setCompare(Math.max(0, Math.min(1, x / Math.max(1, latest.current.display.width))));
  // Zoom: where the pinch began, and a new zoom from how far it went.
  const pinchFrom = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const settleZoom = (s: number, tx: number, ty: number) => {
    const { display: size } = latest.current;
    const now = zoomRef.current;
    const [x, y, w] = tileOf(now);
    const scale = Math.min(ZOOM_MAX, now.scale * s);
    // The screen's middle shows this point of the old view, and so this point of the picture.
    const cx = x + ((size.width / 2 - tx / s) / size.width) * w;
    const cy = y + ((size.height / 2 - ty / s) / size.height) * w;
    const next = scale < 1.05 ? FIT : { scale, cx, cy };
    // Pushed past an edge, it shows what it showed: nothing redraws, so the pinch is undone here.
    const keyOf = (z: Zoom) => (z.scale > 1 ? tileOf(z).join(',') : '');
    if (keyOf(next) === keyOf(now)) {
      liveScale.value = 1;
      liveX.value = 0;
      liveY.value = 0;
    }
    setZoom(next);
  };
  const toggleZoom = (px: number, py: number) => {
    const { display: size } = latest.current;
    const now = zoomRef.current;
    if (now.scale > 1) {
      setZoom(FIT);
      return;
    }
    setZoom({ scale: ZOOM_IN, cx: px / size.width, cy: py / size.height });
    void Haptics.selectionAsync();
  };
  const touchRef = useRef({ pickBalance, startMixerDrag, moveMixerDrag, endMixerDrag, slideCompare, settleZoom, toggleZoom });
  touchRef.current = { pickBalance, startMixerDrag, moveMixerDrag, endMixerDrag, slideCompare, settleZoom, toggleZoom };
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  // Taps on the photo hide everything but it, unless a tool is using them (board 245).
  const tapsFree = tab !== 'crop' && tab !== 'masks' && tab !== 'remove';
  const photoGesture = useMemo(() => {
    if (comparing) {
      return Gesture.Pan()
        .runOnJS(true)
        .minDistance(0)
        .onBegin((event) => touchRef.current.slideCompare(event.x))
        .onUpdate((event) => touchRef.current.slideCompare(event.x));
    }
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
    const single = Gesture.Tap()
      .runOnJS(true)
      .enabled(tapsFree)
      .onEnd((_event, success) => {
        if (success) setAlone((on) => !on);
      });
    const double = Gesture.Tap()
      .runOnJS(true)
      .numberOfTaps(2)
      .enabled(zoomable && tab !== 'remove')
      .onEnd((event, success) => {
        if (success) touchRef.current.toggleZoom(event.x, event.y);
      });
    const pinch = Gesture.Pinch()
      .runOnJS(true)
      .enabled(zoomable)
      .onStart((event) => {
        pinchFrom.current = { x: event.focalX, y: event.focalY };
      })
      .onUpdate((event) => {
        const { display: size } = latest.current;
        const now = zoomRef.current.scale;
        const s = Math.max(0.6 / now, Math.min(ZOOM_MAX / now, event.scale));
        const from = pinchFrom.current;
        liveScale.value = s;
        liveX.value = event.focalX - size.width / 2 - (from.x - size.width / 2) * s;
        liveY.value = event.focalY - size.height / 2 - (from.y - size.height / 2) * s;
      })
      .onEnd(() => touchRef.current.settleZoom(liveScale.value, liveX.value, liveY.value));
    // One finger moves round a zoomed photo; in Remove one finger paints, so it takes two.
    const pan = Gesture.Pan()
      .runOnJS(true)
      .maxPointers(1)
      .minDistance(8)
      .enabled(zoomed && tab !== 'remove')
      .onUpdate((event) => {
        liveX.value = event.translationX;
        liveY.value = event.translationY;
      })
      .onEnd(() => touchRef.current.settleZoom(1, liveX.value, liveY.value));
    return Gesture.Race(Gesture.Exclusive(hold, Gesture.Exclusive(double, single)), Gesture.Simultaneous(pinch, pan));
  }, [tab, colourMode, picking, comparing, tapsFree, zoomable, zoomed, liveScale, liveX, liveY]);

  // ---- saving a copy ----
  const [saveSheet, setSaveSheet] = useState(false);
  const [progress, setProgress] = useState<SaveProgress | null>(null);
  const [saveProblem, setSaveProblem] = useState<string | null>(null);
  const stopSave = useRef<AbortController | null>(null);
  const savedSize = useMemo(() => {
    const size = outputSize(history.recipe, original.width, original.height);
    const factor = Math.min(1, MAX_SAVE_EDGE / Math.max(size.width, size.height));
    return { width: Math.round(size.width * factor), height: Math.round(size.height * factor) };
  }, [history.recipe, original]);
  const [exportOpen, setExportOpen] = useState(false);
  const openSave = () => {
    commit();
    if (phone) {
      setExportOpen(true);
      return;
    }
    // Offline, the masks are looked for when the save is made.
    if (missing.length && !isOffline && photoMattes.failed) {
      Alert.alert('The masks didn’t load', `This edit has a ${missing.join(' and ')} mask, and Virgo couldn’t get what it covers. Try again, then save.`, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Try again', onPress: photoMattes.retry },
      ]);
      return;
    }
    if (missing.length && !(isOffline && photoMattes.failed)) {
      Alert.alert(
        photoMattes.loading ? 'One moment' : finding || finderState === 'ready' ? 'Not found yet' : 'Open it on the computer first',
        photoMattes.loading
          ? `Still getting the ${missing.join(' and ')} the computer found for this photo. Try again in a moment.`
          : finding
            ? `This edit has a ${missing.join(' and ')} mask ${finding.computer ?? 'the computer'} hasn’t sent for this photo yet. ${finding.on ? 'Save again once it has.' : 'Turn on “Find subjects, skies and people for the phone” there, then save again.'}`
            : finderState === 'ready'
              ? `This edit has a ${missing.join(' and ')} mask that hasn’t been found on this photo yet. Choose the mask and tap Find it on Virgo, then save.`
              : `This edit has a ${missing.join(' and ')} mask the computer hasn’t found for this photo yet. Open the photo in the editor on the computer once, then save here.`,
      );
      return;
    }
    setSaveProblem(null);
    setSaveSheet(true);
  };
  const saveCopy = async (where: SaveWhere) => {
    if (isOffline) {
      if (where === 'phone' && !(await canSaveToPhotos('the edited photo'))) return;
      // The edit is kept already; the JPEG waits for the original (board 219).
      queueSave({ where, file, albumId, albumName, recipe: historyRef.current.recipe as unknown as Record<string, unknown> });
      say(where === 'album' ? `Adds to ${albumName ?? 'the album'} when you’re back online` : 'Saves to Photos when you’re back online');
      setSaveSheet(false);
      return;
    }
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
    const stop = new AbortController();
    stopSave.current = stop;
    setSaveProblem(null);
    // Cancel is there from the first moment.
    setProgress({ label: 'Getting the original', share: 0 });
    try {
      await FileSystem.makeDirectoryAsync(folder, { intermediates: true });
      engine.setMattes(mattes);
      engine.setLensProfile(lensProfile);
      const jpeg = await drawSavedJpeg({ engine, source, file, recipe: toSave, preview, folder, onProgress: setProgress, signal: stop.signal });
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
      if (err instanceof DownloadStopped) setSaveSheet(false);
      else setSaveProblem(sayErrorLine(err, 'Couldn’t save the edited photo'));
    } finally {
      stopSave.current = null;
      // The upload reads the file later; it lives in the cache until then.
      if (!keepFolder) await FileSystem.deleteAsync(folder, { idempotent: true }).catch(() => {});
      setProgress(null);
    }
  };

  // ---- the screen ----
  // Detail and Optics zoom in while a finger is on a slider, to show what it does (board 250).
  const peekEdit: EditApi = {
    ...edit,
    patchCrs: (part) => {
      if (!peek) setPeek(true);
      patchCrs(part);
    },
    commit: (label) => {
      setPeek(false);
      commit(label);
    },
  };
  const panel = (() => {
    switch (tab) {
      case 'presets':
        return (
          <PresetsPanel
            group={groupName}
            presets={groupPresets}
            tryingId={trial?.preset.id ?? null}
            amount={trial?.amount ?? 100}
            loading={presets.loading}
            failed={presets.failed}
            onRetry={() => void presets.retry()}
            onGroups={() => setGroupsOpen(true)}
            onNew={() => {
              commit();
              setPresetSheet(true);
            }}
            onTry={tryPreset}
            onHold={setHeld}
            onAmountDraft={onAmountDraft}
            onAmountCommit={() => {}}
            thumb={thumb}
          />
        );
      case 'light':
        return (
          <LightPanel edit={edit} onAuto={auto}>
            <ProfileRow edit={edit} thumb={profileThumb} onChoose={chooseProfile} />
          </LightPanel>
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
            onHint={(text) => say(text, 1400)}
          />
        );
      case 'effects':
        return <EffectsPanel edit={edit} />;
      case 'detail':
        return <DetailPanel edit={peekEdit} />;
      case 'optics':
        return <OpticsPanel edit={peekEdit} lens={{ lookup: lensLookup, failed: lensFailed, onRetry: retryLens }} />;
      case 'geometry':
        return <GeometryPanel edit={edit} finding={upright} upright={uprightDone?.mode ?? null} onUpright={onUpright} onUprightOff={onUprightOff} onFill={onFillFrame} />;
      case 'remove':
        return (
          <RemovePanel
            brush={removeBrush}
            onBrush={setRemoveBrush}
            spots={recipe.spots}
            spot={chosenSpot}
            shown={spotsShown}
            onShown={setSpotsShown}
            onSpotDraft={setSpotDraft}
            onCommit={(label) => {
              const drafted = spotDraftRef.current;
              if (drafted) putSpot(drafted, label);
            }}
            onKind={(kind: SpotKind) => {
              setRemoveBrush((now) => ({ ...now, kind }));
              if (chosenSpot && chosenSpot.kind !== kind) putSpot({ ...chosenSpot, kind }, kind === 'heal' ? 'Spot to Heal' : 'Spot to Clone');
            }}
            onAnotherSource={anotherSource}
            onDelete={() => removeSpots(false)}
            onClear={() => removeSpots(true)}
          />
        );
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
            finding={finding}
            seeking={seeking?.what ?? null}
            canFind={finderState === 'ready'}
            objectBox={objectBox}
            onFindObject={() => {
              if (creating?.kind === 'object' && objectBox) void findPart('object', creating.mode, creating.mask, objectBox);
            }}
            onFindMissing={findMissing}
            onStopSeeking={() => {
              seeking?.stop.abort();
              setSeeking(null);
            }}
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
            onCancel={() => {
              setCreating(null);
              setObjectBox(null);
            }}
            onBrush={setBrush}
            onAdjustDraft={onMaskAdjust}
            onPartDraft={onPartDraft}
            onMaskDraft={draftMask}
            onCommit={(label) => commit(label)}
            onChange={changeMask}
            onDeletePart={deletePart}
            thumbs={maskThumbs}
            onMenu={(id) => {
              commit();
              setMaskMenu(id);
            }}
          />
        );
    }
  })();

  const presetsOpen = tab === 'presets';
  // A panel put down (board 244): swipe the handle down, or tap it; swipe or tap the strip to bring it up.
  const panelDown = prefs.panelDown && tab !== 'presets';
  const lastStep = history.at > 0 ? history.steps[history.at]?.label : null;
  const stripLine = lastStep ? `Last change: ${lastStep}` : tab && changedTools.has(tab) ? 'Changed before, nothing yet this time' : 'No changes yet';
  const handleGesture = useMemo(
    () =>
      Gesture.Race(
        Gesture.Pan()
          .runOnJS(true)
          .activeOffsetY([-12, 12])
          .onEnd((event) => {
            if (event.translationY > 24) setEditorPrefs({ panelDown: true });
          }),
        Gesture.Tap()
          .runOnJS(true)
          .onEnd((_event, success) => {
            if (success) setEditorPrefs({ panelDown: true });
          }),
      ),
    [],
  );
  const stripGesture = useMemo(
    () =>
      Gesture.Race(
        Gesture.Pan()
          .runOnJS(true)
          .activeOffsetY([-12, 12])
          .onEnd((event) => {
            if (event.translationY < -16) setEditorPrefs({ panelDown: false });
          }),
        Gesture.Tap()
          .runOnJS(true)
          .onEnd((_event, success) => {
            if (success) setEditorPrefs({ panelDown: false });
          }),
      ),
    [],
  );
  useEffect(() => {
    if (alone && !aloneHintShown) {
      aloneHintShown = true;
      say('Tap the photo again for the tools');
    }
  }, [alone, say]);
  const trying = trial !== null;
  const barHeight = TOOL_BAR + insets.bottom;
  // The tool bar keeps one handler for its life, so a slider's drafts don't
  // draw its twelve icons again (board 305); the handler reads the latest state.
  const toolPress = useRef<(key: Tab | 'auto') => void>(() => {});
  toolPress.current = (key) => {
    if (key === 'auto') {
      autoTool();
      return;
    }
    commit();
    setCompare(null);
    // The open tool's own button puts its panel away.
    setTab(key === tab ? null : key);
  };
  const onTool = useCallback((key: Tab | 'auto') => toolPress.current(key), []);

  return (
    <TipsContext.Provider value={tips}>
    <View style={{ flex: 1, backgroundColor: EDITOR.background }}>
      <LightStatusBar />
      <SafeAreaView edges={['top']}>
        {!alone && (
        <View style={{ flexDirection: 'row', alignItems: 'center', paddingLeft: 8, paddingRight: 12, height: 52, gap: 2 }}>
          <IconButton icon={XIcon} label="Close the editor (your edits are kept)" onPress={() => leave(albumId)} size={24} />
          <View style={{ flex: 1, alignItems: 'center' }}>
            {keepFailed && waitingHere && !isOffline && (
              <Pressable
                onPress={retryKeep}
                accessibilityRole="button"
                style={({ pressed }) => ({ height: 44, paddingHorizontal: 8, justifyContent: 'center', opacity: pressed ? 0.6 : 1 })}
                accessibilityLabel="The edit is kept on this phone but not sent yet. Try again"
              >
                <Text style={{ color: EDITOR.danger, fontSize: 13, fontWeight: '600' }}>Not sent · Try again</Text>
              </Pressable>
            )}
          </View>
          <IconButton icon={Undo2Icon} label="Undo" onPress={undo} disabled={!history.canUndo && !draft && !trying} />
          <IconButton icon={Redo2Icon} label="Redo" onPress={redo} disabled={!history.canRedo || trying} />
          <IconButton
            icon={EllipsisIcon}
            label="More: compare, histogram, history and versions, copy, paste, reset"
            onPress={() => {
              commit();
              setMoreOpen(true);
            }}
            disabled={trying}
          />
          <Pressable
            onPress={openSave}
            disabled={trying}
            accessibilityRole="button"
            accessibilityLabel="Save the edited photo"
            accessibilityState={{ disabled: trying }}
            hitSlop={4}
            style={({ pressed }) => ({
              marginLeft: 6,
              height: 36,
              paddingHorizontal: 16,
              borderRadius: 999,
              backgroundColor: trying ? EDITOR.raised : EDITOR.fill,
              justifyContent: 'center',
              opacity: pressed ? 0.6 : 1,
            })}
          >
            <Text style={{ color: trying ? EDITOR.muted : EDITOR.text, fontSize: 15, fontWeight: '700' }}>Save</Text>
          </Pressable>
        </View>
        )}
      </SafeAreaView>

      <View style={{ flex: 1 }} onLayout={(event) => setStage({ width: event.nativeEvent.layout.width, height: event.nativeEvent.layout.height })}>
        {isOffline && keepsEdits && !phone && (
          <View
            accessibilityRole="alert"
            style={{
              position: 'absolute',
              left: 12,
              right: 12,
              top: 6,
              zIndex: 4,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
              paddingHorizontal: 12,
              paddingVertical: 8,
              borderRadius: 14,
              backgroundColor: 'rgba(28,25,23,0.92)',
              borderWidth: 1,
              borderColor: EDITOR.line,
            }}
          >
            <CloudOffIcon size={16} color={EDITOR.accent} />
            <Text style={{ flex: 1, color: EDITOR.soft, fontSize: 13, lineHeight: 18 }}>
              <Text style={{ color: EDITOR.text, fontWeight: '700' }}>Offline.</Text> Your edits are kept on this phone and go to Virgo when you’re back.
            </Text>
          </View>
        )}
        {ready && (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
            <GestureDetector gesture={photoGesture}>
              <View
                accessible
                accessibilityRole="image"
                accessibilityLabel={
                  comparing ? 'Before and after: the original on the left of the line' : before ? 'The photo as it was' : `The photo being edited: ${file.originalName}`
                }
                accessibilityHint={
                  comparing
                    ? 'Drag across to move the line'
                    : tapsFree
                      ? 'Hold to see the original. Tap to hide the tools, double tap or pinch to zoom'
                      : 'Hold to see the original'
                }
                style={{ width: display.width, height: display.height, overflow: 'hidden' }}
              >
                <Animated.View pointerEvents="box-none" style={[{ width: display.width, height: display.height }, liveStyle]}>
                  {picture && (
                    <Canvas style={{ width: display.width, height: display.height }} pointerEvents="none">
                      <Picture picture={picture} />
                      {comparing && beforePicture && (
                        <Group clip={Skia.XYWHRect(0, 0, display.width * (compare ?? 0.5), display.height)}>
                          <Picture picture={beforePicture} />
                        </Group>
                      )}
                    </Canvas>
                  )}
                  {tab === 'geometry' && !before && <ThirdsGrid />}
                  {remove && !before && (
                    <SpotOverlay
                      geometry={geometry}
                      crs={recipe.crs}
                      lens={drawnLens}
                      original={original}
                      display={display}
                      tile={tile ?? [0, 0, 1, 1]}
                      spots={spotsOnScreen}
                      selected={spotSel}
                      shown={spotsShown}
                      size={chosenSpot?.size ?? removeBrush.size}
                      onMake={makeSpotHere}
                      onSelect={setSpotSel}
                      onSpot={(spot, phase) => {
                        if (phase === 'draft') setSpotDraft(spot);
                        else {
                          const was = historyRef.current.recipe.spots.find((s) => s.id === spot.id);
                          putSpot(spot, was && (was.dx !== spot.dx || was.dy !== spot.dy) && was.points === spot.points ? 'Spot source' : 'Move a spot');
                        }
                      }}
                    />
                  )}
                </Animated.View>
                {comparing && (
                  <View pointerEvents="none" style={{ position: 'absolute', top: 0, bottom: 0, left: display.width * (compare ?? 0.5) - 1, width: 2, backgroundColor: '#FFFFFF' }}>
                    <View
                      style={{
                        position: 'absolute',
                        top: display.height / 2 - 16,
                        left: -15,
                        width: 32,
                        height: 32,
                        borderRadius: 16,
                        backgroundColor: '#FFFFFF',
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <Text style={{ color: EDITOR.panel, fontSize: 15, fontWeight: '700' }}>‹ ›</Text>
                    </View>
                  </View>
                )}
                {comparing && (
                  <>
                    <Tag text="Before" style={{ left: 8 }} />
                    <Tag text="After" style={{ right: 8 }} />
                  </>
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
                    box={objectBox}
                    onShape={placePart}
                    onPick={pickRange}
                    onBox={seeking ? undefined : setObjectBox}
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
        {histogramOn && !comparing && (
          <View style={{ position: 'absolute', left: 10, top: 8, zIndex: 5 }}>
            <HistogramCard histogram={counted} clip={clipShown} onClip={setClipShown} />
          </View>
        )}
        {zoomed && !comparing && (
          <View style={{ position: 'absolute', right: 10, top: 8, zIndex: 5 }}>
            <Pressable
              onPress={() => {
                setPeek(false);
                setZoom(FIT);
              }}
              accessibilityRole="button"
              accessibilityLabel={`Zoomed in ${Math.round(zoom.scale * 10) / 10} times. Show the whole photo`}
              hitSlop={7}
              style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 6, height: 30, paddingHorizontal: 12, borderRadius: 999, backgroundColor: 'rgba(0,0,0,0.66)', opacity: pressed ? 0.6 : 1 })}
            >
              <Text style={{ color: '#FFFFFF', fontSize: 13, fontWeight: '700', fontVariant: ['tabular-nums'] }}>{`${Math.round(zoom.scale * 10) / 10}×`}</Text>
              <Text style={{ color: EDITOR.soft, fontSize: 13, fontWeight: '600' }}>{peek ? 'Detail' : 'Fit'}</Text>
            </Pressable>
          </View>
        )}
        {trial && !before && (
          <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: 10, alignItems: 'center' }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, backgroundColor: 'rgba(0,0,0,0.6)', maxWidth: '90%' }}>
              <SwatchBookIcon size={14} color={EDITOR.accent} />
              <Text numberOfLines={1} style={{ color: '#FFFFFF', fontSize: 13, fontWeight: '600', flexShrink: 1 }}>
                Trying {trial.preset.name} · ✓ keeps it
              </Text>
            </View>
          </View>
        )}
        {comparing && (
          <View style={{ position: 'absolute', left: 0, right: 0, bottom: 12, alignItems: 'center' }}>
            <DarkButton fill label="Done" onPress={() => setCompare(null)} accessibilityLabel="Done comparing" />
          </View>
        )}
        {!comparing && (hint || before || drawProblem || maskHint) && (
          <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, bottom: 10, alignItems: 'center' }}>
            <View style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, backgroundColor: 'rgba(0,0,0,0.6)', maxWidth: '90%' }}>
              <Text style={{ color: drawProblem ? EDITOR.danger : '#FFFFFF', fontSize: 13, lineHeight: 18, fontWeight: '600', textAlign: 'center' }}>
                {drawProblem ?? (before ? 'Original' : (hint ?? maskHint))}
              </Text>
            </View>
          </View>
        )}
      </View>

      {tab && !alone && (
        panelDown ? (
          <GestureDetector gesture={stripGesture}>
            <View
              accessible
              accessibilityRole="button"
              accessibilityLabel={`${toolLabel(tab)} is put down. ${stripLine}. Bring the sliders back up`}
              style={{ height: PANEL_DOWN, flexDirection: 'row', alignItems: 'center', gap: 12, paddingLeft: 20, paddingRight: 12, backgroundColor: EDITOR.panel, borderTopLeftRadius: 20, borderTopRightRadius: 20 }}
            >
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={{ color: EDITOR.text, fontSize: 15, fontWeight: '700' }}>{toolLabel(tab)}</Text>
                <Text numberOfLines={1} style={{ color: EDITOR.muted, fontSize: 13 }}>
                  {stripLine}
                </Text>
              </View>
              <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: EDITOR.raised, alignItems: 'center', justifyContent: 'center' }}>
                <ChevronUpIcon size={20} color="#FFFFFF" />
              </View>
            </View>
          </GestureDetector>
        ) : (
          <View style={{ height: PANEL_HEIGHTS[tab], backgroundColor: EDITOR.panel, borderTopLeftRadius: 20, borderTopRightRadius: 20, overflow: 'hidden' }}>
            {tab !== 'presets' && (
              <GestureDetector gesture={handleGesture}>
                <View
                  accessible
                  accessibilityRole="button"
                  accessibilityLabel="Put the panel down to see more of the photo"
                  hitSlop={{ top: 6, bottom: 6 }}
                  style={{ height: 22, alignItems: 'center', justifyContent: 'center', paddingTop: 4 }}
                >
                  <View style={{ width: 36, height: 4, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.28)' }} />
                </View>
              </GestureDetector>
            )}
            <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingTop: tab === 'presets' ? 4 : 0, paddingBottom: 20 }} keyboardShouldPersistTaps="handled">
              {panel}
            </ScrollView>
          </View>
        )
      )}

      {alone ? (
        <View style={{ height: insets.bottom }} />
      ) : presetsOpen ? (
        // Presets swap the tools for ✕ and ✓, as Lightroom does (board 214).
        <View style={{ flexDirection: 'row', alignItems: 'center', height: barHeight, paddingBottom: insets.bottom, paddingHorizontal: 8, backgroundColor: EDITOR.background, borderTopWidth: 1, borderTopColor: EDITOR.line }}>
          <IconButton icon={XIcon} label={trying ? 'Put the photo back as it was' : 'Close presets'} onPress={closePresets} size={24} />
          <Text accessibilityRole="header" style={{ flex: 1, textAlign: 'center', color: EDITOR.text, fontSize: 17, fontWeight: '700' }}>
            Presets
          </Text>
          <Pressable
            onPress={keepPreset}
            accessibilityRole="button"
            accessibilityLabel={trying ? `Keep ${trial?.preset.name}` : 'Done'}
            style={({ pressed }) => ({ width: 44, height: 44, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.6 : 1 })}
          >
            <CheckIcon size={26} color={EDITOR.accent} strokeWidth={2.6} />
          </Pressable>
        </View>
      ) : (
        <ToolBar tab={tab} changed={changedTools} height={barHeight} bottom={insets.bottom} width={stage.width} onTool={onTool} />
      )}

      <AddMaskSheet
        visible={addSheet !== null}
        mode={addSheet?.mode ?? 'add'}
        target={addTarget}
        found={{ subject: !!mattes.subject, sky: !!mattes.sky, people: !!mattes.person }}
        finding={finding}
        finder={finderState}
        onClose={() => setAddSheet(null)}
        onPick={(kind) => {
          const asked = addSheet;
          setAddSheet(null);
          if (asked) addPicked.current = { kind, mode: asked.mode, target: asked.target };
        }}
        onClosed={() => {
          const picked = addPicked.current;
          addPicked.current = null;
          if (picked) startPart(picked.kind, picked.mode, picked.target);
        }}
      />
      <FindAskSheet
        what={askFind ? (askFind.kind === 'object' ? 'the object' : askFind.kind === 'people' ? 'people' : `the ${askFind.kind === 'background' ? 'subject' : askFind.kind}`) : null}
        onClose={() => setAskFind(null)}
        onFind={(dontAskAgain) => {
          const asked = askFind;
          setAskFind(null);
          if (dontAskAgain) setEditorPrefs({ findWithoutAsking: true });
          if (!asked) return;
          if (asked.only) void findPartOnly(asked.kind, asked.box, true);
          else void findPart(asked.kind, asked.mode, asked.target, asked.box, true);
        }}
      />
      <GroupsSheet
        visible={groupsOpen}
        groups={allGroups}
        hidden={hiddenGroups}
        current={groupName}
        bringing={bringing}
        onChoose={(name) => {
          chooseGroup(name);
          setGroupsOpen(false);
        }}
        onToggleHidden={toggleHidden}
        onBringIn={() => void bringIn()}
        onClose={() => setGroupsOpen(false)}
      />
      <PresetMenu
        preset={held}
        onPick={onPresetAction}
        onClose={() => setHeld(null)}
        onClosed={() => {
          const next = menuNext.current;
          menuNext.current = null;
          next?.();
        }}
      />
      {confirm.element}
      <RenameSheet
        item={renaming}
        title="Rename preset"
        maxLength={PRESET_NAME_MAX}
        onSave={async (preset, name) => {
          await presets.update(preset.id, { name });
          say(`Renamed to “${name}”`);
        }}
        onClose={() => setRenaming(null)}
      />
      <MoveSheet
        preset={moving}
        groups={ownGroups}
        onMove={async (preset, group) => {
          await presets.update(preset.id, { group });
          say(`Moved “${preset.name}” to ${group}`);
        }}
        onClose={() => setMoving(null)}
      />
      <NewPresetSheet
        visible={presetSheet}
        recipe={history.recipe}
        groups={ownGroups}
        defaultGroup={groupName && ownGroups.includes(groupName) ? groupName : OWN_GROUP}
        onSave={savePreset}
        onClose={() => setPresetSheet(false)}
      />
      <MoreSheet
        visible={moreOpen}
        pasteFrom={clip ? clip.from : null}
        edited={edited}
        histogram={histogramOn}
        asks={!prefs.findWithoutAsking}
        onAsks={(on) => setEditorPrefs({ findWithoutAsking: !on })}
        onPick={onMore}
        onClose={() => setMoreOpen(false)}
        onClosed={afterMore}
      />
      <HistorySheet
        visible={historyOpen}
        steps={history.steps}
        at={history.at}
        versions={versionsUi}
        thumb={lookThumb}
        onGoTo={(id) => {
          commit();
          setTrial(null);
          history.goTo(id);
        }}
        onSaveVersion={saveVersion}
        onUseVersion={applyVersion}
        onDeleteVersion={deleteVersion}
        onClose={() => setHistoryOpen(false)}
      />
      <CopySheet visible={copyOpen} recipe={history.recipe} onCopy={copyChosen} onClose={() => setCopyOpen(false)} />
      <MaskMenuSheet
        mask={history.recipe.masks.find((m) => m.id === maskMenu) ?? null}
        full={history.recipe.masks.length >= MAX_MASKS}
        overlay={prefs.maskOverlay}
        onOverlay={(colour) => {
          setEditorPrefs({ maskOverlay: colour });
          setOverlayOn(true);
        }}
        onPick={onMaskMenu}
        onClose={() => setMaskMenu(null)}
        onClosed={() => {
          const next = maskMenuNext.current;
          maskMenuNext.current = null;
          if (next) setMaskRenaming(next);
        }}
      />
      <RenameSheet
        item={maskRenaming}
        title="Rename mask"
        maxLength={MASK_NAME_MAX}
        onSave={(mask, name) => {
          const now = historyRef.current.recipe.masks.find((m) => m.id === mask.id);
          if (now) changeMask({ ...now, name }, `Rename ${mask.name} to ${name}`);
        }}
        onClose={() => setMaskRenaming(null)}
      />
      <IntroSheet visible={introOpen} onClose={closeIntro} />
      {phone && (
        <ExportSheet
          visible={exportOpen}
          count={1}
          onClose={() => setExportOpen(false)}
          run={async (options, onProgress, signal) => {
            const stem = file.originalName.replace(/.[^.]+$/, '') || 'photo';
            const folder = `${FileSystem.cacheDirectory}photo-edit-${Date.now()}/`;
            try {
              const jpeg = await drawPhonePhoto(assetIdOf(file.key), options, historyRef.current.recipe, (share) => onProgress(0, share));
              if (signal.aborted) return { saved: 0, left: [file.key], problems: [] };
              await FileSystem.makeDirectoryAsync(folder, { intermediates: true });
              const target = `${folder}${stem}-edit.jpg`;
              new File(target).write(jpeg);
              await MediaLibrary.saveToLibraryAsync(target);
              void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
              return { saved: 1, left: [], problems: [] };
            } finally {
              await FileSystem.deleteAsync(folder, { idempotent: true }).catch(() => {});
            }
          }}
        />
      )}
      <SavePhotoSheet
        visible={saveSheet}
        albumName={albumName}
        // A copy from the computer (From the computer) has no album: its edit goes back to the computer by itself.
        canAddToAlbum={file.capabilities.manage && !isShootKey(file.key)}
        size={savedSize}
        progress={progress}
        problem={saveProblem}
        offline={isOffline}
        waitingEdits={waitingEdits}
        originalBytes={file.sizeBytes ?? null}
        onClose={() => setSaveSheet(false)}
        onSave={(where) => void saveCopy(where)}
        onCancel={() => stopSave.current?.abort()}
      />
    </View>
    </TipsContext.Provider>
  );
}

/** Thirds over the photo while Geometry is open, to judge what is upright (board 252). */
function ThirdsGrid() {
  const line = { position: 'absolute' as const, backgroundColor: 'rgba(255,255,255,0.45)' };
  return (
    <View pointerEvents="none" style={{ position: 'absolute', left: 0, top: 0, right: 0, bottom: 0 }}>
      {[1, 2].map((i) => (
        <View key={`v${i}`} style={{ ...line, top: 0, bottom: 0, width: 1, left: `${(i * 100) / 3}%` }} />
      ))}
      {[1, 2].map((i) => (
        <View key={`h${i}`} style={{ ...line, left: 0, right: 0, height: 1, top: `${(i * 100) / 3}%` }} />
      ))}
    </View>
  );
}

/**
 * The tools along the bottom (board 210). Memoised: it draws again only when
 * the open tool, the changed dots or its size change, not on every draft.
 */
const ToolBar = memo(function ToolBar({
  tab,
  changed,
  height,
  bottom,
  width,
  onTool,
}: {
  tab: Tab | null;
  changed: ReadonlySet<Tab>;
  height: number;
  bottom: number;
  width: number;
  onTool: (key: Tab | 'auto') => void;
}) {
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      accessibilityRole="tablist"
      accessibilityLabel="Edit tools"
      style={{ flexGrow: 0, height, backgroundColor: EDITOR.background, borderTopWidth: 1, borderTopColor: EDITOR.line }}
      contentContainerStyle={{ paddingHorizontal: 6, paddingBottom: bottom, minWidth: width }}
    >
      {TOOLS.map(({ key, label, icon: Icon }) => {
        const on = key === tab;
        const dot = key !== 'auto' && changed.has(key);
        return (
          <Pressable
            key={key}
            onPress={() => onTool(key)}
            accessibilityRole={key === 'auto' ? 'button' : 'tab'}
            accessibilityLabel={key === 'auto' ? 'Auto: set the light for this photo' : `${label}${dot ? ', changed' : ''}`}
            accessibilityState={key === 'auto' ? undefined : { selected: on }}
            style={({ pressed }) => ({ width: TOOL_WIDTH, height: TOOL_BAR, alignItems: 'center', justifyContent: 'center', gap: 4, opacity: pressed ? 0.6 : 1 })}
          >
            <View>
              <Icon size={22} color={on ? EDITOR.accent : 'rgba(255,255,255,0.72)'} />
              {dot && <View style={{ position: 'absolute', top: -2, right: -5, width: 6, height: 6, borderRadius: 3, backgroundColor: EDITOR.accent }} />}
            </View>
            <Text numberOfLines={1} style={{ fontSize: 11, fontWeight: on ? '700' : '600', color: on ? EDITOR.text : EDITOR.muted }}>
              {label}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
});

function toolLabel(tab: Tab): string {
  return TOOLS.find((tool) => tool.key === tab)?.label ?? '';
}

/** "Before" and "After" over the photo while comparing. */
function Tag({ text, style }: { text: string; style: { left?: number; right?: number } }) {
  return (
    <View pointerEvents="none" style={{ position: 'absolute', top: 8, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, backgroundColor: 'rgba(0,0,0,0.6)', ...style }}>
      <Text style={{ color: '#FFFFFF', fontSize: 11, fontWeight: '700' }}>{text}</Text>
    </View>
  );
}


function sameCrop(a: CropRect, b: CropRect): boolean {
  return Math.abs(a.x - b.x) < 1e-6 && Math.abs(a.y - b.y) < 1e-6 && Math.abs(a.w - b.w) < 1e-6 && Math.abs(a.h - b.h) < 1e-6;
}
