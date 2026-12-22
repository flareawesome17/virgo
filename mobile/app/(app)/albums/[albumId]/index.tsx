import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { canDrawOriginal } from '@/src/lib/draw-original';
import {
  ActivityIndicator,
  Alert,
  BackHandler,
  Modal,
  PixelRatio,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  SectionList,
  Share,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
// expo-image rather than RN Image: it decodes AVIF (and HEIC) on OS
// versions where the RN one silently renders nothing.
import { RemoteImage, stableCacheKey } from '@/components/RemoteImage';
import { VideoThumbnail } from '@/components/VideoThumbnail';
import { BottomSheet, useShade } from '@/components/BottomSheet';
import { NameSheet } from '@/components/NameSheet';
import { ConfirmSheet } from '@/components/ConfirmSheet';
import { PlayAllBar, RecordingRow } from '@/components/Recordings';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useWindowInsets } from '@/src/lib/window-insets';
import { router, useLocalSearchParams, useNavigation } from 'expo-router';
import { useIsFocused, usePreventRemove } from '@react-navigation/native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { runOnJS, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import * as Haptics from 'expo-haptics';
import * as Clipboard from 'expo-clipboard';
import * as FileSystem from 'expo-file-system/legacy';
import * as MediaLibrary from 'expo-media-library';
import { canSaveToPhotos } from '@/src/lib/photo-permission';
import { downloadOriginal } from '@/src/lib/download-original';
import { safeFileName } from '@/src/lib/safe-file-name';
import { markSavedToDevice } from '@/src/lib/saved-to-device';
import * as WebBrowser from 'expo-web-browser';
import {
  ArrowLeftIcon,
  CheckIcon,
  CircleCheckIcon,
  CopyIcon,
  DownloadIcon,
  ExternalLinkIcon,
  EyeIcon,
  FileIcon,
  FolderInputIcon,
  HeartIcon,
  ImageIcon,
  LinkIcon,
  ListFilterIcon,
  LockIcon,
  MoreHorizontalIcon,
  MusicIcon,
  PlayIcon,
  PlusIcon,
  ShareIcon,
  Trash2Icon,
  UploadIcon,
  VideoIcon,
  XIcon,
} from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import {
  kindOf,
  useAlbum,
  useAlbumFiles,
  useAlbumSections,
  useAssignSection,
  useAuth,
  useCreateSection,
  useDeleteAlbum,
  useDeleteFiles,
  useDeleteSection,
  useRenameSection,
  useReorderSections,
  useSelection,
  useTheme,
  useUpdateAlbum,
  useWorkspace,
} from '@/src/hooks';
import {
  albumShareApi,
  ApiError,
  displaySourceAtLeast,
  longEdgeToCover,
  retentionBadge,
  retentionOf,
  THUMBNAIL_EDGE,
  type ShareMediaKind,
  type ShareLink,
  type PartShareLink,
  type StoredFile,
  type StoredMediaKind,
} from '@/src/api';
import { LoadFailed } from '@/components/LoadFailed';
import { EmptyState } from '@/components/EmptyState';
import { usePlaceholderColor } from '@/components/Form';
import { goBackOr } from '@/components/ScreenHeader';
import { DetailFallback } from '@/components/DetailFallback';
import { ActionSheet, ChoiceSheet } from '@/components/WorkspaceBits';
import {
  DEFAULT_DENSITY,
  HAIRLINE,
  densitiesFor,
  clock,
  toSections,
  type MediaRow,
  type MediaSection,
} from '@/src/lib/media-grid';
import { daySpan } from '@/src/lib/media-days';
import { albumDeleteConsequence } from '@/src/lib/workspaces';
import { PALETTES } from '@/theme';
import { useVideoPlayback } from '@/src/providers/VideoPlayerProvider';
import { useAlbumAudioControls } from '@/src/providers/AlbumAudioProvider';
import { PendingUploads, UploadBar } from '@/components/upload/UploadBar';
import { UploadSourceSheet } from '@/components/upload/UploadSourceSheet';
import { useUploadPicker } from '@/components/upload/useUploadPicker';
import { KeepOfflineSheet } from '@/components/photo-edit/offline-sheet';
import { keepAlbum, keptCopy, keptThumb, releaseAlbum, setKeptWifiOnly, useKeptAlbum } from '@/src/lib/photo-edit/offline/kept-albums';
import { errorLine } from '@/src/lib/say-error';
import { toast, toastError } from '@/src/lib/toast';
import { AlbumReorderSheet } from '@/components/AlbumReorderSheet';
import { fetchedShare, inBatches, newKeys, selectAllCount, stillToFetch } from '@/src/lib/album-selection';

const interop = { className: { target: 'style', nativeStyleToProp: { color: true } } } as const;
cssInterop(ArrowLeftIcon, interop);
cssInterop(CheckIcon, interop);
cssInterop(CircleCheckIcon, interop);
cssInterop(ListFilterIcon, interop);
cssInterop(DownloadIcon, interop);
cssInterop(FileIcon, interop);
cssInterop(FolderInputIcon, interop);
cssInterop(HeartIcon, interop);
cssInterop(ImageIcon, interop);
cssInterop(LinkIcon, interop);
cssInterop(MoreHorizontalIcon, interop);
cssInterop(MusicIcon, interop);
cssInterop(PlayIcon, interop);
cssInterop(PlusIcon, interop);
cssInterop(Trash2Icon, interop);
cssInterop(UploadIcon, interop);
cssInterop(VideoIcon, interop);
cssInterop(XIcon, interop);

/** What the chip row can narrow to: everything, one section, unsorted, or the picks. */
type SectionFilter = 'all' | 'none' | 'picked' | string;
type KindFilter = 'all' | Exclude<StoredMediaKind, 'other'>;

const KINDS: { key: KindFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'image', label: 'Photos' },
  { key: 'video', label: 'Films' },
  { key: 'audio', label: 'Audio' },
];

/**
 * A dot and a word. Tokens rather than hex, so both themes and every contrast
 * check hold.
 */
const STATUS: Record<string, { label: string; dot: string }> = {
  draft: { label: 'Draft', dot: 'bg-muted-foreground' },
  review: { label: 'In review', dot: 'bg-warning' },
  delivered: { label: 'Delivered', dot: 'bg-success' },
};

/** Between two films side by side. */
const FILM_GAP = 12;
/** A chosen tile while the delete that takes it runs. */
const FADED = { opacity: 0.3 } as const;

/** Files per Move request: the API takes up to 500 at a time (AssignSectionDto). */
const MOVE_BATCH = 500;
/** The most files a link to chosen files can hold (MAX_LINK_FILES on the API). */
const MAX_LINK_FILES = 2000;
/** How long "Copied" stands in for Copy link. */
const COPIED_MS = 2000;

/** A photograph in its tile, and the same one stepped in when it is chosen. */
const FULL = { flex: 1 } as const;
const INSET = { position: 'absolute', top: 8, left: 8, right: 8, bottom: 8, borderRadius: 8, overflow: 'hidden' } as const;

const LINK_SCOPE_ROWS: {
  kind: ShareMediaKind;
  label: string;
  singular: string;
  plural: string;
  icon: typeof ImageIcon;
}[] = [
  { kind: 'image', label: 'Photos', singular: 'photo', plural: 'photos', icon: ImageIcon },
  { kind: 'video', label: 'Films', singular: 'film', plural: 'films', icon: VideoIcon },
  { kind: 'audio', label: 'Audio', singular: 'file', plural: 'files', icon: MusicIcon },
];

/** A server sentence when there is one; never a stack trace or a status code. */
function problem(error: unknown): string {
  return errorLine(error);
}

function plural(count: number, one: string, many: string): string {
  return `${count.toLocaleString()} ${count === 1 ? one : many}`;
}

/**
 * One album: its sections, its media by the day it was taken, and what can be
 * done to several files at once.
 *
 * This replaces a front page that previewed eight photographs and sent you to
 * another screen to see the rest, one kind at a time. The grid is here now and
 * mixed — photographs, films and sound together, the way the shoot happened —
 * with kind as a filter rather than three separate rooms, and the album's own
 * sections as the chips across the top.
 */
export default function AlbumScreen() {
  // `link`: from Home's "Send the link" (board 269), which opens the client
  // link sheet straight away.
  const params = useLocalSearchParams<{ albumId: string; picked?: string; link?: string }>();
  const { albumId } = params;
  const { width } = useWindowDimensions();
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const { user } = useAuth();

  const albumQuery = useAlbum(albumId);
  const { data: album, refetch: refetchAlbum } = albumQuery;
  const { data: workspace } = useWorkspace(album?.workspace_id);
  const sectionsQuery = useAlbumSections(albumId);

  // A tap on "your client sent their picks" arrives with ?picked=1, and should
  // open on the picks rather than on everything.
  const [chosenSection, setSection] = useState<SectionFilter>(params.picked ? 'picked' : 'all');
  // A section deleted while it was on screen falls back to everything, rather
  // than leaving the grid filtered to something that no longer exists.
  const section: SectionFilter =
    chosenSection === 'all' ||
    chosenSection === 'none' ||
    chosenSection === 'picked' ||
    !sectionsQuery.isSuccess ||
    sectionsQuery.sections.some((s) => s.id === chosenSection)
      ? chosenSection
      : 'all';
  const [kind, setKind] = useState<KindFilter>('all');
  const [order, setOrder] = useState<'newest' | 'oldest'>('newest');
  const [density, setDensity] = useState(DEFAULT_DENSITY);
  const [refreshing, setRefreshing] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);

  // The title folds away once the photographs are being scrolled, and comes
  // back at the top. A step, not a slide tied to the finger: the list is the
  // thing under the finger, and a header resizing with every pixel of it made
  // the photographs travel at twice the speed of the hand.
  //
  // Not by shrinking the title's height: that laid the grid out again on every
  // frame of the fold, and the photographs shuddered and jumped. The grid
  // slides up over the title with a transform instead, and only once it has
  // arrived does the title leave the layout, in one step, with the grid's
  // height unchanged by it (board 332).
  const [folded, setFolded] = useState(false);
  const [headHeight, setHeadHeight] = useState(0);
  // The title out of the layout: true once a fold has finished.
  const [collapsed, setCollapsed] = useState(false);
  const fold = useSharedValue(0);
  useEffect(() => {
    if (folded) {
      fold.value = withTiming(1, { duration: 220 }, (finished) => {
        if (finished) runOnJS(setCollapsed)(true);
      });
    } else {
      setCollapsed(false);
      fold.value = withTiming(0, { duration: 220 });
    }
  }, [folded, fold]);
  const foldStyle = useAnimatedStyle(
    () => (collapsed ? { height: 0, opacity: 0 } : { opacity: 1 - fold.value }),
    [collapsed],
  );
  const onGridScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
      const y = contentOffset.y;
      // Folded only when there is enough below to stay scrolled once it has:
      // on a short album the list stopped being scrollable, sprang to the top,
      // and the title came straight back.
      const room = contentSize.height - layoutMeasurement.height > headHeight + 80;
      setFolded((was) => (was ? y > 0 : y > 24 && room));
    },
    [headHeight],
  );

  const audio = useAlbumAudioControls();
  // Read by the tap handler, which must not be rebuilt four times a second
  // while something plays: the provider is a new object on every tick.
  const audioRef = useRef(audio);
  useEffect(() => {
    audioRef.current = audio;
  }, [audio]);
  const playingKey = audio.current?.albumId === albumId ? audio.current.key : null;

  const filter = {
    kind: kind === 'all' ? undefined : kind,
    order: order === 'oldest' ? ('oldest' as const) : undefined,
    section: section === 'all' || section === 'picked' ? undefined : section,
    picked: section === 'picked' ? true : undefined,
  };
  const filesQuery = useAlbumFiles(albumId, filter);
  const files = filesQuery.files;

  const selection = useSelection();
  const [selecting, setSelecting] = useState(false);
  // The title is in the layout (not selecting, not folded away): the grid below
  // it reaches past the bottom by the title's height, so that sliding up over
  // the title never leaves a gap under the last row, nor changes the grid's size.
  const lifted = !selecting && !collapsed && headHeight > 0;
  const liftStyle = useAnimatedStyle(
    () =>
      lifted
        ? { marginBottom: -headHeight, transform: [{ translateY: -headHeight * fold.value }] }
        : { marginBottom: 0, transform: [{ translateY: 0 }] },
    [lifted, headHeight],
  );
  /*
   * Select all means the whole list this grid is on — the album, or the open
   * section — not the pages that happen to have loaded (Round 5, board 292).
   * Held as the filter it was tapped under, so changing the filter ends it
   * without an effect to notice.
   */
  const filterKey = `${section}|${kind}|${order}`;
  const [allFor, setAllFor] = useState<string | null>(null);
  const allMode = selecting && allFor === filterKey;
  // Every key Select all has seen, so a page arriving later ticks only what
  // is new, and a file unticked meanwhile stays unticked.
  const allSeen = useRef<Set<string>>(new Set());
  const [moving, setMoving] = useState(false);
  // The recording whose menu is open: pressed and held in the list.
  const [recordingMenu, setRecordingMenu] = useState<StoredFile | null>(null);
  const [naming, setNaming] = useState<{ id?: string; initial: string } | null>(null);
  // "New section…" in the move sheet, waiting for that sheet to finish closing.
  const [nameAfterMove, setNameAfterMove] = useState(false);
  /** `percent` is the file being fetched now, so the bar moves within one. */
  const [saving, setSaving] = useState<{ done: number; total: number; percent: number } | null>(null);
  const insets = useSafeAreaInsets();
  // Set by Cancel, or by leaving the album, to stop after the current file.
  const stopSaving = useRef(false);
  useEffect(
    () => () => {
      stopSaving.current = true;
    },
    [],
  );

  // How far a delete of many has got, for the bar that stands in for the
  // actions while it runs: 500 used to dim the bar and say nothing.
  const [deleteProgress, setDeleteProgress] = useState<{ done: number; total: number } | null>(null);
  const deleteFiles = useDeleteFiles(albumId, {
    onProgress: (done, total) => setDeleteProgress({ done, total }),
  });
  const deletingNow = deleteFiles.isPending;
  const assign = useAssignSection(albumId);
  const createSection = useCreateSection(albumId);
  const renameSection = useRenameSection(albumId);
  const reorderSections = useReorderSections(albumId);
  const deleteSection = useDeleteSection(albumId);
  const updateAlbum = useUpdateAlbum();
  const deleteAlbum = useDeleteAlbum();
  // Sheets, not Alerts. An Android Alert shows three buttons at most, and the
  // album menu had six: Set status, Delete album and Cancel were unreachable,
  // and the dialog couldn’t be dismissed. The section menu lost its middle.
  const [menuOpen, setMenuOpen] = useState(false);
  const [deletingAlbum, setDeletingAlbum] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);
  const [editingDetails, setEditingDetails] = useState(false);
  // Album ⋯ → Edit offline (phone editor round 2, board 220).
  const [offlineOpen, setOfflineOpen] = useState(false);
  const kept = useKeptAlbum(albumId);
  const [sectionMenuFor, setSectionMenuFor] = useState<string | null>(null);

  const isOwner = !!album && !!user && album.user_id === user.id;
  // As the API decides it. View-only members were offered Upload, and every
  // file then failed once they had been sent back to the album.
  const canUpload =
    isOwner || album?.my_access === 'upload' || album?.my_access === 'manage';

  /*
   * Upload opens a short sheet, the sheet opens the phone's picker, and what
   * is chosen starts uploading here. It went to a screen that listed the
   * chosen files by name and waited to be told to start.
   */
  const [uploadOpen, setUploadOpen] = useState(false);
  const uploadPicker = useUploadPicker({
    albumId,
    albumName: album?.name,
    // Only against your own storage when the album is yours: the server bills
    // an upload into somebody else's album to its owner.
    billedToMe: !album || (album.my_access ? album.my_access === 'owner' : isOwner),
  });
  // From the album's own access first: read off the loaded files, a manage
  // collaborator lost the Section controls in an empty or filtered view.
  const access = album?.my_access;
  const canManage = isOwner || access === 'manage' || files.some((file) => file.capabilities.manage);
  // The client link, as the API allows it: the owner, or a member granted
  // 'manage' on this album. Owner-only left a workspace's editors with a
  // finished album and no way to send it.
  const canShare = isOwner || access === 'manage';
  const canDownload =
    isOwner ||
    access === 'download' ||
    access === 'upload' ||
    access === 'manage' ||
    files.some((file) => file.capabilities.download);
  // Selecting is for doing something with what is selected. View-only members
  // could select and were then shown an empty action bar.
  const canSelect = canManage || canDownload;


  // Selection is of what is on screen. Changing the filter underneath it would
  // otherwise leave invisible files chosen, waiting to be deleted by surprise.
  useEffect(() => {
    selection.keepOnly(files.map((file) => file.key));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [files]);

  const densities = densitiesFor(width);
  const columns = densities[density];
  const tile = (width - HAIRLINE * (columns - 1)) / columns;
  // Films go two across in their own shape and recordings one to a row; only
  // the mixed grid and the photographs answer to the pinch.
  const layoutColumns = kind === 'video' ? 2 : kind === 'audio' ? 1 : columns;
  const filmWidth = Math.floor((width - 40 - FILM_GAP) / 2);
  const sections = useMemo(() => toSections(files, layoutColumns), [files, layoutColumns]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    await Promise.all([refetchAlbum(), filesQuery.refetch(), sectionsQuery.refetch()]);
    setRefreshing(false);
  }, [refetchAlbum, filesQuery, sectionsQuery]);

  const changeDensity = useCallback((step: number) => {
    if (kind === 'video' || kind === 'audio') return;
    setDensity((current) => {
      const next = Math.min(Math.max(current + step, 0), densities.length - 1);
      if (next !== current) void Haptics.selectionAsync();
      return next;
    });
  }, [densities.length, kind]);

  /**
   * Pinch between 2, 3 and 5 across, or 3, 4 and 6 on a tablet — one step per
   * gesture, decided on release.
   */
  const pinch = useMemo(
    () =>
      Gesture.Pinch().onEnd((event) => {
        const step = event.scale > 1.15 ? -1 : event.scale < 0.87 ? 1 : 0;
        if (step !== 0) runOnJS(changeDensity)(step);
      }),
    [changeDensity],
  );

  const { clear: clearSelection, toggle: toggleKey, setMany: setManyKeys } = selection;
  const leaveSelection = useCallback(() => {
    clearSelection();
    setSelecting(false);
    setAllFor(null);
  }, [clearSelection]);

  /*
   * Android's back button ends a selection before it leaves the album, as
   * the ✕ in the selection bar does: it left the album and the picked files
   * with it. Only while this screen has focus, so a photo opened on top keeps
   * its own back. Not while files are being saved: that has its own guard.
   */
  const focused = useIsFocused();
  useEffect(() => {
    if (!focused || !selecting || saving) return undefined;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      leaveSelection();
      return true;
    });
    return () => subscription.remove();
  }, [focused, selecting, saving, leaveSelection]);

  /*
   * Leaving while files are being saved to the phone stopped the saving
   * after the current file, without a word. Back — the arrow, a swipe or
   * Android's button — asks first.
   */
  const navigation = useNavigation();
  usePreventRemove(saving !== null, ({ data }) => {
    Alert.alert(
      'Stop saving to Photos?',
      'The files saved so far stay in Photos. The rest won’t be saved.',
      [
        { text: 'Keep saving', style: 'cancel' },
        {
          text: 'Stop and leave',
          style: 'destructive',
          onPress: () => {
            stopSaving.current = true;
            navigation.dispatch(data.action);
          },
        },
      ],
    );
  });

  const { open: openFilm } = useVideoPlayback();

  /** The filter the grid is on, for rooms that must read the same pages. */
  const roomQuery = useMemo(() => {
    const parts: string[] = [];
    if (filter.section) parts.push(`section=${encodeURIComponent(filter.section)}`);
    if (filter.order) parts.push(`order=${filter.order}`);
    if (filter.picked) parts.push('picked=1');
    return parts.join('&');
  }, [filter.section, filter.order, filter.picked]);

  const open = useCallback(
    async (file: StoredFile) => {
      const key = encodeURIComponent(file.key);
      const rest = roomQuery ? `&${roomQuery}` : '';
      switch (kindOf(file.contentType)) {
        case 'image': {
          // The viewer asks for exactly this grid's filter, so it reads the
          // pages already loaded instead of starting again at page one.
          const kindParam = filter.kind ? `&kind=${filter.kind}` : '';
          router.push(`/albums/${albumId}/viewer?key=${key}${kindParam}${rest}`);
          return;
        }
        case 'video':
          // Straight into the player, with this grid's films after it. It
          // opened the Films room and then the player from there: two screens
          // to watch one film, and Back landed in a room never asked for.
          openFilm(
            file,
            files.filter((f) => kindOf(f.contentType) === 'video'),
          );
          return;
        case 'audio': {
          // Played where it is, into the bar every screen has. It opened a
          // room of its own to play one recording, and Back was how you got
          // to the next.
          const player = audioRef.current;
          if (player.current?.key === file.key) {
            player.toggle();
            return;
          }
          const recordings = files.filter((f) => kindOf(f.contentType) === 'audio');
          player.playQueue(
            recordings,
            Math.max(recordings.findIndex((f) => f.key === file.key), 0),
            album?.name ?? 'Virgo album',
            album?.cover_url ?? null,
          );
          return;
        }
        default:
          if (file.url) await WebBrowser.openBrowserAsync(file.url);
      }
    },
    [albumId, roomQuery, filter.kind, files, openFilm, album?.name, album?.cover_url],
  );

  /*
   * The tile handlers read what they need through a ref, so each is one
   * function for the life of the screen (Round 5, board 305). They were
   * rebuilt with every tick — `selection` is a new object each time — which
   * made them a new prop for every memoised tile, and ticking one photograph
   * redrew every tile mounted.
   */
  const tileState = useRef({ selecting, canSelect, open });
  useEffect(() => {
    tileState.current = { selecting, canSelect, open };
  }, [selecting, canSelect, open]);

  const onTile = useCallback(
    (file: StoredFile) => {
      if (tileState.current.selecting) toggleKey(file.key);
      else void tileState.current.open(file);
    },
    [toggleKey],
  );

  const onLongTile = useCallback(
    (file: StoredFile) => {
      const { selecting: picking, canSelect: mayPick } = tileState.current;
      // A recording, held: a menu about that recording. It went into
      // selecting, where the row changed its number for a ring and nothing
      // said what could be done with it.
      if (!picking && kindOf(file.contentType) === 'audio') {
        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
        setRecordingMenu(file);
        return;
      }
      if (!mayPick) return;
      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      setSelecting(true);
      toggleKey(file.key);
    },
    [toggleKey],
  );

  const selectedFiles = useMemo(
    () => files.filter((file) => selection.has(file.key)),
    [files, selection],
  );

  // ── Select all (board 292) ───────────────────────────────────────────────

  const listTotal = filesQuery.total;
  const listComplete = !filesQuery.hasNextPage;
  const gettingRest = allMode && !listComplete;
  const shownCount = allMode
    ? selectAllCount({ selected: selection.count, loaded: files.length, total: listTotal, complete: listComplete })
    : selection.count;
  // Every file on this list is chosen: Select all becomes Clear.
  const everything = listTotal > 0 && shownCount >= listTotal && (allMode || listComplete);

  const selectAll = () => {
    const keys = files.map((file) => file.key);
    allSeen.current = new Set(keys);
    setManyKeys(keys, true);
    setAllFor(filterKey);
  };

  const clearAll = () => {
    clearSelection();
    setAllFor(null);
  };

  // Each page that arrives while Select all is on is ticked as it lands.
  useEffect(() => {
    if (!allMode) return;
    const arrived = newKeys(
      files.map((file) => file.key),
      allSeen.current,
    );
    if (arrived.length === 0) return;
    for (const key of arrived) allSeen.current.add(key);
    setManyKeys(arrived, true);
  }, [allMode, files, setManyKeys]);

  // And the rest of the list is fetched, page after page, until there is no
  // more. Stops on a failure, for Try again to pick up.
  const { hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage } = filesQuery;
  useEffect(() => {
    if (!allMode || !hasNextPage || isFetchingNextPage || isFetchNextPageError) return;
    void fetchNextPage();
  }, [allMode, hasNextPage, isFetchingNextPage, isFetchNextPageError, fetchNextPage]);

  // ── Bulk actions ─────────────────────────────────────────────────────────

  const confirmDeleteSelection = () => {
    const count = selection.count;
    Alert.alert(
      `Delete ${plural(count, 'file', 'files')}?`,
      'They are removed from storage for good, along with their previews. This cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: () => {
            setDeleteProgress({ done: 0, total: count });
            deleteFiles.mutate(selection.keys(), {
              onSettled: () => setDeleteProgress(null),
              onSuccess: (result) => {
                void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                leaveSelection();
                if (result.failed > 0) {
                  Alert.alert(
                    'Some files were not deleted',
                    `${plural(result.deleted, 'file was', 'files were')} deleted. ${plural(result.failed, 'is', 'are')} still there — try those again.`,
                  );
                }
              },
              onError: (error) => Alert.alert('Couldn’t delete', problem(error)),
            });
          },
        },
      ],
    );
  };

  const moveSelection = async (sectionId: string | null) => {
    setMoving(false);
    // In runs the API takes, one after another: Select all can choose a
    // whole album, and a request over 500 was refused whole.
    try {
      for (const keys of inBatches(selection.keys(), MOVE_BATCH)) {
        await assign.mutateAsync({ keys, sectionId });
      }
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      leaveSelection();
    } catch (error) {
      Alert.alert('Couldn’t move', problem(error));
    }
  };

  /**
   * Link, on the selection bar. Everything in a section is that section's
   * link, and everything in the album is the album's own client link; a link
   * to chosen files holds up to 2,000 of them.
   */
  const linkSelection = () => {
    const named = section !== 'all' && section !== 'none' && section !== 'picked';
    if (everything && named && kind === 'all') {
      void sharePart({ sectionId: section });
      return;
    }
    if (everything && section === 'all' && kind === 'all') {
      void openLinkSheet();
      return;
    }
    if (selection.count > MAX_LINK_FILES) {
      Alert.alert(
        'Too many for one link',
        `A link to chosen files holds up to ${MAX_LINK_FILES.toLocaleString()}. To send the whole album, use Client link.`,
      );
      return;
    }
    void sharePart({ keys: selection.keys() });
  };

  /**
   * Saves the selection to the phone's photo library, one file at a time.
   *
   * Sequential on purpose: these are originals, often tens of megabytes, on
   * mobile data. Running them in parallel is how every one of them times out.
   */
  const saveSelection = async () => {
    const downloadable = selectedFiles.filter(
      (file) => file.capabilities.download && (file.downloadUrl ?? file.url),
    );
    // Photos takes photographs and films and nothing else. Audio and PDFs
    // used to be downloaded, refused by the library, and counted as failures
    // "on an unsteady connection" — which sent people off to fix their signal.
    const targets = downloadable.filter(
      (file) => file.contentType?.startsWith('image/') || file.contentType?.startsWith('video/'),
    );
    const skipped = downloadable.length - targets.length;
    if (targets.length === 0) {
      if (skipped > 0) {
        Alert.alert(
          'Nothing to save to Photos',
          'Photos only holds photos and videos. Audio and documents can be downloaded from Virgo on the web.',
        );
      }
      return;
    }
    if (!(await canSaveToPhotos('these files'))) return;
    let saved = 0;
    let tried = 0;
    stopSaving.current = false;
    setSaving({ done: 0, total: targets.length, percent: 0 });
    for (const file of targets) {
      if (stopSaving.current) break;
      // Never `.` or `..`: after the cache folder those are the folder itself
      // (or the one above), and the delete below would take all of it.
      const name = safeFileName(file.originalName, file.contentType);
      // Photos names the picture after this file, so it is the camera's name;
      // a timestamp in front of it ended up in the phone's gallery. One file
      // at a time, each removed before the next, so two of a name never meet.
      const target = `${FileSystem.cacheDirectory}${name}`;
      try {
        await downloadOriginal((file.downloadUrl ?? file.url) as string, target, {
          sizeBytes: file.sizeBytes,
          // Photographs in parts; a film whole (see download-original.ts).
          split: Boolean(file.contentType?.startsWith('image/')),
          onProgress: (percent) =>
            setSaving({ done: tried, total: targets.length, percent }),
        });
        await MediaLibrary.saveToLibraryAsync(target);
        markSavedToDevice([file.key]);
        saved += 1;
      } catch {
        // Counted below; one failure must not stop the rest.
      }
      await FileSystem.deleteAsync(target, { idempotent: true }).catch(() => {});
      tried += 1;
      setSaving({ done: tried, total: targets.length, percent: 0 });
    }
    const stopped = tried < targets.length;
    setSaving(null);
    leaveSelection();
    if (stopped) {
      Alert.alert(
        'Stopped',
        `${plural(saved, 'file was', 'files were')} saved before you stopped. The rest were left alone.`,
      );
      return;
    }
    const skippedNote =
      skipped > 0
        ? ` ${plural(skipped, 'file was', 'files were')} left out — Photos only holds photos and videos.`
        : '';
    if (saved === targets.length && skipped === 0) {
      toast(`${plural(saved, 'file', 'files')} saved to Photos`);
      return;
    }
    Alert.alert(
      saved === targets.length ? 'Saved' : 'Saved some',
      (saved === targets.length
        ? `${plural(saved, 'file is', 'files are')} in your library.`
        : `${saved} of ${targets.length} saved. The rest couldn’t be downloaded — try them again on a steadier connection.`) +
        skippedNote,
    );
  };

  const setCover = () => {
    const photo = selectedFiles[0];
    if (!photo) return;
    updateAlbum.mutate(
      { id: albumId, cover_key: photo.key },
      {
        onSuccess: () => {
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          leaveSelection();
        },
        // One tap, nothing to fill in: say it in a toast, with the same tap again.
        onError: (error) => toastError('Couldn’t set the cover', error, setCover),
      },
    );
  };

  // ── Sections ─────────────────────────────────────────────────────────────

  const saveName = (name: string) => {
    const target = naming;
    setNaming(null);
    if (!target || !name.trim()) return;
    if (target.id) {
      renameSection.mutate(
        { id: target.id, name },
        { onError: (error) => Alert.alert('Couldn’t rename', problem(error)) },
      );
    } else {
      createSection.mutate(name, {
        onSuccess: (created) => {
          // Created from the move sheet: file the selection there straight away.
          if (selecting && selection.count > 0) void moveSelection(created.id);
          else setSection(created.id);
        },
        onError: (error) => Alert.alert('Couldn’t add the section', problem(error)),
      });
    }
  };

  /*
   * Every section in one sheet, moved by arrows and saved once on Done
   * (Round 5, board 294). It was Move left and Move right in each chip's
   * menu, a save per step. A fresh sheet per opening, from the order now.
   */
  const [reordering, setReordering] = useState(false);
  const [reorderRound, setReorderRound] = useState(0);
  const openReorder = () => {
    setReorderRound((n) => n + 1);
    setReordering(true);
  };
  const saveOrder = (ids: string[]) =>
    reorderSections.mutate(ids, {
      onError: (error) => toastError('Couldn’t reorder the sections', error, () => saveOrder(ids)),
    });

  const sectionMenu = (id: string) => {
    const current = sectionsQuery.sections.find((s) => s.id === id);
    if (!current || !canManage) return;
    void Haptics.selectionAsync();
    setSectionMenuFor(id);
  };

  const menuSection = sectionsQuery.sections.find((s) => s.id === sectionMenuFor);
  const canReorder = sectionsQuery.sections.length > 1;
  const sectionActions = menuSection
    ? [
        ...(canShare
          ? [{ label: 'Client link…', onPress: () => void sharePart({ sectionId: menuSection.id }) }]
          : []),
        { label: 'Rename', onPress: () => setNaming({ id: menuSection.id, initial: menuSection.name }) },
        ...(canReorder ? [{ label: 'Reorder sections…', onPress: openReorder }] : []),
        {
          label: 'Delete section',
          destructive: true,
          onPress: () =>
            Alert.alert(
              `Delete “${menuSection.name}”?`,
              'Only the section goes. Its files stay in the album, unsorted.',
              [
                { text: 'Cancel', style: 'cancel' },
                {
                  text: 'Delete',
                  style: 'destructive',
                  onPress: () =>
                    deleteSection.mutate(menuSection.id, {
                      onError: (error) => Alert.alert('Couldn’t delete', problem(error)),
                    }),
                },
              ],
            ),
        },
      ]
    : [];

  // ── Album menu, client link ──────────────────────────────────────────────

  const [linkOpen, setLinkOpen] = useState(false);
  const [linkKinds, setLinkKinds] = useState<ShareMediaKind[]>(['image', 'video', 'audio']);
  const [linking, setLinking] = useState(false);
  // The link already issued, if any: shown until it is turned off.
  const [existingLink, setExistingLink] = useState<ShareLink | null>(null);
  // Links to a section or a selection, listed in the sheet to copy or turn off.
  const [parts, setParts] = useState<PartShareLink[]>([]);
  const [partLinking, setPartLinking] = useState(false);

  // Whether a link is on, for the dot on the button. It was only known once
  // the sheet had been opened.
  useEffect(() => {
    if (!canShare) return;
    let live = true;
    albumShareApi.get(albumId).then(
      (link) => {
        if (live) setExistingLink(link ?? null);
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [albumId, canShare]);

  const openLinkSheet = async () => {
    // On its own: a failure here must not keep the album's own link from showing.
    void albumShareApi.parts(albumId).then(setParts, () => setParts([]));
    try {
      const existing = await albumShareApi.get(albumId);
      if (existing) {
        setExistingLink(existing);
        if (existing.kinds?.length) setLinkKinds(existing.kinds);
      }
    } catch {
      // No link yet, or the lookup failed: everything ticked is the right start.
    }
    setLinkOpen(true);
  };

  // From Home's "Send the link": open the sheet once the album says it may
  // be shared, and once only, so Back to the album does not open it again.
  const linkAsked = params.link === '1';
  const [linkShown, setLinkShown] = useState(false);
  useEffect(() => {
    if (!linkAsked || linkShown || !canShare) return;
    setLinkShown(true);
    void openLinkSheet();
    // openLinkSheet is re-made each render and reads only albumId.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkAsked, linkShown, canShare]);

  // "Copied" in place of Copy link for two seconds (board 293): a buzz was
  // the only sign before, and a phone on silent gave none.
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
    },
    [],
  );
  const copyLink = async (url: string) => {
    await Clipboard.setStringAsync(url);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setCopiedUrl(url);
    if (copiedTimer.current) clearTimeout(copiedTimer.current);
    copiedTimer.current = setTimeout(() => setCopiedUrl(null), COPIED_MS);
  };

  /** The link in the browser, as the client will see it. */
  const openLinkUrl = (url: string) => void WebBrowser.openBrowserAsync(url).catch(() => {});

  const shareLinkUrl = (url: string) =>
    void Share.share(
      Platform.OS === 'ios'
        ? { url, message: album?.name ?? 'Album' }
        : { message: `${album?.name ?? 'Album'} — ${url}` },
    );

  const createLink = async () => {
    if (linking || linkKinds.length === 0) return;
    setLinking(true);
    const updating = !!existingLink;
    try {
      const link = await albumShareApi.create(albumId, linkKinds);
      setExistingLink(link);
      if (updating) {
        setLinkOpen(false);
        // The same link: what was sent before now shows the new choice.
        toast('Link updated');
      } else {
        // The sheet stays, now with the link in it and Copy, Share and Open
        // under it: a dialog with the URL had to be dismissed to do anything.
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        toast('Client link ready');
      }
    } catch (error) {
      Alert.alert('Couldn’t create the link', problem(error));
    } finally {
      setLinking(false);
    }
  };

  const revokeLink = () =>
    Alert.alert(
      'Turn off the client link?',
      'Anyone holding it loses access straight away. You can make a new one after.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Turn off',
          style: 'destructive',
          onPress: async () => {
            try {
              const { revoked } = await albumShareApi.revoke(albumId);
              setExistingLink(null);
              toast(revoked ? 'Client link turned off' : 'There was no link to turn off');
            } catch (error) {
              Alert.alert('Couldn’t turn it off', problem(error));
            }
          },
        },
      ],
    );

  /** "Ceremony · 42 files", or "3 files selected". */
  const partLabel = (part: PartShareLink) =>
    part.scope === 'section'
      ? `${part.sectionName ?? 'A section'} · ${plural(part.fileCount, 'file', 'files')}`
      : `${plural(part.fileCount, 'file', 'files')} selected`;

  /**
   * A client link to just a selection or one section, rather than the album.
   * The same section or the same files asked for again give back the link
   * already made.
   */
  const sharePart = async (part: { sectionId: string } | { keys: string[] }) => {
    if (partLinking) return;
    setPartLinking(true);
    try {
      const link = await albumShareApi.createPart(albumId, part);
      Alert.alert(
        link.scope === 'section' ? `Link to ${link.sectionName ?? 'the section'}` : `Link to ${plural(link.fileCount, 'file', 'files')}`,
        `${link.url}\n\nOnly these, nothing else in the album. Turn it off any time from Client link.`,
        [
          { text: 'Copy link', onPress: () => void copyLink(link.url) },
          { text: 'Share…', onPress: () => shareLinkUrl(link.url) },
          { text: 'Done', style: 'cancel' },
        ],
      );
    } catch (error) {
      Alert.alert('Couldn’t make the link', problem(error));
    } finally {
      setPartLinking(false);
    }
  };

  const revokePart = (part: PartShareLink) =>
    Alert.alert(
      'Turn off this link?',
      `Anyone opening the link to ${partLabel(part)} loses access straight away. The album’s other links keep working.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Turn off',
          style: 'destructive',
          onPress: async () => {
            try {
              await albumShareApi.revokePart(albumId, part.id);
              setParts((current) => current.filter((p) => p.id !== part.id));
            } catch (error) {
              Alert.alert('Couldn’t turn it off', problem(error));
            }
          },
        },
      ],
    );

  const setStatus = (status: 'draft' | 'review' | 'delivered') =>
    updateAlbum.mutate(
      { id: albumId, status },
      { onError: (error) => Alert.alert('Couldn’t update the album', problem(error)) },
    );

  // Asks for the password (and the emailed code with two-factor on) first.
  const confirmDeleteAlbum = () => setDeletingAlbum(true);

  const albumMenu = () => setMenuOpen(true);

  // Owner-only, like the server: a collaborator was offered all of these and
  // every one came back "Album not found".
  const albumActions = [
    { label: 'Edit name and description', onPress: () => setEditingDetails(true) },
    { label: 'Client link…', onPress: () => void openLinkSheet() },
    // Only when there is one to turn off (board 293).
    ...(existingLink ? [{ label: 'Turn off client link', onPress: revokeLink }] : []),
    ...(canReorder ? [{ label: 'Reorder sections…', onPress: openReorder }] : []),
    {
      label: 'Choose cover',
      onPress: () => {
        setSelecting(true);
        Alert.alert('Choose a cover', 'Select one photograph, then tap Cover.');
      },
    },
    { label: 'Set status', onPress: () => setStatusOpen(true) },
    // It could only be chosen once, when the album was made.
    { label: 'Keep the files…', onPress: () => router.push(`/albums/${albumId}/retention`) },
    { label: kept ? 'Offline editing…' : 'Edit offline…', onPress: () => setOfflineOpen(true) },
    { label: 'Delete album', destructive: true, onPress: confirmDeleteAlbum },
  ];

  const saveDetails = (name: string, description: string) =>
    updateAlbum.mutate(
      { id: albumId, name, description },
      {
        onSuccess: () => setEditingDetails(false),
        onError: (error) => Alert.alert('Couldn’t save the album', problem(error)),
      },
    );

  // ── Rendering ────────────────────────────────────────────────────────────

  const renderRow = useCallback(
    ({ item: row, index, section: day }: { item: MediaRow; index: number; section: MediaSection }) => {
      // Recordings: rows of one card, a day to a card.
      if (kind === 'audio') {
        const file = row.items[0];
        const active = playingKey === file.key;
        return (
          <View className="px-5">
            <AlbumRecordingRow
              file={file}
              number={row.firstIndex + 1}
              first={index === 0}
              last={index === day.data.length - 1}
              active={active}
              // Only the one playing hears about play and pause, so the rest
              // are left alone when it changes.
              playing={active && audio.playing}
              loading={active && audio.loading}
              selecting={selecting}
              selected={selection.has(file.key)}
              onPress={onTile}
              onLongPress={onLongTile}
            />
          </View>
        );
      }
      // Films: two across, in their own shape, each with its name and length.
      if (kind === 'video') {
        return (
          <View className="flex-row px-5" style={{ gap: FILM_GAP, marginBottom: 16 }}>
            {row.items.map((file, column) => (
              <View key={file.key} style={deletingNow && selection.has(file.key) ? FADED : undefined}>
                <FilmCard
                  file={file}
                  width={filmWidth}
                  index={row.firstIndex + column}
                  selecting={selecting}
                  selected={selection.has(file.key)}
                  onPress={onTile}
                  onLongPress={onLongTile}
                />
              </View>
            ))}
          </View>
        );
      }
      return (
        <View className="flex-row" style={{ gap: HAIRLINE, marginBottom: HAIRLINE }}>
          {row.items.map((file, column) => (
            <View key={file.key} style={deletingNow && selection.has(file.key) ? FADED : undefined}>
              <MediaTile
                file={file}
                size={tile}
                index={row.firstIndex + column}
                selecting={selecting}
                selected={selection.has(file.key)}
                onPress={onTile}
                onLongPress={onLongTile}
              />
            </View>
          ))}
          {row.items.length < columns &&
            Array.from({ length: columns - row.items.length }).map((_, gap) => (
              <View key={`gap-${gap}`} style={{ width: tile, height: tile }} />
            ))}
        </View>
      );
    },
    [
      kind, tile, columns, filmWidth, selecting, selection, onTile, onLongTile,
      playingKey, audio.playing, audio.loading, deletingNow,
    ],
  );

  const renderDay = useCallback(
    ({ section: day }: { section: MediaSection }) => {
      const dayFiles = day.data.flatMap((row) => row.items);
      const span = daySpan(dayFiles);
      const allChosen = dayFiles.every((file) => selection.has(file.key));
      const count =
        kind === 'video'
          ? plural(dayFiles.length, 'film', 'films')
          : kind === 'audio'
            ? plural(dayFiles.length, 'recording', 'recordings')
            : kind === 'image'
              ? plural(dayFiles.length, 'photo', 'photos')
              : plural(dayFiles.length, 'item', 'items');
      return (
        <View className="bg-background px-5 pt-4 pb-2.5 flex-row items-baseline gap-2">
          <Text className="text-foreground text-body leading-5 font-bold" accessibilityRole="header">
            {day.title}
          </Text>
          <Text className="text-muted-foreground text-meta leading-[18px] flex-1" numberOfLines={1}>
            {count}
            {span && !selecting ? ` · ${span}` : ''}
          </Text>
          {selecting && (
            <Pressable
              onPress={() => selection.setMany(dayFiles.map((file) => file.key), !allChosen)}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel={`${allChosen ? 'Deselect' : 'Select'} everything from ${day.title}`}
              className="active:opacity-60"
            >
              <Text className="text-primary text-body font-semibold">
                {allChosen ? 'Clear day' : 'Select day'}
              </Text>
            </Pressable>
          )}
        </View>
      );
    },
    [selecting, selection, kind],
  );

  // A spinner was all this ever showed without the album — forever, for one
  // that was deleted, one shared no longer, or a phone with no signal.
  if (!album) {
    return (
      <DetailFallback
        title="Album"
        what="this album"
        gone="It was deleted, or it is no longer shared with you."
        error={albumQuery.error}
        failed={albumQuery.isError || albumQuery.isPaused}
        onRetry={() => void refetchAlbum()}
      />
    );
  }

  const status = STATUS[album.status] ?? STATUS.draft;
  const albumCounts = sectionsQuery.counts;

  // What can be done with the one recording that was pressed and held.
  const held = recordingMenu;
  const recordingActions = held
    ? [
        {
          label: playingKey === held.key && audio.playing ? 'Pause it' : 'Play it',
          onPress: () => onTile(held),
        },
        ...(canShare
          ? [{ label: 'Make a client link to it', onPress: () => void sharePart({ keys: [held.key] }) }]
          : []),
        ...(canManage
          ? [
              {
                label: 'Move it to a section…',
                onPress: () => {
                  selection.setMany([held.key], true);
                  setSelecting(true);
                  setMoving(true);
                },
              },
            ]
          : []),
        ...(canSelect
          ? [
              {
                label: 'Select it, to pick more',
                onPress: () => {
                  selection.setMany([held.key], true);
                  setSelecting(true);
                },
              },
            ]
          : []),
      ]
    : [];
  const retention = retentionBadge(retentionOf(album));
  const countsLine =
    [
      albumCounts.image ? plural(albumCounts.image, 'photo', 'photos') : null,
      albumCounts.video ? plural(albumCounts.video, 'film', 'films') : null,
      albumCounts.audio ? plural(albumCounts.audio, 'recording', 'recordings') : null,
    ]
      .filter(Boolean)
      .join(' · ') || 'Empty';
  // What the filter button says when it is narrowing anything.
  const narrowed =
    kind !== 'all' ? (KINDS.find((k) => k.key === kind)?.label ?? null) : order === 'oldest' ? 'Oldest' : null;
  const recordings = kind === 'audio' ? files : [];
  const counts = filesQuery.counts;
  const onlyOnePhoto =
    selectedFiles.length === 1 && kindOf(selectedFiles[0].contentType) === 'image';
  // Nothing acts on part of a selection that says it is all: the actions wait,
  // dimmed, until Select all has the whole list (board 292).
  const busy = deleteFiles.isPending || assign.isPending || !!saving || gettingRest;
  // The section the grid is narrowed to, by name, for "All 240 in Reception".
  // Not with a kind chosen too: "All 120 in Reception" would be its photos.
  const openSectionName =
    section !== 'all' && section !== 'none' && section !== 'picked' && kind === 'all'
      ? (sectionsQuery.sections.find((s) => s.id === section)?.name ?? null)
      : null;

  const chips: { key: SectionFilter; label: string; count: number; icon?: 'heart' }[] = [
    { key: 'all', label: 'All', count: sectionsQuery.total },
    ...sectionsQuery.sections.map((s) => ({ key: s.id, label: s.name, count: s.count })),
    ...(sectionsQuery.sections.length > 0 && sectionsQuery.unsorted > 0
      ? [{ key: 'none', label: 'Unsorted', count: sectionsQuery.unsorted }]
      : []),
    ...(sectionsQuery.picked > 0
      ? [{ key: 'picked', label: 'Client picks', count: sectionsQuery.picked, icon: 'heart' as const }]
      : []),
  ];

  const emptyMessage =
    sectionsQuery.total === 0
      ? null
      : section === 'picked'
        ? 'Nothing picked yet. When your client chooses from the delivery link, their picks appear here.'
        : section !== 'all'
          ? 'Nothing in this section yet. Select files under All and choose Move to file them here.'
          : `No ${KINDS.find((k) => k.key === kind)?.label.toLowerCase() ?? 'files'} here.`;

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background">
      {/* ── The bar: the selection when there is one, else the album ── */}
      {selecting ? (
        <View>
          <View className="px-2 pt-1 pb-1 flex-row items-center gap-1">
            <Pressable
              onPress={leaveSelection}
              accessibilityRole="button"
              accessibilityLabel="Stop selecting"
              className="w-11 h-11 items-center justify-center active:opacity-60"
            >
              <XIcon size={22} className="text-foreground" />
            </Pressable>
            <Text
              className="flex-1 text-foreground text-heading leading-6 font-bold"
              numberOfLines={1}
              accessibilityLiveRegion="polite"
            >
              {shownCount === 0
                ? 'Select files'
                : everything && openSectionName
                  ? `All ${shownCount.toLocaleString()} in ${openSectionName}`
                  : `${shownCount.toLocaleString()} selected`}
            </Text>
            <Pressable
              onPress={everything ? clearAll : selectAll}
              disabled={listTotal === 0 && files.length === 0}
              accessibilityRole="button"
              accessibilityLabel={
                everything
                  ? 'Clear the selection'
                  : openSectionName
                    ? `Select all ${listTotal.toLocaleString()} in ${openSectionName}`
                    : `Select all ${listTotal.toLocaleString()}`
              }
              className="h-11 px-3 justify-center active:opacity-60"
            >
              <Text className="text-primary text-body font-semibold">{everything ? 'Clear' : 'Select all'}</Text>
            </Pressable>
          </View>
          {/* The rest of the list on its way, so that all means all. */}
          {gettingRest ? (
            <View
              className="mx-4 mb-2 rounded-2xl border border-border bg-card px-3.5 py-2.5"
              accessibilityLiveRegion="polite"
            >
              {isFetchNextPageError ? (
                <View className="flex-row items-center gap-3">
                  <Text className="flex-1 text-foreground text-meta">
                    Couldn’t get the other {stillToFetch(listTotal, files.length).toLocaleString()}. Save, Link, Move
                    and Delete wait until every one is in.
                  </Text>
                  <Pressable
                    onPress={() => void fetchNextPage()}
                    accessibilityRole="button"
                    className="min-h-[44px] px-2 justify-center active:opacity-60"
                  >
                    <Text className="text-primary text-body font-semibold">Try again</Text>
                  </Pressable>
                </View>
              ) : (
                <>
                  <Text className="text-foreground text-meta" numberOfLines={2}>
                    Getting the other {stillToFetch(listTotal, files.length).toLocaleString()} so every one is
                    included…
                  </Text>
                  <View className="h-1 rounded-full bg-muted mt-2 overflow-hidden">
                    <View
                      className="h-1 rounded-full bg-primary"
                      style={{ width: `${Math.round(fetchedShare(listTotal, files.length) * 100)}%` }}
                    />
                  </View>
                </>
              )}
            </View>
          ) : null}
        </View>
      ) : (
        <>
          <View className="pl-5 pr-2 pt-2 pb-1 flex-row items-center gap-1">
            {/* The back button every pushed screen has (ScreenHeader's), lined
                up with the album's name below it. */}
            <Pressable
              onPress={() => goBackOr('/albums')}
              accessibilityRole="button"
              accessibilityLabel="Go back"
              className="w-11 h-11 rounded-xl bg-secondary items-center justify-center active:scale-[0.97]"
            >
              <ArrowLeftIcon size={18} className="text-foreground" />
            </Pressable>
            {/* Once the title below has folded away, the album is named here,
                and what was under it moves up beside it. */}
            <View className="flex-1 min-w-0 ml-2">
              {folded ? (
                <>
                  <Text className="text-foreground text-control leading-5 font-bold" numberOfLines={1}>
                    {album.name}
                  </Text>
                  <Text className="text-muted-foreground text-meta leading-4" numberOfLines={1}>
                    {countsLine}
                  </Text>
                </>
              ) : null}
            </View>
            {/* The client link too: it is how the album is sent, and it went
                with the title as soon as the photographs were scrolled. */}
            {folded && canShare && (
              <Pressable
                onPress={openLinkSheet}
                accessibilityRole="button"
                accessibilityLabel={existingLink ? 'Client link, on' : 'Client link'}
                className="w-11 h-11 items-center justify-center active:opacity-60"
              >
                <LinkIcon size={21} className="text-foreground" />
                {existingLink ? <View className="absolute right-2 top-2.5 w-[7px] h-[7px] rounded-full bg-success" /> : null}
              </Pressable>
            )}
            {folded && canUpload && (
              <Pressable
                onPress={() => setUploadOpen(true)}
                accessibilityRole="button"
                accessibilityLabel="Upload"
                className="w-11 h-11 items-center justify-center active:opacity-60"
              >
                <UploadIcon size={21} className="text-foreground" />
              </Pressable>
            )}
            {folded && files.length > 0 && canSelect && (
              <Pressable
                onPress={() => setSelecting(true)}
                accessibilityRole="button"
                accessibilityLabel="Select files"
                className="w-11 h-11 items-center justify-center active:opacity-60"
              >
                <CircleCheckIcon size={21} className="text-foreground" />
              </Pressable>
            )}
            {isOwner && (
              <Pressable
                onPress={albumMenu}
                accessibilityRole="button"
                accessibilityLabel="Album options"
                className="w-11 h-11 items-center justify-center active:opacity-60"
              >
                <MoreHorizontalIcon size={22} className="text-foreground" />
              </Pressable>
            )}
          </View>

          {/* The album, said once and large. It folds away as the photographs
              are scrolled: it was a card of four rows that never moved, and a
              third of the screen stood between you and the first frame. */}
          <Animated.View style={[{ overflow: 'hidden' }, foldStyle]} pointerEvents={folded ? 'none' : 'auto'}>
            <View
              className="px-5 pb-1.5"
              onLayout={(event) => setHeadHeight(Math.round(event.nativeEvent.layout.height))}
            >
              {workspace ? (
                <Pressable
                  onPress={() => router.push(`/workspaces/${workspace.id}`)}
                  accessibilityRole="link"
                  accessibilityLabel={`${workspace.name}, workspace`}
                  hitSlop={6}
                  className="self-start active:opacity-60"
                >
                  <Text className="text-muted-foreground text-meta leading-[18px] font-medium" numberOfLines={1}>
                    {workspace.name}
                  </Text>
                </Pressable>
              ) : null}
              <Text
                className="text-foreground text-display font-bold tracking-[-0.6px]"
                numberOfLines={2}
                accessibilityRole="header"
              >
                {album.name}
              </Text>
              {/* A dot and a word. It was an uppercase pill, the loudest thing
                  on the screen, for the thing least often changed. */}
              <View className="flex-row items-center gap-1.5 mt-1">
                <View className={`w-2 h-2 rounded-full ${status.dot}`} />
                <Text className="text-secondary-foreground text-body leading-5 flex-1" numberOfLines={1}>
                  <Text className="text-foreground font-semibold">{status.label}</Text>
                  {` · ${countsLine}`}
                </Text>
              </View>
              {/* How long the files are kept, and the owner's way in to change it. */}
              {retention ? (
                <Pressable
                  onPress={isOwner ? () => router.push(`/albums/${albumId}/retention`) : undefined}
                  disabled={!isOwner}
                  accessibilityRole={isOwner ? 'button' : 'text'}
                  accessibilityHint={isOwner ? 'Change how long the files are kept' : undefined}
                  hitSlop={6}
                  className="self-start active:opacity-60"
                >
                  <Text className="text-muted-foreground text-meta leading-[18px]">{retention}</Text>
                </Pressable>
              ) : null}

              {/* One filled button, and the rest quiet beside it. */}
              {(canUpload || canShare || canSelect) && (
                <View className="flex-row gap-2 mt-4">
                  {canUpload && (
                    <Pressable
                      onPress={() => setUploadOpen(true)}
                      accessibilityRole="button"
                      className="flex-1 h-11 rounded-[14px] bg-action flex-row items-center justify-center gap-2 active:opacity-60"
                    >
                      <UploadIcon size={17} className="text-action-foreground" />
                      <Text className="text-action-foreground text-body font-semibold">Upload</Text>
                    </Pressable>
                  )}
                  {canShare && (
                    <Pressable
                      onPress={openLinkSheet}
                      accessibilityRole="button"
                      accessibilityLabel={existingLink ? 'Client link, on' : 'Client link'}
                      className="flex-1 h-11 rounded-[14px] bg-muted flex-row items-center justify-center gap-2 active:opacity-60"
                    >
                      <LinkIcon size={17} className="text-foreground" />
                      <Text className="text-foreground text-body font-semibold">Client link</Text>
                      {existingLink ? <View className="w-[7px] h-[7px] rounded-full bg-success" /> : null}
                    </Pressable>
                  )}
                  {files.length > 0 && canSelect && (
                    <Pressable
                      onPress={() => setSelecting(true)}
                      accessibilityRole="button"
                      accessibilityLabel="Select files"
                      className="w-11 h-11 rounded-[14px] bg-muted items-center justify-center active:opacity-60"
                    >
                      <CircleCheckIcon size={19} className="text-foreground" />
                    </Pressable>
                  )}
                </View>
              )}
            </View>
          </Animated.View>
        </>
      )}

      <Animated.View style={[{ flex: 1, backgroundColor: palette.background }, liftStyle]}>
      {/* ── Sections, and one button for everything else that narrows ── */}
      <View className="flex-row items-center border-b border-border/50">
        <ScrollView
          horizontal
          className="flex-1"
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 8, paddingLeft: 20, paddingRight: 12, paddingVertical: 10 }}
        >
          {chips.map((chip) => {
            const active = section === chip.key;
            const named = chip.key !== 'all' && chip.key !== 'none' && chip.key !== 'picked';
            return (
              <Pressable
                key={chip.key}
                onPress={() => setSection(chip.key)}
                onLongPress={named ? () => sectionMenu(chip.key) : undefined}
                hitSlop={4}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                accessibilityLabel={`${chip.label}, ${plural(chip.count, 'file', 'files')}`}
                accessibilityHint={named && canManage ? 'Hold to rename, reorder or delete' : undefined}
                className={`h-9 flex-row items-center gap-1.5 rounded-full px-3.5 active:opacity-60 ${
                  active ? 'bg-foreground' : 'bg-muted'
                }`}
              >
                {chip.icon === 'heart' && (
                  <HeartIcon size={12} className={active ? 'text-background' : 'text-primary'} fill={active ? palette.background : palette.primary} />
                )}
                <Text className={`text-body font-semibold ${active ? 'text-background' : 'text-foreground'}`}>
                  {chip.label}
                </Text>
                <Text className={`text-meta ${active ? 'text-background/70' : 'text-muted-foreground'}`}>
                  {chip.count.toLocaleString()}
                </Text>
              </Pressable>
            );
          })}
          {canManage && (
            <Pressable
              onPress={() => setNaming({ initial: '' })}
              hitSlop={4}
              accessibilityRole="button"
              accessibilityLabel="Add a section"
              className="h-9 flex-row items-center gap-1 rounded-full px-3.5 border border-dashed border-border active:opacity-60"
            >
              <PlusIcon size={14} className="text-muted-foreground" />
              <Text className="text-muted-foreground text-meta font-semibold">Section</Text>
            </Pressable>
          )}
        </ScrollView>
        {/* Kind and order, behind one button that says when it is narrowing.
            They were a second row of their own: four tabs, a Newest box and a
            tick, all the width of the screen, above every album. */}
        {!selecting && (
          <Pressable
            onPress={() => setFilterOpen(true)}
            hitSlop={4}
            accessibilityRole="button"
            accessibilityLabel={narrowed ? `Show and sort. Showing ${narrowed.toLowerCase()}` : 'Show and sort'}
            className={`h-9 ml-1 mr-4 rounded-full flex-row items-center justify-center gap-1.5 active:opacity-60 ${
              narrowed ? 'px-3 bg-primary/15' : 'w-9 bg-muted'
            }`}
          >
            <ListFilterIcon size={17} className={narrowed ? 'text-primary' : 'text-foreground'} />
            {narrowed ? <Text className="text-primary text-body font-semibold">{narrowed}</Text> : null}
          </Pressable>
        )}
      </View>

      {/* ── The grid, by the day things were taken ── */}
      <GestureDetector gesture={pinch}>
        <View className="flex-1">
          <SectionList
            sections={sections}
            keyExtractor={(row) => `${kind}-${layoutColumns}-${row.firstIndex}`}
            renderItem={renderRow}
            renderSectionHeader={renderDay}
            stickySectionHeadersEnabled
            // The defaults keep about twenty screens of rows mounted, which at
            // four or five photographs a row is several hundred images held
            // and redrawn. Three screens either side is still more than a
            // flick covers.
            windowSize={7}
            initialNumToRender={8}
            maxToRenderPerBatch={6}
            onScroll={onGridScroll}
            scrollEventThrottle={32}
            // Room under the last row for the upload bar, when there is one.
            contentContainerStyle={{ paddingBottom: (selecting ? 150 : 110) + (lifted ? headHeight : 0) }}
            ListHeaderComponent={
              <>
              {/* What is on its way in, above what is already here. */}
              {!selecting ? <PendingUploads albumId={albumId} tile={(width - HAIRLINE * 2) / 3} /> : null}
              {recordings.length > 0 && !selecting ? (
                <View className="px-5 pt-4">
                  <PlayAllBar
                    playing={!!playingKey && audio.playing}
                    loading={!!playingKey && audio.loading}
                    shuffle={audio.shuffle}
                    onPlay={() => {
                      if (playingKey) audio.toggle();
                      else audio.playQueue(recordings, 0, album.name, album.cover_url ?? null);
                    }}
                    onShuffle={() => {
                      audio.setShuffle(!audio.shuffle);
                      void Haptics.selectionAsync();
                    }}
                  />
                </View>
              ) : null}
              </>
            }
            onEndReachedThreshold={0.6}
            onEndReached={() => {
              if (filesQuery.hasNextPage && !filesQuery.isFetchingNextPage) {
                void filesQuery.fetchNextPage();
              }
            }}
            refreshControl={
              <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={palette.primary} />
            }
            ListFooterComponent={
              filesQuery.isFetchingNextPage ? (
                <View className="py-8">
                  <ActivityIndicator color={palette.primary} />
                </View>
              ) : null
            }
            ListEmptyComponent={
              filesQuery.isLoading ? (
                <View className="py-16">
                  <ActivityIndicator color={palette.primary} />
                </View>
              ) : filesQuery.loadFailed ? (
                <View className="pt-16">
                  <LoadFailed what="this album" onRetry={() => void filesQuery.refetch()} />
                </View>
              ) : emptyMessage ? (
                <View className="items-center px-10 pt-16">
                  <Text className="text-muted-foreground text-meta text-center leading-5">{emptyMessage}</Text>
                </View>
              ) : (
                <View className="pt-8">
                  <EmptyState
                    icon={ImageIcon}
                    title="Nothing here yet"
                    body={
                      canUpload
                        ? 'Upload from the shoot and it sorts itself by the day each frame was taken.'
                        : 'Nothing has been added yet. You’ll see it here when it is.'
                    }
                    action={canUpload ? { label: 'Upload', onPress: () => setUploadOpen(true), icon: UploadIcon } : undefined}
                  />
                </View>
              )
            }
          />
        </View>
      </GestureDetector>
      </Animated.View>

      {/* ── What to do with the selection ── */}
      {selecting && selection.count > 0 && (
        <SafeAreaView edges={['bottom']} className="absolute left-0 right-0 bottom-0 bg-card border-t border-border/50">
          {deletingNow && deleteProgress ? (
            <View className="px-5 pt-3.5 pb-2" accessibilityRole="progressbar" accessibilityLiveRegion="polite"
              accessibilityLabel={`Deleting ${deleteProgress.total}, ${deleteProgress.done} done`}>
              <View className="flex-row items-center gap-2.5">
                <ActivityIndicator size="small" color={palette.destructive} />
                <Text className="flex-1 text-foreground text-body font-bold">Deleting {deleteProgress.total}…</Text>
                {deleteProgress.total > 1 ? (
                  <Text className="text-muted-foreground text-meta" style={{ fontVariant: ['tabular-nums'] }}>
                    {deleteProgress.done} of {deleteProgress.total}
                  </Text>
                ) : null}
              </View>
              <View className="mt-2.5 h-1 rounded-full bg-muted overflow-hidden">
                <View className="h-full rounded-full bg-destructive" style={{ width: `${Math.max(4, Math.round((deleteProgress.done / Math.max(deleteProgress.total, 1)) * 100))}%` }} />
              </View>
            </View>
          ) : (
          <View className="flex-row px-2 pt-1 pb-1">
            {canManage && (
              <BulkButton icon={FolderInputIcon} label="Move" disabled={busy} onPress={() => setMoving(true)} />
            )}
            {canDownload && (
              <BulkButton icon={DownloadIcon} label="Save" disabled={busy} onPress={() => void saveSelection()} />
            )}
            {canShare && (
              <BulkButton
                icon={LinkIcon}
                label="Link"
                disabled={busy || partLinking}
                onPress={linkSelection}
              />
            )}
            {isOwner && onlyOnePhoto && (
              <BulkButton icon={ImageIcon} label="Cover" disabled={busy} onPress={setCover} />
            )}
            {canManage && (
              <BulkButton icon={Trash2Icon} label="Delete" tone="destructive" disabled={busy} onPress={confirmDeleteSelection} />
            )}
          </View>
          )}
        </SafeAreaView>
      )}

      {/* A strip, not a screen-wide cover: two hundred photos on mobile data
          locked the album for minutes with no way out. */}
      {saving && (
        <View
          pointerEvents="box-none"
          className="absolute left-0 right-0 px-4"
          style={{ bottom: insets.bottom + 92 }}
        >
          <View
            className="bg-card rounded-[20px] px-4 py-3 flex-row items-center gap-3 border border-border/40"
            accessibilityLiveRegion="polite"
          >
            <ActivityIndicator color={palette.primary} />
            <View className="flex-1">
              <Text className="text-foreground text-body font-semibold">
                Saving {Math.min(saving.done + 1, saving.total)} of {saving.total} to Photos
              </Text>
              <View className="h-1 rounded-full bg-muted mt-2 overflow-hidden">
                <View
                  className="h-1 rounded-full bg-primary"
                  style={{
                    width: `${Math.round(((saving.done + saving.percent / 100) / saving.total) * 100)}%`,
                  }}
                />
              </View>
            </View>
            <Pressable
              onPress={() => {
                stopSaving.current = true;
              }}
              accessibilityRole="button"
              accessibilityLabel="Stop saving"
              className="min-h-[44px] px-3 justify-center active:opacity-60"
            >
              <Text className="text-primary text-body font-bold">Cancel</Text>
            </Pressable>
          </View>
        </View>
      )}

      {/* ── Files on their way in ── */}
      <UploadBar albumId={albumId} albumName={album.name} hidden={selecting} preparing={uploadPicker.preparing} />
      <UploadSourceSheet
        visible={uploadOpen}
        albumName={album.name}
        onChoose={(source) => void uploadPicker.pick(source)}
        onClose={() => setUploadOpen(false)}
      />

      {/* ── Show and sort ── */}
      <Sheet visible={filterOpen} onClose={() => setFilterOpen(false)} title="Show and sort">
        <Text className="text-foreground text-body font-semibold mb-2">Show</Text>
        <View className="rounded-[20px] border border-border/40 bg-card overflow-hidden mb-5" accessibilityRole="radiogroup">
          {KINDS.map((option, at) => {
            const on = kind === option.key;
            const n =
              option.key === 'all'
                ? counts.image + counts.video + counts.audio + counts.other
                : counts[option.key];
            return (
              <Pressable
                key={option.key}
                // One choice, and you are back at the photographs to see it.
                onPress={() => {
                  setKind(option.key);
                  setFilterOpen(false);
                }}
                accessibilityRole="radio"
                accessibilityState={{ checked: on }}
                className={`min-h-[52px] flex-row items-center gap-3 px-4 active:opacity-60 ${at > 0 ? 'border-t border-border/40' : ''}`}
              >
                <Text className="flex-1 text-foreground text-body font-medium">
                  {option.key === 'all' ? 'Everything' : option.label}
                </Text>
                <Text className="text-muted-foreground text-meta">{n.toLocaleString()}</Text>
                <View className="w-5 items-end">{on ? <CheckIcon size={18} className="text-primary" /> : null}</View>
              </Pressable>
            );
          })}
        </View>
        <Text className="text-foreground text-body font-semibold mb-2">Order</Text>
        <View className="rounded-[20px] border border-border/40 bg-card overflow-hidden" accessibilityRole="radiogroup">
          {(['newest', 'oldest'] as const).map((value, at) => (
            <Pressable
              key={value}
              onPress={() => {
                setOrder(value);
                setFilterOpen(false);
              }}
              accessibilityRole="radio"
              accessibilityState={{ checked: order === value }}
              className={`min-h-[52px] flex-row items-center gap-3 px-4 active:opacity-60 ${at > 0 ? 'border-t border-border/40' : ''}`}
            >
              <Text className="flex-1 text-foreground text-body font-medium">
                {value === 'newest' ? 'Newest first' : 'Oldest first'}
              </Text>
              <View className="w-5 items-end">
                {order === value ? <CheckIcon size={18} className="text-primary" /> : null}
              </View>
            </Pressable>
          ))}
        </View>
      </Sheet>

      {/* ── Move to section ── */}
      <Sheet
        visible={moving}
        onClose={() => setMoving(false)}
        onClosed={() => {
          if (!nameAfterMove) return;
          setNameAfterMove(false);
          setNaming({ initial: '' });
        }}
        title={`Move ${plural(selection.count, 'file', 'files')} to`}
      >
        <View className="gap-2">
          {sectionsQuery.sections.map((s) => (
            <Pressable
              key={s.id}
              onPress={() => moveSelection(s.id)}
              accessibilityRole="button"
              className="flex-row items-center justify-between rounded-2xl border border-border px-4 py-3.5 active:opacity-60"
            >
              <Text className="text-foreground text-body font-semibold">{s.name}</Text>
              <Text className="text-muted-foreground text-meta">{s.count.toLocaleString()}</Text>
            </Pressable>
          ))}
          {sectionsQuery.sections.length > 0 && (
            <Pressable
              onPress={() => moveSelection(null)}
              accessibilityRole="button"
              className="rounded-2xl border border-border px-4 py-3.5 active:opacity-60"
            >
              <Text className="text-muted-foreground text-body font-semibold">No section</Text>
            </Pressable>
          )}
          <Pressable
            onPress={() => {
              setMoving(false);
              // The name sheet waits for this one to be gone: iOS presents a
              // modal from the same place this sheet is leaving from, and
              // refuses to while it is still on its way down.
              setNameAfterMove(true);
            }}
            accessibilityRole="button"
            className="flex-row items-center gap-2 rounded-2xl border border-dashed border-border px-4 py-3.5 active:opacity-60"
          >
            <PlusIcon size={16} className="text-primary" />
            <Text className="text-primary text-body font-semibold">New section…</Text>
          </Pressable>
        </View>
      </Sheet>

      {/* ── Album menu, status, details, section menu ── */}
      <ActionSheet
        visible={menuOpen}
        title={album?.name ?? 'Album'}
        actions={albumActions}
        onClose={() => setMenuOpen(false)}
      />
      <KeepOfflineSheet
        visible={offlineOpen}
        albumName={album?.name ?? 'This album'}
        photoCount={filesQuery.counts.image}
        status={kept}
        onKeep={(wifiOnly) => keepAlbum(albumId, album?.name ?? 'Album', wifiOnly)}
        onWifiOnly={(wifiOnly) => setKeptWifiOnly(albumId, wifiOnly)}
        onRelease={() =>
          Alert.alert('Stop keeping it offline?', 'The editing copies leave this phone. The photos and their edits stay in Virgo.', [
            { text: 'Cancel', style: 'cancel' },
            {
              text: 'Stop keeping',
              style: 'destructive',
              onPress: () => {
                releaseAlbum(albumId);
                setOfflineOpen(false);
              },
            },
          ])
        }
        onClose={() => setOfflineOpen(false)}
      />
      <ConfirmSheet
        visible={deletingAlbum}
        title={`Delete “${album?.name ?? 'this album'}”?`}
        // Say what deleting gives back: room, at once, which is why someone
        // at their limit deletes an album at all.
        message={albumDeleteConsequence({
          item_count: album?.item_count ?? 0,
          size_bytes: album?.size_bytes,
        })}
        onCancel={() => setDeletingAlbum(false)}
        onConfirm={() => deleteAlbum.mutateAsync({ id: albumId })}
        onDone={() => {
          setDeletingAlbum(false);
          // Back where it was opened from — a workspace, usually. It always
          // landed on the list of every album.
          if (router.canGoBack()) router.back();
          else router.dismissTo('/albums');
        }}
      />
      <ChoiceSheet
        visible={statusOpen}
        title="Set status"
        hint="Where is this album in your workflow?"
        options={[
          { value: 'draft', label: 'Draft', description: 'Still shooting or editing.' },
          { value: 'review', label: 'In review', description: 'With the client for picks or approval.' },
          { value: 'delivered', label: 'Delivered', description: 'Finished and handed over.' },
        ]}
        value={(album?.status as 'draft' | 'review' | 'delivered' | undefined) ?? null}
        onChoose={setStatus}
        onClose={() => setStatusOpen(false)}
      />
      <AlbumDetailsSheet
        // Its own word for closed: NameSheet below is 'closed' too, and two
        // siblings with one key is a warning on every render.
        key={editingDetails ? 'details-open' : 'details-closed'}
        visible={editingDetails}
        initialName={album?.name ?? ''}
        initialDescription={album?.description ?? ''}
        saving={updateAlbum.isPending}
        onCancel={() => setEditingDetails(false)}
        onSave={saveDetails}
      />
      <ActionSheet
        visible={!!held}
        title={held ? held.mediaTitle || held.originalName : ''}
        actions={recordingActions}
        onClose={() => setRecordingMenu(null)}
      />
      <ActionSheet
        visible={!!menuSection}
        title={menuSection ? `${menuSection.name} · ${plural(menuSection.count, 'file', 'files')}` : ''}
        actions={sectionActions}
        onClose={() => setSectionMenuFor(null)}
      />
      <AlbumReorderSheet
        key={`reorder-${reorderRound}`}
        visible={reordering}
        sections={sectionsQuery.sections.map((s) => ({ id: s.id, name: s.name, count: s.count }))}
        onDone={saveOrder}
        onClose={() => setReordering(false)}
      />

      {/* ── Name a section ── */}
      <NameSheet
        // A fresh sheet per opening, so the field starts from `initial`
        // without an effect copying it into state.
        key={naming ? `${naming.id ?? 'new'}:${naming.initial}` : 'closed'}
        visible={!!naming}
        initial={naming?.initial ?? ''}
        title={naming?.id ? 'Rename section' : 'New section'}
        hint={naming?.id ? undefined : 'Prep, Ceremony, Reception — whatever the day was made of.'}
        placeholder="Ceremony"
        label="Section name"
        onCancel={() => setNaming(null)}
        onSave={saveName}
      />

      {/* ── Client link scope ── */}
      <Sheet visible={linkOpen} onClose={() => setLinkOpen(false)} title="Client link">
        {/* What the link gives, in four lines (board 293). Each is what the
            API does: only the ticked kinds are served, picks are on for a
            client link, downloads are the originals, and a link has no end
            date until it is turned off. */}
        <View className="rounded-2xl border border-border bg-card px-4 py-3 mb-3 -mt-1">
          <Text className="text-muted-foreground text-eyebrow font-bold tracking-wider mb-1.5">
            WHAT YOUR CLIENT GETS
          </Text>
          <ClientGets icon={EyeIcon} color={palette.mutedForeground} text="The kinds you tick below, nothing else in the album" />
          <ClientGets icon={HeartIcon} color={palette.mutedForeground} text="Hearts to pick favourites; their picks show up here" />
          <ClientGets icon={DownloadIcon} color={palette.mutedForeground} text="Full-size downloads, one at a time or all at once" />
          <ClientGets icon={LockIcon} color={palette.mutedForeground} text="A link that works until you turn it off" />
        </View>
        <View className="gap-2">
          {LINK_SCOPE_ROWS.map((row) => {
            const Icon = row.icon;
            const checked = linkKinds.includes(row.kind);
            const n = albumCounts[row.kind];
            return (
              <Pressable
                key={row.kind}
                onPress={() =>
                  setLinkKinds((current) =>
                    current.includes(row.kind)
                      ? current.filter((k) => k !== row.kind)
                      : [...current, row.kind],
                  )
                }
                accessibilityRole="checkbox"
                accessibilityState={{ checked }}
                className={`flex-row items-center gap-3 rounded-2xl px-4 py-3.5 border active:opacity-60 ${
                  checked ? 'bg-primary/10 border-primary/30' : 'border-border'
                }`}
              >
                <View
                  className={`w-[22px] h-[22px] rounded-md items-center justify-center ${
                    checked ? 'bg-action' : 'border-2 border-border'
                  }`}
                >
                  {checked && <CheckIcon size={14} className="text-action-foreground" />}
                </View>
                <Icon size={17} className={checked ? 'text-primary' : 'text-muted-foreground'} />
                <View className="flex-1">
                  <Text className="text-foreground text-body font-semibold">{row.label}</Text>
                  <Text className="text-muted-foreground text-meta mt-0.5">
                    {plural(n, row.singular, row.plural)}
                  </Text>
                </View>
              </Pressable>
            );
          })}
        </View>
        {existingLink && (
          <View className="mt-4 rounded-2xl border border-border bg-card px-4 py-3">
            <Text className="text-muted-foreground text-meta mb-1">Current link</Text>
            <Text selectable className="text-foreground text-body" numberOfLines={2}>
              {existingLink.url}
            </Text>
            <LinkActions
              url={existingLink.url}
              copied={copiedUrl === existingLink.url}
              palette={palette}
              onCopy={copyLink}
              onShare={shareLinkUrl}
              onOpen={openLinkUrl}
            />
          </View>
        )}
        {linkKinds.length === 0 && (
          <Text className="text-destructive text-meta mt-3 ml-1">Pick at least one kind of media.</Text>
        )}
        <Pressable
          onPress={() => void createLink()}
          disabled={linkKinds.length === 0 || linking}
          accessibilityRole="button"
          accessibilityState={{ disabled: linkKinds.length === 0 || linking }}
          className={`mt-5 rounded-2xl py-3.5 items-center flex-row justify-center gap-2 ${
            linkKinds.length === 0 ? 'bg-muted' : 'bg-action'
          }`}
        >
          {linking && <ActivityIndicator size="small" color={palette.actionForeground} />}
          <Text className={`text-control font-bold ${linkKinds.length === 0 ? 'text-muted-foreground' : 'text-action-foreground'}`}>
            {linking ? 'Saving…' : existingLink ? 'Update what is shared' : 'Make link'}
          </Text>
        </Pressable>
        {/* On its own line under the main button, away from Copy. */}
        {existingLink ? (
          <Pressable
            onPress={() => {
              setLinkOpen(false);
              revokeLink();
            }}
            accessibilityRole="button"
            className="mt-2 min-h-[44px] items-center justify-center active:opacity-60"
          >
            <Text className="text-destructive text-body font-semibold">Turn off this link</Text>
          </Pressable>
        ) : null}

        {/* Links to a section or a selection: each copied or turned off on its own. */}
        <View className="mt-6">
          <Text className="text-muted-foreground text-meta mb-2 ml-1">Links to part of the album</Text>
          {parts.length === 0 ? (
            <Text className="text-muted-foreground text-meta ml-1 leading-relaxed">
              To send only part of the album, select files and tap Link, or hold a section and choose Client link.
            </Text>
          ) : (
            <View className="gap-2">
              {parts.map((part) => (
                <View key={part.id} className="rounded-2xl border border-border bg-card px-4 pt-3 pb-1">
                  <Text className="text-foreground text-body font-semibold" numberOfLines={1}>
                    {partLabel(part)}
                  </Text>
                  <LinkActions
                    url={part.url}
                    copied={copiedUrl === part.url}
                    palette={palette}
                    onCopy={copyLink}
                    onShare={shareLinkUrl}
                    onOpen={openLinkUrl}
                  />
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Turn off the link to ${partLabel(part)}`}
                    className="min-h-[44px] items-center justify-center active:opacity-60"
                    onPress={() => {
                      setLinkOpen(false);
                      revokePart(part);
                    }}
                  >
                    <Text className="text-destructive text-body font-semibold">Turn off this link</Text>
                  </Pressable>
                </View>
              ))}
            </View>
          )}
        </View>
      </Sheet>
    </SafeAreaView>
  );
}

/**
 * One square of the grid: a photograph, a film, a recording or a document.
 *
 * Memoised below, as MediaTile: ticking one photograph redrew every tile that
 * was mounted, several hundred images in a large album.
 */
function MediaTileBase({
  file,
  size,
  index,
  selecting,
  selected,
  onPress,
  onLongPress,
}: {
  file: StoredFile;
  size: number;
  index: number;
  selecting: boolean;
  selected: boolean;
  onPress: (file: StoredFile) => void;
  onLongPress: (file: StoredFile) => void;
}) {
  const kind = kindOf(file.contentType);
  // A display copy once the tile needs more pixels than the 640 px thumbnail
  // has — two across on a phone, the larger tiles on a tablet — where the
  // thumbnail was drawn up to twice its size. Square and cropped, so it is
  // the copy's short edge that has to cover the tile.
  const pixels = size * PixelRatio.get();
  const need = kind === 'image' ? longEdgeToCover(file, pixels, pixels) : 0;
  const copy = need > THUMBNAIL_EDGE ? displaySourceAtLeast(file, need) : null;
  // An album kept for offline editing draws from the phone: no signal needed.
  const kept = kind === 'image' ? ((need > THUMBNAIL_EDGE ? keptCopy(file.key) : null) ?? keptThumb(file.key)) : null;
  const still =
    kind === 'video'
      ? file.posterUrl
      : kept
        ? kept
      : kind === 'image'
        ? // Never the camera original in a tile: see canDrawOriginal. A file
          // still waiting on its thumbnail shows its inline preview, or the
          // plain tile, for the few seconds that takes.
          (copy ?? file.thumbnailUrl ?? (canDrawOriginal(file) ? file.url : (file.blurDataUrl ?? null)))
        : null;
  // Under a copy, the thumbnail: usually already on the device from the
  // density before, and sharper than the inline preview.
  const placeholder =
    copy && file.thumbnailUrl
      ? { uri: file.thumbnailUrl, cacheKey: stableCacheKey(file.thumbnailUrl) }
      : file.blurDataUrl
        ? { uri: file.blurDataUrl }
        : undefined;
  const what =
    kind === 'image' ? 'Photograph' : kind === 'video' ? 'Film' : kind === 'audio' ? 'Recording' : 'File';

  return (
    <Pressable
      onPress={() => onPress(file)}
      onLongPress={() => onLongPress(file)}
      delayLongPress={280}
      accessibilityRole={selecting ? 'checkbox' : kind === 'image' ? 'imagebutton' : 'button'}
      accessibilityState={selecting ? { checked: selected } : undefined}
      accessibilityLabel={`${what} ${index + 1}, ${file.mediaTitle || file.originalName}${file.picked ? ', picked by your client' : ''}`}
      accessibilityHint={selecting ? undefined : 'Hold to select'}
      style={{ width: size, height: size }}
      className={`${selected ? 'bg-primary/20' : 'bg-muted'} active:opacity-60 overflow-hidden`}
    >
      {still ? (
        // Chosen, it steps in from its frame: seen at a glance down a column,
        // where a border three points wide was not.
        <View style={selected ? INSET : FULL}>
        <RemoteImage
          source={{ uri: still }}
          placeholder={placeholder}
          placeholderContentFit="cover"
          style={{ width: '100%', height: '100%' }}
          contentFit="cover"
          transition={140}
          recyclingKey={file.key}
        />
        </View>
      ) : (
        <View className="flex-1 items-center justify-center px-2 bg-secondary">
          {kind === 'audio' ? (
            <MusicIcon size={22} className="text-muted-foreground" />
          ) : kind === 'video' ? (
            <VideoThumbnail size={Math.min(64, Math.round(size * 0.42))} />
          ) : (
            <FileIcon size={22} className="text-muted-foreground" />
          )}
          {size > 90 && (
            <Text className="text-muted-foreground text-eyebrow mt-1.5 text-center" numberOfLines={2}>
              {file.mediaTitle || file.originalName}
            </Text>
          )}
        </View>
      )}

      {kind === 'video' && (
        <View className="absolute right-1 bottom-1 flex-row items-center gap-1 rounded-md bg-foreground/70 px-1.5 py-0.5">
          {/* The colour itself: fill="currentColor" draws hollow on a phone. */}
          <PlayIcon size={10} color={PALETTES.light.actionForeground} fill={PALETTES.light.actionForeground} />
          {file.durationMs ? (
            <Text className="text-background text-[12px] leading-4 font-semibold">{clock(file.durationMs / 1000)}</Text>
          ) : null}
        </View>
      )}

      {file.picked && !selecting && (
        <View className="absolute left-1 top-1 w-5 h-5 rounded-full bg-action items-center justify-center">
          <HeartIcon size={11} color={PALETTES.light.actionForeground} fill={PALETTES.light.actionForeground} />
        </View>
      )}

      {file.processingStatus === 'pending' && (
        <View className="absolute inset-0 items-center justify-center bg-foreground/30">
          {/* White in both themes, over a scrim that darkens either. */}
          <ActivityIndicator size="small" color={PALETTES.light.actionForeground} />
        </View>
      )}

      {selecting && <SelectMark selected={selected} />}
    </Pressable>
  );
}

/**
 * One film, in its own shape: sixteen by nine, with its name and its length.
 *
 * Shown when the album is narrowed to films. In the mixed grid a film is a
 * square like everything else; on their own they were the same squares, a
 * wide picture cropped to its middle with nothing to say which was which.
 * Memoised below, as FilmCard.
 */
function FilmCardBase({
  file,
  width,
  index,
  selecting,
  selected,
  onPress,
  onLongPress,
}: {
  file: StoredFile;
  width: number;
  index: number;
  selecting: boolean;
  selected: boolean;
  onPress: (file: StoredFile) => void;
  onLongPress: (file: StoredFile) => void;
}) {
  const name = file.mediaTitle || file.originalName;
  const length = file.durationMs ? clock(file.durationMs / 1000) : null;
  const height = Math.round((width * 9) / 16);
  return (
    <Pressable
      onPress={() => onPress(file)}
      onLongPress={() => onLongPress(file)}
      delayLongPress={280}
      accessibilityRole={selecting ? 'checkbox' : 'button'}
      accessibilityState={selecting ? { checked: selected } : undefined}
      accessibilityLabel={`Film ${index + 1}, ${name}${length ? `, ${length}` : ''}${file.picked ? ', picked by your client' : ''}`}
      accessibilityHint={selecting ? undefined : 'Hold to select'}
      style={{ width }}
      className="active:opacity-60"
    >
      <View
        style={{ width, height }}
        className={`rounded-[14px] overflow-hidden items-center justify-center ${selected ? 'bg-primary/20' : 'bg-muted'}`}
      >
        <View style={selected ? { position: 'absolute', top: 6, left: 6, right: 6, bottom: 6, borderRadius: 9, overflow: 'hidden' } : { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}>
          {file.posterUrl ? (
            <RemoteImage
              source={{ uri: file.posterUrl }}
              style={{ width: '100%', height: '100%' }}
              contentFit="cover"
              transition={140}
              recyclingKey={file.key}
            />
          ) : (
            <View className="flex-1 items-center justify-center bg-secondary">
              <VideoThumbnail size={Math.min(56, Math.round(height * 0.5))} />
            </View>
          )}
        </View>
        {file.posterUrl && !selecting ? (
          <View className="w-9 h-9 rounded-full bg-foreground/55 items-center justify-center">
            <PlayIcon size={14} color={PALETTES.light.actionForeground} fill={PALETTES.light.actionForeground} />
          </View>
        ) : null}
        {length ? (
          <View className="absolute right-1.5 bottom-1.5 rounded-md bg-foreground/70 px-1.5 py-0.5">
            <Text className="text-background text-[12px] leading-4 font-semibold">{length}</Text>
          </View>
        ) : null}
        {file.picked && !selecting ? (
          <View className="absolute left-1.5 top-1.5 w-5 h-5 rounded-full bg-action items-center justify-center">
            <HeartIcon size={11} color={PALETTES.light.actionForeground} fill={PALETTES.light.actionForeground} />
          </View>
        ) : null}
        {file.processingStatus === 'pending' ? (
          <View className="absolute inset-0 items-center justify-center bg-foreground/30">
            <ActivityIndicator size="small" color={PALETTES.light.actionForeground} />
          </View>
        ) : null}
        {selecting ? <SelectMark selected={selected} /> : null}
      </View>
      <Text className="text-foreground text-body leading-5 font-semibold mt-2" numberOfLines={1}>
        {name}
      </Text>
      {/* The time it was shot. Its length is on the picture already, and was
          here a second time. */}
      <Text className="text-muted-foreground text-meta leading-4">
        {file.processingStatus === 'pending' ? 'Getting ready' : shotAt(file)}
      </Text>
    </Pressable>
  );
}

/**
 * One recording in the list, memoised below as AlbumRecordingRow: with the
 * handlers passed straight through, ticking one recording redraws that row
 * alone (Round 5, board 305).
 */
function AlbumRecordingRowBase({
  file,
  onPress,
  onLongPress,
  ...row
}: {
  file: StoredFile;
  number: number;
  first: boolean;
  last: boolean;
  active: boolean;
  playing: boolean;
  loading: boolean;
  selecting: boolean;
  selected: boolean;
  onPress: (file: StoredFile) => void;
  onLongPress: (file: StoredFile) => void;
}) {
  return <RecordingRow file={file} {...row} onPress={() => onPress(file)} onLongPress={() => onLongPress(file)} />;
}

/** "3:10 PM" off the camera's own clock; nothing when it wrote none. */
function shotAt(file: StoredFile): string {
  const time = file.takenAt?.split('T')[1];
  if (!time) return '';
  const [hh, mm] = time.split(':').map(Number);
  return new Date(2000, 0, 1, hh, mm).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

/** The tick on a tile while selecting: filled when chosen, an empty ring when not. */
function SelectMark({ selected }: { selected: boolean }) {
  return (
    <View
      className={`absolute right-1.5 top-1.5 w-6 h-6 rounded-full items-center justify-center border-2 border-background ${
        selected ? 'bg-action' : 'bg-foreground/25'
      }`}
      pointerEvents="none"
    >
      {selected && <CheckIcon size={14} className="text-action-foreground" strokeWidth={3} />}
    </View>
  );
}

/**
 * One thing to do with the selection: a glyph and its word, on the bar.
 *
 * They were five bordered boxes side by side, Delete among them in a red one,
 * and the bar read as a row of equal buttons.
 */
function BulkButton({
  icon: Icon,
  label,
  onPress,
  disabled,
  tone,
}: {
  icon: typeof CheckIcon;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  tone?: 'destructive';
}) {
  const color = tone === 'destructive' ? 'text-destructive' : 'text-foreground';
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      className={`flex-1 h-14 items-center justify-center gap-1 ${disabled ? 'opacity-40' : 'active:opacity-60'}`}
    >
      <Icon size={21} className={color} />
      <Text className={`text-meta leading-4 font-semibold ${color}`}>{label}</Text>
    </Pressable>
  );
}

/** One line of "What your client gets": a glyph and a sentence. */
function ClientGets({ icon: Icon, color, text }: { icon: typeof CheckIcon; color: string; text: string }) {
  return (
    <View className="flex-row items-start gap-2.5 py-1">
      <View className="pt-0.5">
        <Icon size={16} color={color} />
      </View>
      <Text className="flex-1 text-foreground text-meta leading-[18px]">{text}</Text>
    </View>
  );
}

/**
 * Copy, Share… and Open under a link, as three 44pt buttons (board 293).
 * They were three words 20pt tall; Copy now says Copied for two seconds.
 */
function LinkActions({
  url,
  copied,
  palette,
  onCopy,
  onShare,
  onOpen,
}: {
  url: string;
  copied: boolean;
  palette: (typeof PALETTES)['light'];
  onCopy: (url: string) => void;
  onShare: (url: string) => void;
  onOpen: (url: string) => void;
}) {
  const button = 'flex-1 h-11 rounded-xl border border-border bg-background flex-row items-center justify-center gap-1.5 active:opacity-60';
  return (
    <View className="flex-row gap-2 mt-3 mb-2">
      <Pressable
        onPress={() => onCopy(url)}
        accessibilityRole="button"
        accessibilityLabel={copied ? 'Copied' : 'Copy link'}
        className={button}
      >
        {copied ? <CheckIcon size={16} color={palette.success} /> : <CopyIcon size={16} color={palette.foreground} />}
        <Text className={`text-body font-semibold ${copied ? 'text-success' : 'text-foreground'}`}>
          {copied ? 'Copied' : 'Copy'}
        </Text>
      </Pressable>
      <Pressable onPress={() => onShare(url)} accessibilityRole="button" accessibilityLabel="Share link" className={button}>
        <ShareIcon size={16} color={palette.foreground} />
        <Text className="text-foreground text-body font-semibold">Share…</Text>
      </Pressable>
      <Pressable
        onPress={() => onOpen(url)}
        accessibilityRole="link"
        accessibilityLabel="Open the link as your client sees it"
        className={button}
      >
        <ExternalLinkIcon size={16} color={palette.foreground} />
        <Text className="text-foreground text-body font-semibold">Open</Text>
      </Pressable>
    </View>
  );
}

/**
 * A bottom sheet with a title. It scrolls, for an album with more sections
 * than a phone is tall.
 */
function Sheet({
  visible,
  onClose,
  onClosed,
  title,
  children,
}: {
  visible: boolean;
  onClose: () => void;
  /** Once it has fully gone. */
  onClosed?: () => void;
  title: string;
  children: ReactNode;
}) {
  return (
    <BottomSheet visible={visible} onClose={onClose} onClosed={onClosed}>
      <ScrollView
        alwaysBounceVertical={false}
        contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 8, paddingBottom: 16 }}
      >
        <Text className="text-foreground text-heading font-bold mb-4" accessibilityRole="header">
          {title}
        </Text>
        {children}
      </ScrollView>
    </BottomSheet>
  );
}

/**
 * The album's name and description. A card at the top of the screen, like
 * NameSheet and for the same reason: the fields focus, and the keyboard would
 * cover a bottom sheet whole.
 *
 * Renaming used to be impossible on the phone: the API took a new name all
 * along, and nothing sent one.
 */
function AlbumDetailsSheet({
  visible,
  initialName,
  initialDescription,
  saving,
  onCancel,
  onSave,
}: {
  visible: boolean;
  initialName: string;
  initialDescription: string;
  saving: boolean;
  onCancel: () => void;
  onSave: (name: string, description: string) => void;
}) {
  const [name, setName] = useState(initialName);
  const [description, setDescription] = useState(initialDescription);
  // The window's: this <Modal> covers the upload strip, which zeroes the top.
  const insets = useWindowInsets();
  const shade = useShade();
  const placeholder = usePlaceholderColor();
  const changed = name.trim() !== initialName || description.trim() !== initialDescription;
  const ready = name.trim().length > 0 && changed && !saving;

  return (
    <Modal visible={visible} transparent animationType="fade" statusBarTranslucent onRequestClose={onCancel}>
      <View className="flex-1">
        <Pressable
          className="absolute inset-0"
          style={{ backgroundColor: shade }}
          onPress={onCancel}
          accessibilityRole="button"
          accessibilityLabel="Cancel"
        />
        <View pointerEvents="box-none" className="px-4" style={{ paddingTop: insets.top + 24 }}>
          <View className="bg-card rounded-3xl px-5 pt-5 pb-4">
            <Text className="text-foreground text-heading font-bold mb-4" accessibilityRole="header">
              Edit album
            </Text>
            <Text className="text-muted-foreground text-meta font-semibold mb-1.5 ml-1">Name</Text>
            <TextInput
              value={name}
              onChangeText={setName}
              autoFocus
              maxLength={200}
              placeholder="Santos wedding"
              placeholderTextColor={placeholder}
              returnKeyType="next"
              accessibilityLabel="Album name"
              className="rounded-2xl border border-input bg-background px-4 py-3.5 text-foreground text-control"
            />
            <Text className="text-muted-foreground text-meta font-semibold mb-1.5 ml-1 mt-4">
              Description
            </Text>
            <TextInput
              value={description}
              onChangeText={setDescription}
              maxLength={2000}
              multiline
              placeholder="Optional — the venue, the date, anything worth remembering."
              placeholderTextColor={placeholder}
              accessibilityLabel="Album description"
              className="rounded-2xl border border-input bg-background px-4 py-3 text-foreground text-control min-h-24 max-h-40"
              style={{ textAlignVertical: 'top' }}
            />
            <View className="flex-row gap-3 mt-5">
              <Pressable
                onPress={onCancel}
                accessibilityRole="button"
                className="flex-1 bg-muted rounded-2xl py-3.5 items-center active:opacity-60"
              >
                <Text className="text-foreground text-control font-semibold">Cancel</Text>
              </Pressable>
              <Pressable
                onPress={() => ready && onSave(name.trim(), description.trim())}
                disabled={!ready}
                accessibilityRole="button"
                accessibilityState={{ disabled: !ready }}
                className={`flex-[2] rounded-2xl py-3.5 items-center ${ready ? 'bg-action active:opacity-60' : 'bg-muted'}`}
              >
                <Text className={`text-control font-bold ${ready ? 'text-action-foreground' : 'text-muted-foreground'}`}>
                  {saving ? 'Saving…' : 'Save'}
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const MediaTile = memo(MediaTileBase);
const FilmCard = memo(FilmCardBase);
const AlbumRecordingRow = memo(AlbumRecordingRowBase);
