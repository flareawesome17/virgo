import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { canDrawOriginal } from '@/src/lib/draw-original';
import {
  ActivityIndicator,
  Alert,
  BackHandler,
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
  View,
  useWindowDimensions,
} from 'react-native';
// expo-image rather than RN Image: it decodes AVIF (and HEIC) on OS
// versions where the RN one silently renders nothing.
import { RemoteImage, stableCacheKey } from '@/components/RemoteImage';
import { VideoThumbnail } from '@/components/VideoThumbnail';
import { BottomSheet } from '@/components/BottomSheet';
import { Button, IconButton, TextButton } from '@/components/Button';
import { NameSheet } from '@/components/NameSheet';
import { ConfirmSheet, useConfirm } from '@/components/ConfirmSheet';
import { AlbumDetailsSheet } from '@/components/album/AlbumDetailsSheet';
import { PlayAllBar, RecordingRow } from '@/components/Recordings';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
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
  CheckIcon,
  ChevronRightIcon,
  CircleCheckIcon,
  CloudOffIcon,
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
  type LucideIcon,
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
  displaySourceAtLeast,
  longEdgeToCover,
  retentionBadge,
  retentionOf,
  storageApi,
  THUMBNAIL_EDGE,
  type ShareMediaKind,
  type ShareLink,
  type PartShareLink,
  type StoredFile,
  type StoredMediaKind,
} from '@/src/api';
import { LoadFailed } from '@/components/LoadFailed';
import { EmptyState } from '@/components/EmptyState';
import { FilterChip } from '@/components/FilterChip';
import { FormCard, FormHint, FormNotice } from '@/components/Form';
import { ListRow } from '@/components/ListRow';
import { OfflineStrip } from '@/components/OfflineStrip';
import { PickRow } from '@/components/PickRow';
import { BackButton, goBackOr } from '@/components/ScreenHeader';
import { SectionHeading } from '@/components/SectionHeading';
import { SheetHeader } from '@/components/SheetHeader';
import { CardListSkeleton, Skeleton } from '@/components/Skeleton';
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
import { keepAlbum, keptCopy, keptThumb, releaseAlbum, setKeptWifiOnly, syncKeptAlbum, useKeptAlbum } from '@/src/lib/photo-edit/offline/kept-albums';
import { clockTime } from '@/src/lib/dates';
import { CARD_PADDING, PAGE_MARGIN } from '@/src/lib/layout';
import { toast, toastError } from '@/src/lib/toast';
import { AlbumReorderSheet } from '@/components/AlbumReorderSheet';
import { AlbumSectionsSheet } from '@/components/AlbumSectionsSheet';
import { fetchedShare, inBatches, newKeys, selectAllCount, stillToFetch } from '@/src/lib/album-selection';

const interop = { className: { target: 'style', nativeStyleToProp: { color: true } } } as const;
cssInterop(CheckIcon, interop);
cssInterop(FileIcon, interop);
cssInterop(MusicIcon, interop);

/** What the chip row can narrow to: everything, one section, unsorted, or the picks. */
type SectionFilter = 'all' | 'none' | 'picked' | string;
type KindFilter = 'all' | Exclude<StoredMediaKind, 'other'>;

const KINDS: { key: KindFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'image', label: 'Photos' },
  { key: 'video', label: 'Films' },
  { key: 'audio', label: 'Audio' },
];

const KIND_ICONS: Record<KindFilter, LucideIcon> = {
  all: ImageIcon,
  image: ImageIcon,
  video: VideoIcon,
  audio: MusicIcon,
};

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
  icon: LucideIcon;
}[] = [
  { kind: 'image', label: 'Photos', singular: 'photo', plural: 'photos', icon: ImageIcon },
  { kind: 'video', label: 'Films', singular: 'film', plural: 'films', icon: VideoIcon },
  { kind: 'audio', label: 'Audio', singular: 'file', plural: 'files', icon: MusicIcon },
];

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
  const { width, fontScale } = useWindowDimensions();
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
  const confirm = useConfirm();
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
  // A fresh sheet per opening, so its fields start from the album as it is now.
  const [detailsRound, setDetailsRound] = useState(0);
  const [detailsError, setDetailsError] = useState<unknown>(null);
  const openDetails = () => {
    setDetailsRound((n) => n + 1);
    setDetailsError(null);
    setEditingDetails(true);
  };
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
  const filmWidth = Math.floor((width - PAGE_MARGIN * 2 - FILM_GAP) / 2);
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
    confirm.ask({
      title: 'Stop saving to Photos?',
      message: 'The files saved so far stay in Photos. The rest won’t be saved.',
      cancelLabel: 'Keep saving',
      confirmLabel: 'Stop and leave',
      onConfirm: () => {
        stopSaving.current = true;
      },
      onDone: () => navigation.dispatch(data.action),
    });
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

  const deleteKeys = (keys: string[]) => {
    setDeleteProgress({ done: 0, total: keys.length });
    deleteFiles.mutate(keys, {
      onSettled: () => setDeleteProgress(null),
      onSuccess: (result) => {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        leaveSelection();
        if (result.failed > 0) {
          toast({
            text: `${plural(result.deleted, 'file was', 'files were')} deleted. ${plural(result.failed, 'is', 'are')} still there — try those again.`,
            icon: 'failed',
          });
        }
      },
      // No Try again on it: the files are still selected, with Delete below them.
      onError: (error) => toastError('Couldn’t delete', error),
    });
  };

  const confirmDeleteSelection = () => {
    const keys = selection.keys();
    confirm.ask({
      title: `Delete ${plural(keys.length, 'file', 'files')}?`,
      message: 'They are removed from storage for good, along with their previews. This cannot be undone.',
      // Started, not waited for: the card closes, and the bar under the
      // photographs says how far a delete of hundreds has got.
      onConfirm: () => deleteKeys(keys),
    });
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
      toastError('Couldn’t move', error, () => void moveSelection(sectionId));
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
      toast({
        text: `A link to chosen files holds up to ${MAX_LINK_FILES.toLocaleString()}. To send the whole album, use Client link.`,
        icon: 'failed',
      });
      return;
    }
    void sharePart({ keys: selection.keys() });
  };

  /**
   * Saves the selection to the phone's photo library, one file at a time.
   *
   * One at a time on purpose: these are originals, often tens of megabytes, on
   * mobile data, and each is already fetched in parts side by side
   * (download-original.ts). Several files at once would only share the same
   * four connections between them.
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
        toast({
          text: 'Photos only holds photos and videos. Audio and documents can be downloaded from Virgo on the web.',
          icon: 'failed',
        });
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
          renew: () => storageApi.downloadUrl(file.key),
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
      toast({
        text: `${plural(saved, 'file was', 'files were')} saved before you stopped. The rest were left alone.`,
        icon: 'none',
      });
      return;
    }
    const skippedNote =
      skipped > 0 ? `. ${plural(skipped, 'file', 'files')} left out: Photos only holds photos and videos.` : '';
    if (saved === targets.length) {
      toast(`${plural(saved, 'file', 'files')} saved to Photos${skippedNote}`);
      return;
    }
    toast({
      text: `${saved} of ${targets.length} saved. Try the rest again on a steadier connection${skippedNote || '.'}`,
      icon: 'failed',
    });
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
          toast('Cover changed');
        },
        // One tap, nothing to fill in: say it in a toast, with the same tap again.
        onError: (error) => toastError('Couldn’t set the cover', error, setCover),
      },
    );
  };

  // ── Sections ─────────────────────────────────────────────────────────────

  // Each says a failure with the same name to try again: the card it was typed
  // in has closed.
  const rename = (id: string, name: string) =>
    renameSection.mutate(
      { id, name },
      { onError: (error) => toastError('Couldn’t rename', error, () => rename(id, name)) },
    );

  const addSection = (name: string) =>
    createSection.mutate(name, {
      onSuccess: (created) => {
        // Created from the move sheet: file the selection there straight away.
        if (selecting && selection.count > 0) void moveSelection(created.id);
        else setSection(created.id);
      },
      onError: (error) => toastError('Couldn’t add the section', error, () => addSection(name)),
    });

  const saveName = (name: string) => {
    const target = naming;
    setNaming(null);
    if (!target || !name.trim()) return;
    if (target.id) rename(target.id, name);
    else addSection(name);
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

  // Everything a chip's hold does, from the album's ⋯ (board 385).
  const [managingSections, setManagingSections] = useState(false);
  const askDeleteSection = (target: { id: string; name: string }) =>
    confirm.ask({
      title: `Delete “${target.name}”?`,
      message: 'Only the section goes. Its files stay in the album, unsorted.',
      onConfirm: () => deleteSection.mutateAsync(target.id),
    });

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
          onPress: () => askDeleteSection(menuSection),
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
  const [partsFailed, setPartsFailed] = useState(false);
  const [partLinking, setPartLinking] = useState(false);
  // A link just made to part of the album, to copy or share.
  const [madeLink, setMadeLink] = useState<PartShareLink | null>(null);
  // Whether the sheet knows if there is a link. A failed look is not "no link":
  // the sheet offered to make one, over the one a client already had.
  const [linkLookup, setLinkLookup] = useState<'done' | 'checking' | 'failed'>('done');

  /*
   * What was tapped in a sheet that has to go first: a question, the phone's
   * own share sheet. iOS will not put one up over a sheet still on its way down.
   */
  const afterSheet = useRef<(() => void) | null>(null);
  const runAfterSheet = () => {
    const run = afterSheet.current;
    afterSheet.current = null;
    run?.();
  };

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

  const loadParts = () =>
    albumShareApi.parts(albumId).then(
      (links) => {
        setParts(links);
        setPartsFailed(false);
      },
      () => setPartsFailed(true),
    );

  const checkLink = async () => {
    // On its own: a failure here must not keep the album's own link from showing.
    void loadParts();
    setLinkLookup('checking');
    try {
      const existing = await albumShareApi.get(albumId);
      setExistingLink(existing ?? null);
      if (existing?.kinds?.length) setLinkKinds(existing.kinds);
      setLinkLookup('done');
    } catch {
      // One already known from opening the album can still be copied.
      if (existingLink?.kinds?.length) setLinkKinds(existingLink.kinds);
      setLinkLookup(existingLink ? 'done' : 'failed');
    }
  };

  const openLinkSheet = async () => {
    await checkLink();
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
    // openLinkSheet is re-made each render, and this runs it once.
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
      toastError('Couldn’t create the link', error, () => void createLink());
    } finally {
      setLinking(false);
    }
  };

  const revokeLink = () => {
    let wasOn = true;
    confirm.ask({
      title: 'Turn off the client link?',
      message: 'Anyone holding it loses access straight away. You can make a new one after.',
      confirmLabel: 'Turn off',
      busyLabel: 'Turning off…',
      onConfirm: async () => {
        const { revoked } = await albumShareApi.revoke(albumId);
        wasOn = revoked;
        setExistingLink(null);
      },
      onDone: () => toast(wasOn ? 'Client link turned off' : 'There was no link to turn off'),
    });
  };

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
      setMadeLink(await albumShareApi.createPart(albumId, part));
    } catch (error) {
      toastError('Couldn’t make the link', error, () => void sharePart(part));
    } finally {
      setPartLinking(false);
    }
  };

  const revokePart = (part: PartShareLink) =>
    confirm.ask({
      title: 'Turn off this link?',
      message: `Anyone opening the link to ${partLabel(part)} loses access straight away. The album’s other links keep working.`,
      confirmLabel: 'Turn off',
      busyLabel: 'Turning off…',
      onConfirm: async () => {
        await albumShareApi.revokePart(albumId, part.id);
        setParts((current) => current.filter((p) => p.id !== part.id));
      },
      onDone: () => toast('Client link turned off'),
    });

  const setStatus = (status: 'draft' | 'review' | 'delivered') =>
    updateAlbum.mutate(
      { id: albumId, status },
      { onError: (error) => toastError('Couldn’t update the album', error, () => setStatus(status)) },
    );

  const confirmDeleteAlbum = () => setDeletingAlbum(true);

  const albumMenu = () => setMenuOpen(true);

  const manageSections = { label: 'Manage sections', onPress: () => setManagingSections(true) };
  // The rest is owner-only, like the server: a collaborator was offered all of
  // these and every one came back "Album not found". Sections are also for the
  // people who can manage the album.
  const ownerActions = [
    { label: 'Edit name and description', onPress: openDetails },
    { label: 'Client link…', onPress: () => void openLinkSheet() },
    // Only when there is one to turn off (board 293).
    ...(existingLink ? [{ label: 'Turn off client link', onPress: revokeLink }] : []),
    manageSections,
    {
      label: 'Choose cover',
      onPress: () => {
        setSelecting(true);
        toast({ text: 'Select one photograph, then tap Cover.', icon: 'none' });
      },
    },
    { label: 'Set status', onPress: () => setStatusOpen(true) },
    // It could only be chosen once, when the album was made.
    { label: 'Keep the files…', onPress: () => router.push(`/albums/${albumId}/retention`) },
    { label: kept ? 'Offline editing…' : 'Edit offline…', onPress: () => setOfflineOpen(true) },
    { label: 'Delete album', destructive: true, onPress: confirmDeleteAlbum },
  ];
  const albumActions = isOwner ? ownerActions : [
    ...(canShare ? [{ label: 'Client link…', onPress: () => void openLinkSheet() }] : []),
    manageSections,
  ];

  const saveDetails = (name: string, description: string) => {
    setDetailsError(null);
    updateAlbum.mutate(
      { id: albumId, name, description },
      {
        onSuccess: () => {
          setEditingDetails(false);
          toast('Saved');
        },
        // Said in the sheet, with what was typed still in it.
        onError: (error) => setDetailsError(error),
      },
    );
  };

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
          <View className="flex-row" style={{ gap: FILM_GAP, marginBottom: 16, paddingHorizontal: PAGE_MARGIN }}>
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
          <Text className="text-foreground text-body font-bold" accessibilityRole="header">
            {day.title}
          </Text>
          <Text className="text-muted-foreground text-meta flex-1" numberOfLines={1}>
            {count}
            {span && !selecting ? ` · ${span}` : ''}
          </Text>
          {selecting && (
            // 44 to the finger, and no taller a heading for it.
            <TextButton
              label={allChosen ? 'Clear day' : 'Select day'}
              accessibilityLabel={`${allChosen ? 'Clear day' : 'Select day'}, ${day.title}`}
              onPress={() => selection.setMany(dayFiles.map((file) => file.key), !allChosen)}
              className="-my-3"
            />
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

  // Nothing under what the grid is narrowed to, in an album that has files.
  const kindName = KINDS.find((k) => k.key === kind)?.label.toLowerCase() ?? 'files';
  const sectionHasFiles = (chips.find((chip) => chip.key === section)?.count ?? 0) > 0;
  const nothingShown: { icon: LucideIcon; title: string; body?: string } | null =
    sectionsQuery.total === 0
      ? null
      : kind !== 'all' && (section === 'all' || sectionHasFiles)
        ? { icon: KIND_ICONS[kind], title: `No ${kindName} here` }
        : section === 'picked'
          ? {
              icon: HeartIcon,
              title: 'Nothing picked yet',
              body: 'When your client chooses from the delivery link, their picks appear here.',
            }
          : section !== 'all'
            ? {
                icon: FolderInputIcon,
                title: 'Nothing in this section yet',
                body: 'Select files under All and choose Move to file them here.',
              }
            : { icon: ImageIcon, title: 'No files here' };
  const showEverything = () => {
    setSection('all');
    setKind('all');
  };

  // Icons on the two buttons only where their words still fit beside them.
  const roomy = width / fontScale >= 375;

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background">
      {/* ── The bar: the selection when there is one, else the album ── */}
      {selecting ? (
        <View>
          <View className="pl-2 pr-5 pt-3 pb-1 flex-row items-center gap-1">
            <IconButton icon={XIcon} label="Stop selecting" onPress={leaveSelection} />
            <Text
              className="flex-1 text-foreground text-heading font-bold"
              numberOfLines={1}
              accessibilityLiveRegion="polite"
            >
              {shownCount === 0
                ? 'Select files'
                : everything && openSectionName
                  ? `All ${shownCount.toLocaleString()} in ${openSectionName}`
                  : `${shownCount.toLocaleString()} selected`}
            </Text>
            <TextButton
              label={everything ? 'Clear' : 'Select all'}
              onPress={everything ? clearAll : selectAll}
              disabled={listTotal === 0 && files.length === 0}
              accessibilityLabel={
                everything
                  ? 'Clear the selection'
                  : openSectionName
                    ? `Select all ${listTotal.toLocaleString()} in ${openSectionName}`
                    : `Select all ${listTotal.toLocaleString()}`
              }
              className="pl-3"
            />
          </View>
          {/* The rest of the list on its way, so that all means all. */}
          {gettingRest ? (
            <View
              className="mx-5 mb-2 rounded-[20px] border border-border/40 bg-card px-4 py-2.5"
              accessibilityLiveRegion="polite"
            >
              {isFetchNextPageError ? (
                <View className="flex-row items-center gap-3">
                  <Text className="flex-1 text-foreground text-meta">
                    Couldn’t get the other {stillToFetch(listTotal, files.length).toLocaleString()}. Save, Link, Move
                    and Delete wait until every one is in.
                  </Text>
                  <TextButton label="Try again" onPress={() => void fetchNextPage()} />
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
          <View className="px-5 pt-3 pb-1 flex-row items-center gap-3">
            <BackButton onPress={() => goBackOr('/albums')} />
            {/* Once the title below has folded away, the album is named here,
                and what was under it moves up beside it. */}
            <View className="flex-1 min-w-0">
              {folded ? (
                <>
                  <Text className="text-foreground text-control font-bold" numberOfLines={1}>
                    {album.name}
                  </Text>
                  <Text className="text-muted-foreground text-meta" numberOfLines={1}>
                    {countsLine}
                  </Text>
                </>
              ) : null}
            </View>
            {/* The client link too: it is how the album is sent, and it went
                with the title as soon as the photographs were scrolled. */}
            <View className="flex-row items-center -mr-2">
              {folded && canShare && (
                <View>
                  <IconButton
                    icon={LinkIcon}
                    label={existingLink ? 'Client link, on' : 'Client link'}
                    onPress={() => void openLinkSheet()}
                  />
                  {existingLink ? <LinkOnDot /> : null}
                </View>
              )}
              {folded && canUpload && (
                <IconButton icon={UploadIcon} label="Upload" onPress={() => setUploadOpen(true)} />
              )}
              {folded && files.length > 0 && canSelect && (
                <IconButton icon={CircleCheckIcon} label="Select files" onPress={() => setSelecting(true)} />
              )}
              {canManage && <IconButton icon={MoreHorizontalIcon} label="Album options" onPress={albumMenu} />}
            </View>
          </View>
          <OfflineStrip />

          {/* The album, said once and large. It folds away as the photographs
              are scrolled: it was a card of four rows that never moved, and a
              third of the screen stood between you and the first frame. */}
          <Animated.View style={[{ overflow: 'hidden' }, foldStyle]} pointerEvents={folded ? 'none' : 'auto'}>
            <View
              className="px-5 pt-2 pb-1.5"
              onLayout={(event) => setHeadHeight(Math.round(event.nativeEvent.layout.height))}
            >
              {workspace ? (
                <Pressable
                  onPress={() => router.push(`/workspaces/${workspace.id}`)}
                  accessibilityRole="link"
                  accessibilityLabel={`${workspace.name}, workspace`}
                  // Mostly downwards: this part of the page ends just above it.
                  hitSlop={{ top: 7, bottom: 19, left: 12, right: 12 }}
                  className="self-start active:opacity-60"
                >
                  <Text className="text-muted-foreground text-meta font-semibold" numberOfLines={1}>
                    {workspace.name}
                  </Text>
                </Pressable>
              ) : null}
              <Text
                className="text-foreground text-display font-bold tracking-tight"
                numberOfLines={2}
                accessibilityRole="header"
              >
                {album.name}
              </Text>
              {/* A dot and a word. It was an uppercase pill, the loudest thing
                  on the screen, for the thing least often changed. */}
              <View className="flex-row items-center gap-1.5 mt-1">
                <View className={`w-2 h-2 rounded-full ${status.dot}`} />
                <Text className="text-secondary-foreground text-body flex-1" numberOfLines={1}>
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
                  hitSlop={13}
                  className="self-start flex-row items-center gap-1 active:opacity-60"
                >
                  <Text className="text-muted-foreground text-meta">{retention}</Text>
                  {isOwner ? <ChevronRightIcon size={14} color={palette.mutedForeground} /> : null}
                </Pressable>
              ) : null}

              {/* One filled button, and the rest quiet beside it. */}
              {(canUpload || canShare || canSelect) && (
                <View className="flex-row gap-2 mt-4">
                  {canUpload && (
                    <Button
                      label="Upload"
                      icon={roomy ? UploadIcon : undefined}
                      onPress={() => setUploadOpen(true)}
                      className="flex-1"
                    />
                  )}
                  {canShare && (
                    // A little wider than Upload, for its longer words.
                    <View className="flex-[1.2]">
                      <Button
                        tone="quiet"
                        label="Client link"
                        icon={roomy ? LinkIcon : undefined}
                        accessibilityLabel={existingLink ? 'Client link, on' : 'Client link'}
                        onPress={() => void openLinkSheet()}
                      />
                      {existingLink ? <LinkOnDot /> : null}
                    </View>
                  )}
                  {files.length > 0 && canSelect && (
                    <IconButton filled icon={CircleCheckIcon} label="Select files" onPress={() => setSelecting(true)} />
                  )}
                </View>
              )}
            </View>
          </Animated.View>
        </>
      )}

      <Animated.View style={[{ flex: 1, backgroundColor: palette.background }, liftStyle]}>
      {/* ── Sections, and one button for everything else that narrows ── */}
      <View className="flex-row items-center border-b border-border/40">
        <ScrollView
          horizontal
          className="flex-1"
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 8, paddingLeft: PAGE_MARGIN, paddingRight: 12, paddingVertical: 10 }}
        >
          {chips.map((chip) => {
            const named = chip.key !== 'all' && chip.key !== 'none' && chip.key !== 'picked';
            return (
              <FilterChip
                key={chip.key}
                label={chip.label}
                total={chip.count}
                on={section === chip.key}
                // Before the client's picks.
                icon={chip.icon === 'heart' ? HeartIcon : undefined}
                iconFilled
                accessibilityLabel={`${chip.label}, ${plural(chip.count, 'file', 'files')}`}
                onPress={() => setSection(chip.key)}
                onLongPress={named ? () => sectionMenu(chip.key) : undefined}
                accessibilityHint={named && canManage ? 'Hold to rename, reorder or delete' : undefined}
              />
            );
          })}
          {canManage && (
            <FilterChip
              icon={PlusIcon}
              label="Section"
              accessibilityLabel="Add a section"
              onPress={() => setNaming({ initial: '' })}
            />
          )}
        </ScrollView>
        {/* Kind and order, behind one button that says when it is narrowing.
            They were a second row of their own: four tabs, a Newest box and a
            tick, all the width of the screen, above every album. */}
        {selecting ? null : narrowed ? (
          <View className="ml-2 mr-5">
            <FilterChip
              on
              icon={ListFilterIcon}
              label={narrowed}
              accessibilityLabel={`${narrowed}, show and sort`}
              onPress={() => setFilterOpen(true)}
            />
          </View>
        ) : (
          <IconButton
            icon={ListFilterIcon}
            label="Show and sort"
            onPress={() => setFilterOpen(true)}
            className="ml-1 mr-2"
          />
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
                <GridSkeleton kind={kind} columns={columns} tile={tile} filmWidth={filmWidth} />
              ) : filesQuery.loadFailed ? (
                <View className="pt-8">
                  <LoadFailed
                    compact
                    what={kind === 'all' ? 'this album' : `the ${kindName}`}
                    onRetry={() => void filesQuery.refetch()}
                  />
                </View>
              ) : nothingShown ? (
                <View className="pt-8">
                  <EmptyState {...nothingShown} action={{ label: 'Show all', onPress: showEverything }} />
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
        <SafeAreaView edges={['bottom']} className="absolute left-0 right-0 bottom-0 bg-card border-t border-border/40">
          {deletingNow && deleteProgress ? (
            <View
              className="px-5 pt-3.5 pb-2"
              accessible
              accessibilityRole="progressbar"
              accessibilityLiveRegion="polite"
              accessibilityLabel={`Deleting ${deleteProgress.total}, ${deleteProgress.done} done`}
              accessibilityValue={{ min: 0, max: deleteProgress.total, now: deleteProgress.done }}
            >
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
              <BulkButton icon={Trash2Icon} label="Delete" danger disabled={busy} onPress={confirmDeleteSelection} />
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
          className="absolute left-0 right-0 px-5"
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
            <TextButton
              label="Cancel"
              accessibilityLabel="Cancel saving"
              onPress={() => {
                stopSaving.current = true;
              }}
            />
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
        <View className="gap-5">
          <View className="gap-2" accessibilityRole="radiogroup">
            <SectionHeading quiet>Show</SectionHeading>
            <FormCard>
              {KINDS.map((option, at) => (
                <PickRow
                  key={option.key}
                  first={at === 0}
                  title={option.key === 'all' ? 'Everything' : option.label}
                  value={(option.key === 'all'
                    ? counts.image + counts.video + counts.audio + counts.other
                    : counts[option.key]
                  ).toLocaleString()}
                  on={kind === option.key}
                  // One choice, and you are back at the photographs to see it.
                  onPress={() => {
                    setKind(option.key);
                    setFilterOpen(false);
                  }}
                />
              ))}
            </FormCard>
          </View>
          <View className="gap-2" accessibilityRole="radiogroup">
            <SectionHeading quiet>Order</SectionHeading>
            <FormCard>
              {(['newest', 'oldest'] as const).map((value, at) => (
                <PickRow
                  key={value}
                  first={at === 0}
                  title={value === 'newest' ? 'Newest first' : 'Oldest first'}
                  on={order === value}
                  onPress={() => {
                    setOrder(value);
                    setFilterOpen(false);
                  }}
                />
              ))}
            </FormCard>
          </View>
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
        <FormCard>
          {sectionsQuery.sections.map((s, at) => (
            <ListRow
              key={s.id}
              first={at === 0}
              title={s.name}
              value={s.count.toLocaleString()}
              arrow={false}
              onPress={() => void moveSelection(s.id)}
            />
          ))}
          {sectionsQuery.sections.length > 0 && (
            <ListRow title="No section" arrow={false} onPress={() => void moveSelection(null)} />
          )}
          <ListRow
            first={sectionsQuery.sections.length === 0}
            icon={PlusIcon}
            title="New section…"
            arrow={false}
            onPress={() => {
              setMoving(false);
              // The name sheet waits for this one to be gone: iOS presents a
              // modal from the same place this sheet is leaving from, and
              // refuses to while it is still on its way down.
              setNameAfterMove(true);
            }}
          />
        </FormCard>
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
        onRetry={() => void syncKeptAlbum(albumId, { force: true })}
        // An alert, not the app's own card: this sheet is still open, and iOS
        // puts no second one up beside it.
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
          goBackOr('/albums');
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
        key={`details-${detailsRound}`}
        visible={editingDetails}
        initialName={album?.name ?? ''}
        initialDescription={album?.description ?? ''}
        saving={updateAlbum.isPending}
        error={detailsError}
        onClose={() => setEditingDetails(false)}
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

      <AlbumSectionsSheet
        visible={managingSections}
        sections={sectionsQuery.sections}
        canShare={canShare}
        onLink={(target) => void sharePart({ sectionId: target.id })}
        onRename={(target) => setNaming({ id: target.id, initial: target.name })}
        onDelete={askDeleteSection}
        onReorder={openReorder}
        onAdd={() => setNaming({ initial: '' })}
        onClose={() => setManagingSections(false)}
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
      <Sheet
        visible={linkOpen}
        onClose={() => setLinkOpen(false)}
        onClosed={runAfterSheet}
        title="Client link"
      >
        <View className="gap-5">
          {linkLookup === 'checking' ? (
            <View
              className="py-10 items-center"
              accessible
              accessibilityRole="progressbar"
              accessibilityLabel="Checking the client link"
            >
              <ActivityIndicator color={palette.primary} />
            </View>
          ) : linkLookup === 'failed' ? (
            <FormNotice
              tone="error"
              icon={CloudOffIcon}
              title="Couldn’t check the client link"
              body="This album may already have one. Check your connection and try again."
              action={{ label: 'Try again', onPress: () => void checkLink() }}
            />
          ) : (
            <View className="gap-4">
              {/* What the link gives, in four lines (board 293). Each is what
                  the API does: only the ticked kinds are served, picks are on
                  for a client link, downloads are the originals, and a link
                  has no end date until it is turned off. */}
              <FormCard>
                <View className="p-4 gap-2">
                  <SectionHeading quiet>What your client gets</SectionHeading>
                  <ClientGets icon={EyeIcon} color={palette.mutedForeground} text="The kinds you tick below, nothing else in the album" />
                  <ClientGets icon={HeartIcon} color={palette.mutedForeground} text="Hearts to pick favourites; their picks show up here" />
                  <ClientGets icon={DownloadIcon} color={palette.mutedForeground} text="Full-size downloads, one at a time or all at once" />
                  <ClientGets icon={LockIcon} color={palette.mutedForeground} text="A link that works until you turn it off" />
                </View>
              </FormCard>
              <FormCard>
                {LINK_SCOPE_ROWS.map((row, at) => (
                  <PickRow
                    key={row.kind}
                    many
                    first={at === 0}
                    icon={row.icon}
                    title={row.label}
                    note={plural(albumCounts[row.kind], row.singular, row.plural)}
                    on={linkKinds.includes(row.kind)}
                    onPress={() =>
                      setLinkKinds((current) =>
                        current.includes(row.kind)
                          ? current.filter((k) => k !== row.kind)
                          : [...current, row.kind],
                      )
                    }
                  />
                ))}
              </FormCard>
              {existingLink && (
                <FormCard>
                  <View className="p-4 gap-2">
                    <SectionHeading quiet>Current link</SectionHeading>
                    <Text selectable className="text-foreground text-body" numberOfLines={2}>
                      {existingLink.url}
                    </Text>
                    <LinkActions
                      url={existingLink.url}
                      copied={copiedUrl === existingLink.url}
                      onCopy={copyLink}
                      onShare={shareLinkUrl}
                      onOpen={openLinkUrl}
                    />
                  </View>
                </FormCard>
              )}
              {linkKinds.length === 0 && <FormHint wrong>Pick at least one kind of media.</FormHint>}
              <View className="gap-1">
                <Button
                  size="lg"
                  label={existingLink ? 'Update what is shared' : 'Make link'}
                  busy={linking && 'Saving…'}
                  disabled={linkKinds.length === 0}
                  onPress={() => void createLink()}
                />
                {/* On its own line under the main button, away from Copy. */}
                {existingLink ? (
                  <TextButton
                    tone="danger"
                    icon={null}
                    label="Turn off this link"
                    onPress={() => {
                      afterSheet.current = revokeLink;
                      setLinkOpen(false);
                    }}
                  />
                ) : null}
              </View>
            </View>
          )}

          {/* Links to a section or a selection: each copied or turned off on its own. */}
          {linkLookup === 'done' || parts.length > 0 ? (
            <View className="gap-2">
              <SectionHeading quiet>Links to part of the album</SectionHeading>
              {parts.length > 0 ? (
                <View className="gap-4">
                  {parts.map((part) => (
                    <FormCard key={part.id}>
                      <View className="px-4 pt-4 pb-1 gap-2">
                        <Text className="text-foreground text-body font-semibold" numberOfLines={1}>
                          {partLabel(part)}
                        </Text>
                        <LinkActions
                          url={part.url}
                          copied={copiedUrl === part.url}
                          onCopy={copyLink}
                          onShare={shareLinkUrl}
                          onOpen={openLinkUrl}
                        />
                        <TextButton
                          tone="danger"
                          icon={null}
                          label="Turn off this link"
                          accessibilityLabel={`Turn off this link, to ${partLabel(part)}`}
                          onPress={() => {
                            afterSheet.current = () => revokePart(part);
                            setLinkOpen(false);
                          }}
                        />
                      </View>
                    </FormCard>
                  ))}
                </View>
              ) : partsFailed ? (
                <FormCard>
                  <LoadFailed inline what="these links" onRetry={() => void loadParts()} />
                </FormCard>
              ) : (
                <Text className="text-muted-foreground text-meta">
                  To send only part of the album, select files and tap Link, or open Manage sections in the album’s menu and choose Client link.
                </Text>
              )}
            </View>
          ) : null}
        </View>
      </Sheet>

      {/* ── A link just made to part of the album ── */}
      <BottomSheet visible={!!madeLink} onClose={() => setMadeLink(null)} onClosed={runAfterSheet}>
        {madeLink ? (
          <>
            <SheetHeader
              title={
                madeLink.scope === 'section'
                  ? `Link to ${madeLink.sectionName ?? 'the section'}`
                  : `Link to ${plural(madeLink.fileCount, 'file', 'files')}`
              }
              note="Only these, nothing else in the album. Turn it off any time from Client link."
            />
            <Text selectable className="text-foreground text-body px-5 pb-1" numberOfLines={2}>
              {madeLink.url}
            </Text>
            <ListRow
              sheet
              icon={CopyIcon}
              title="Copy link"
              onPress={() => {
                setMadeLink(null);
                void copyLink(madeLink.url).then(() => toast('Link copied'));
              }}
            />
            <ListRow
              sheet
              icon={ShareIcon}
              title="Share…"
              onPress={() => {
                afterSheet.current = () => shareLinkUrl(madeLink.url);
                setMadeLink(null);
              }}
            />
            <TextButton tone="quiet" label="Done" onPress={() => setMadeLink(null)} className="mx-5" />
          </>
        ) : null}
      </BottomSheet>
      {confirm.element}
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
            <Text className="text-muted-foreground text-meta mt-1.5 text-center" numberOfLines={2}>
              {file.mediaTitle || file.originalName}
            </Text>
          )}
        </View>
      )}

      {kind === 'video' && (
        <View className="absolute right-1 bottom-1 flex-row items-center gap-1 rounded-md bg-scrim/70 px-1.5 py-0.5">
          {/* The colour itself: fill="currentColor" draws hollow on a phone. */}
          <PlayIcon size={10} color={PALETTES.light.actionForeground} fill={PALETTES.light.actionForeground} />
          {file.durationMs ? (
            <Text className="text-white text-eyebrow font-semibold">{clock(file.durationMs / 1000)}</Text>
          ) : null}
        </View>
      )}

      {file.picked && !selecting && (
        <View className="absolute left-1 top-1 w-5 h-5 rounded-full bg-action items-center justify-center">
          <HeartIcon size={11} color={PALETTES.light.actionForeground} fill={PALETTES.light.actionForeground} />
        </View>
      )}

      {file.processingStatus === 'pending' && (
        <View className="absolute inset-0 items-center justify-center bg-scrim/55">
          {/* White in both themes, over a shade that is dark in both. */}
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
          <View className="w-9 h-9 rounded-full bg-scrim/55 items-center justify-center">
            <PlayIcon size={14} color={PALETTES.light.actionForeground} fill={PALETTES.light.actionForeground} />
          </View>
        ) : null}
        {length ? (
          <View className="absolute right-1.5 bottom-1.5 rounded-md bg-scrim/70 px-1.5 py-0.5">
            <Text className="text-white text-eyebrow font-semibold">{length}</Text>
          </View>
        ) : null}
        {file.picked && !selecting ? (
          <View className="absolute left-1.5 top-1.5 w-5 h-5 rounded-full bg-action items-center justify-center">
            <HeartIcon size={11} color={PALETTES.light.actionForeground} fill={PALETTES.light.actionForeground} />
          </View>
        ) : null}
        {file.processingStatus === 'pending' ? (
          <View className="absolute inset-0 items-center justify-center bg-scrim/55">
            <ActivityIndicator size="small" color={PALETTES.light.actionForeground} />
          </View>
        ) : null}
        {selecting ? <SelectMark selected={selected} /> : null}
      </View>
      <Text className="text-foreground text-body font-semibold mt-2" numberOfLines={1}>
        {name}
      </Text>
      {/* The time it was shot. Its length is on the picture already, and was
          here a second time. */}
      <Text className="text-muted-foreground text-meta">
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
  return clockTime(new Date(2000, 0, 1, hh, mm));
}

/** The tick on a tile while selecting: filled when chosen, an empty ring when not. */
function SelectMark({ selected }: { selected: boolean }) {
  return (
    <View
      className={`absolute right-1.5 top-1.5 w-6 h-6 rounded-full items-center justify-center border-2 border-white ${
        selected ? 'bg-action' : 'bg-scrim/25'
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
  danger,
}: {
  icon: LucideIcon;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  danger?: boolean;
}) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const [words, ink] = disabled
    ? ['text-muted-foreground', palette.mutedForeground]
    : danger
      ? ['text-destructive', palette.destructive]
      : ['text-foreground', palette.foreground];
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
      className="flex-1 h-14 items-center justify-center gap-1 active:opacity-60"
    >
      <Icon size={20} color={ink} />
      <Text className={`text-meta font-semibold ${words}`}>{label}</Text>
    </Pressable>
  );
}

/** On a button for the client link: there is one, and it works. The button's own name says so too. */
function LinkOnDot() {
  return <View pointerEvents="none" className="absolute top-2 right-2 w-2 h-2 rounded-full bg-success" />;
}

/** One line of "What your client gets": a glyph and a sentence. */
function ClientGets({ icon: Icon, color, text }: { icon: LucideIcon; color: string; text: string }) {
  return (
    <View className="flex-row items-start gap-3">
      <View className="pt-px">
        <Icon size={16} color={color} />
      </View>
      <Text className="flex-1 text-foreground text-meta">{text}</Text>
    </View>
  );
}

/**
 * Copy, Share… and Open under a link (board 293). They were three words 20pt
 * tall; Copy now says Copied for two seconds.
 */
function LinkActions({
  url,
  copied,
  onCopy,
  onShare,
  onOpen,
}: {
  url: string;
  copied: boolean;
  onCopy: (url: string) => void;
  onShare: (url: string) => void;
  onOpen: (url: string) => void;
}) {
  return (
    <View className="flex-row flex-wrap gap-2">
      <Button
        size="sm"
        tone="quiet"
        icon={copied ? CheckIcon : CopyIcon}
        label={copied ? 'Copied' : 'Copy'}
        accessibilityLabel={copied ? 'Copied' : 'Copy link'}
        onPress={() => onCopy(url)}
      />
      <Button
        size="sm"
        tone="quiet"
        icon={ShareIcon}
        label="Share…"
        accessibilityLabel="Share link"
        onPress={() => onShare(url)}
      />
      <Button
        size="sm"
        tone="quiet"
        icon={ExternalLinkIcon}
        label="Open"
        accessibilityLabel="Open the link as your client sees it"
        onPress={() => onOpen(url)}
      />
    </View>
  );
}

/** The grid in outline, in whichever shape it is about to take, while its first page loads. */
function GridSkeleton({
  kind,
  columns,
  tile,
  filmWidth,
}: {
  kind: KindFilter;
  columns: number;
  tile: number;
  filmWidth: number;
}) {
  if (kind === 'audio') return <CardListSkeleton />;
  const films = kind === 'video';
  const shape = films
    ? { width: filmWidth, height: Math.round((filmWidth * 9) / 16) }
    : { width: tile, height: tile };
  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel="Loading">
      <View className="px-5 pt-4 pb-2.5">
        <Skeleton style={{ width: 120, height: 21 }} />
      </View>
      {Array.from({ length: 5 }, (_, row) => (
        <View
          key={row}
          className="flex-row"
          style={
            films
              ? { gap: FILM_GAP, marginBottom: 16, paddingHorizontal: PAGE_MARGIN }
              : { gap: HAIRLINE, marginBottom: HAIRLINE }
          }
        >
          {Array.from({ length: films ? 2 : columns }, (_, column) => (
            <Skeleton key={column} className={films ? 'rounded-[14px]' : 'rounded-none'} style={shape} />
          ))}
        </View>
      ))}
    </View>
  );
}

/**
 * A bottom sheet whose rows scroll under its title, for an album with more
 * sections than a phone is tall.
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
      <SheetHeader title={title} />
      <ScrollView
        alwaysBounceVertical={false}
        contentContainerStyle={{ paddingHorizontal: PAGE_MARGIN, paddingBottom: CARD_PADDING }}
      >
        {children}
      </ScrollView>
    </BottomSheet>
  );
}

const MediaTile = memo(MediaTileBase);
const FilmCard = memo(FilmCardBase);
const AlbumRecordingRow = memo(AlbumRecordingRowBase);
