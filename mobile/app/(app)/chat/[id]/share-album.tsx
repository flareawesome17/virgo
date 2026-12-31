import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  ScrollView,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { ImagesIcon, MusicIcon, PlayIcon } from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import {
  describeAlbumCount,
  MAX_CARD_FILES,
  type Album,
  type StoredFile,
} from '@/src/api';
import {
  kindOf,
  useAlbumFiles,
  useAlbumSections,
  useAuth,
  useConversation,
  useInfiniteAlbums,
  useParticipants,
  useTheme,
  type MediaKind,
} from '@/src/hooks';
import { PAGE_MARGIN, usePageBottom } from '@/src/lib/layout';
import { EmptyState } from '@/components/EmptyState';
import { FilterChip } from '@/components/FilterChip';
import { FormFooter } from '@/components/Form';
import { FormHeader } from '@/components/FormHeader';
import { InsetFrame } from '@/components/InsetFrame';
import { ListRow } from '@/components/ListRow';
import { LoadFailed } from '@/components/LoadFailed';
import { RemoteImage } from '@/components/RemoteImage';
import { goBackOr } from '@/components/ScreenHeader';
import { CardListSkeleton, Skeleton } from '@/components/Skeleton';
import { firstNameOf } from '@/components/chat/chat-words';
import { useStepBack } from '@/src/lib/step-back';
import { toast } from '@/src/lib/toast';
import { useCardSender } from '@/components/chat/cards/useCardSender';
import { PALETTES } from '@/theme';

for (const Icon of [ImagesIcon, MusicIcon, PlayIcon]) {
  cssInterop(Icon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
}

/** The space between tiles, as on the album's own grid. */
const GAP = 2;
const COLUMNS = 3;

/** What is chosen in one album, by key. */
type Picks = ReadonlyMap<string, MediaKind>;
const NO_PICKS: Picks = new Map();

/** "12 photos", "2 films", "14 files" for a mix — the server names the card the same way. */
function countWords(kinds: Iterable<MediaKind>, n: number): string {
  const list = [...kinds];
  const noun = list.every((k) => k === 'image')
    ? n === 1 ? 'photo' : 'photos'
    : list.every((k) => k === 'video')
      ? n === 1 ? 'film' : 'films'
      : n === 1 ? 'file' : 'files';
  return `${n} ${noun}`;
}

/**
 * Album photos for a chat: an album you manage, then the photos in it to
 * send. They go as a client link to just those — nothing is copied, so the
 * sender's storage does not change — and the card lands in the thread.
 */
export default function ShareAlbumScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user } = useAuth();
  const { participants } = useParticipants(id);
  const { conversation } = useConversation(id);
  const [album, setAlbum] = useState<Album | null>(null);
  // Kept here, album by album, so going back to the albums loses nothing.
  const [picks, setPicks] = useState<ReadonlyMap<string, Picks>>(() => new Map());
  const pickIn = useCallback((albumId: string, change: (was: Picks) => Picks) => {
    setPicks((all) => {
      const was = all.get(albumId) ?? NO_PICKS;
      const next = change(was);
      return next === was ? all : new Map(all).set(albumId, next);
    });
  }, []);

  const others = participants.filter((p) => p.id !== user?.id);
  const isGroup = conversation?.isGroup ?? participants.length > 2;
  const first = others[0]?.name ?? conversation?.title ?? '';
  const audience = isGroup ? null : first ? firstNameOf(first) : null;

  const backToAlbums = () => setAlbum(null);
  const allowLeave = useStepBack(album !== null, backToAlbums);

  if (!id) return null;

  return (
    <InsetFrame edges={['top']}>
      {album ? (
        <PhotoPicker
          key={album.id}
          conversationId={id}
          album={album}
          audience={audience}
          chosen={picks.get(album.id) ?? NO_PICKS}
          onChoose={pickIn}
          onBack={backToAlbums}
          onSent={() => {
            allowLeave();
            goBackOr(`/chat/${id}`);
          }}
        />
      ) : (
        <AlbumChooser userId={user?.id} picks={picks} onPick={setAlbum} />
      )}
    </InsetFrame>
  );
}

// ─── Choosing the album ──────────────────────────────────────────────────────

/** Only albums you own or manage: the server makes a client link for no one else. */
function canShare(album: Album, userId: string | undefined): boolean {
  if (album.my_access === 'owner' || album.my_access === 'manage') return true;
  // An API older than my_access: your own, as far as can be told.
  return album.my_access === undefined && !!userId && album.user_id === userId;
}

function AlbumChooser({
  userId,
  picks,
  onPick,
}: {
  userId: string | undefined;
  /** What is chosen in each already, said on its row. */
  picks: ReadonlyMap<string, Picks>;
  onPick: (album: Album) => void;
}) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const pageBottom = usePageBottom();
  const query = useInfiniteAlbums({ orderBy: 'updated_at', direction: 'desc' }, { enabled: !!userId });
  const { albums: listed, isLoading, loadFailed, refetch, fetchNextPage, hasNextPage, isFetchingNextPage } = query;
  const albums = useMemo(() => listed.filter((a) => canShare(a, userId)), [listed, userId]);

  // A page with none of yours on it — all shared with you to view — is not
  // the end of the list: keep reading until one is, or there are no more.
  const searching = albums.length === 0 && !!hasNextPage && !loadFailed;
  useEffect(() => {
    if (searching && !isFetchingNextPage) void fetchNextPage();
  }, [searching, isFetchingNextPage, fetchNextPage]);

  const renderItem = useCallback(
    ({ item }: { item: Album }) => {
      const counts = item.counts ? describeAlbumCount(item.counts) : `${item.item_count} files`;
      const chosen = picks.get(item.id)?.size ?? 0;
      return (
        <ListRow
          sheet
          arrow
          lines={2}
          lead={
            <View className="w-12 h-12 rounded-[10px] bg-muted overflow-hidden items-center justify-center">
              {item.cover_url ? (
                <RemoteImage source={{ uri: item.cover_url }} style={{ width: '100%', height: '100%' }} contentFit="cover" />
              ) : (
                <ImagesIcon size={20} className="text-muted-foreground" />
              )}
            </View>
          }
          title={item.name}
          note={chosen > 0 ? `${counts} · ${chosen} chosen` : counts}
          onPress={() => onPick(item)}
          accessibilityHint="Choose photos from it"
        />
      );
    },
    [onPick, picks],
  );

  let body;
  if (albums.length === 0 && (isLoading || searching)) {
    body = <CardListSkeleton />;
  } else if (albums.length === 0 && loadFailed) {
    body = <LoadFailed what="your albums" onRetry={() => void refetch()} />;
  } else if (albums.length === 0) {
    body = (
      <EmptyState
        fill
        icon={ImagesIcon}
        title="No albums to share yet"
        body="Albums you own or manage show here. Their photos go as a link, so nothing is copied."
      />
    );
  } else {
    body = (
      <FlatList
        data={albums}
        keyExtractor={(a) => a.id}
        renderItem={renderItem}
        onEndReached={() => {
          if (hasNextPage && !isFetchingNextPage) void fetchNextPage();
        }}
        onEndReachedThreshold={0.5}
        contentContainerStyle={{ paddingBottom: pageBottom }}
        ListHeaderComponent={
          <Text className="text-muted-foreground text-meta px-5 pt-4 pb-2">
            {"Albums you own or manage. Their photos go as a link, so your storage doesn't change."}
          </Text>
        }
        ListFooterComponent={
          isFetchingNextPage ? (
            <View className="py-4 items-center">
              <ActivityIndicator size="small" color={palette.primary} />
            </View>
          ) : null
        }
      />
    );
  }

  return (
    <View className="flex-1">
      <FormHeader title="Album photos" subtitle="Choose an album" />
      {body}
    </View>
  );
}

// ─── Choosing the photos ─────────────────────────────────────────────────────

function PhotoPicker({
  conversationId,
  album,
  audience,
  chosen,
  onChoose,
  onBack,
  onSent,
}: {
  conversationId: string;
  album: Album;
  /** In a direct chat, the other person's first name; null in a group. */
  audience: string | null;
  chosen: Picks;
  onChoose: (albumId: string, change: (was: Picks) => Picks) => void;
  onBack: () => void;
  onSent: () => void;
}) {
  const { width } = useWindowDimensions();
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const [section, setSection] = useState<string>('all');
  const { sections } = useAlbumSections(album.id);
  const files = useAlbumFiles(album.id, section === 'all' ? {} : { section });
  const { fetchNextPage, hasNextPage, isFetchingNextPage } = files;
  const setChosen = useCallback((change: (was: Picks) => Picks) => onChoose(album.id, change), [onChoose, album.id]);
  const [gathering, setGathering] = useState(false);
  const sender = useCardSender(conversationId);

  const tile = Math.floor((width - GAP * (COLUMNS - 1)) / COLUMNS);
  const order = useMemo(() => new Map([...chosen.keys()].map((key, i) => [key, i])), [chosen]);
  const shown = files.files;
  const allShownChosen = shown.length > 0 && !hasNextPage && shown.every((f) => chosen.has(f.key));

  const toggle = useCallback(
    (file: StoredFile) => {
      setChosen((prev) => {
        const next = new Map(prev);
        if (next.has(file.key)) {
          next.delete(file.key);
          return next;
        }
        if (next.size >= MAX_CARD_FILES) {
          toast({ text: `You can send up to ${MAX_CARD_FILES} at a time.`, icon: 'none' });
          return prev;
        }
        next.set(file.key, kindOf(file.contentType));
        return next;
      });
    },
    [setChosen],
  );

  /** Everything in what is shown — the section, or the whole album — up to the limit. */
  const selectAll = async () => {
    if (gathering) return;
    let list = shown;
    if (hasNextPage) {
      setGathering(true);
      try {
        let result = await fetchNextPage();
        while (
          result.hasNextPage &&
          !result.isFetchNextPageError &&
          (result.data?.pages.reduce((n, p) => n + p.data.length, 0) ?? 0) < MAX_CARD_FILES + chosen.size
        ) {
          result = await fetchNextPage();
        }
        list = result.data?.pages.flatMap((p) => p.data) ?? list;
        if (result.isFetchNextPageError) toast({ text: "Couldn't load all of them. The ones here are chosen.", icon: 'none' });
      } finally {
        setGathering(false);
      }
    }
    let capped = false;
    setChosen((prev) => {
      const next = new Map(prev);
      for (const f of list) {
        if (next.has(f.key)) continue;
        if (next.size >= MAX_CARD_FILES) {
          capped = true;
          break;
        }
        next.set(f.key, kindOf(f.contentType));
      }
      return next;
    });
    if (capped) toast({ text: `The first ${MAX_CARD_FILES} are chosen. That's the most one card can send.`, icon: 'none' });
  };

  const clearShown = () => {
    setChosen((prev) => {
      const next = new Map(prev);
      for (const f of shown) next.delete(f.key);
      return next;
    });
  };

  const n = chosen.size;
  const words = n > 0 ? countWords(chosen.values(), n) : '';
  const send = () => {
    if (n === 0 || sender.isPending) return;
    sender.send(
      { kind: 'album-photos', albumId: album.id, keys: [...chosen.keys()] },
      { onSuccess: onSent, onError: (words) => toast({ text: words, icon: 'failed' }) },
    );
  };

  const renderItem = useCallback(
    ({ item, index }: { item: StoredFile; index: number }) => (
      <PickTile file={item} index={index} size={tile} position={order.get(item.key)} onPress={toggle} />
    ),
    [tile, order, toggle],
  );

  let grid;
  if (shown.length === 0 && files.isLoading) {
    grid = (
      <View
        className="flex-row flex-wrap"
        style={{ gap: GAP, paddingTop: GAP }}
        accessible
        accessibilityRole="progressbar"
        accessibilityLabel="Loading the photos"
      >
        {Array.from({ length: COLUMNS * 4 }, (_, i) => (
          <Skeleton key={i} className="rounded-none" style={{ width: tile, height: tile }} />
        ))}
      </View>
    );
  } else if (shown.length === 0 && files.loadFailed) {
    grid = <LoadFailed what="the photos" onRetry={() => void files.refetch()} />;
  } else if (shown.length === 0) {
    grid = (
      <EmptyState
        fill
        icon={ImagesIcon}
        title={section === 'all' ? 'Nothing in this album yet' : 'Nothing in this section yet'}
      />
    );
  } else {
    grid = (
      <FlatList
        data={shown}
        keyExtractor={(f) => f.key}
        renderItem={renderItem}
        numColumns={COLUMNS}
        columnWrapperStyle={{ gap: GAP }}
        contentContainerStyle={{ gap: GAP, paddingTop: GAP, paddingBottom: GAP }}
        extraData={order}
        onEndReached={() => {
          if (hasNextPage && !isFetchingNextPage) void fetchNextPage();
        }}
        onEndReachedThreshold={0.6}
        removeClippedSubviews
        ListFooterComponent={
          isFetchingNextPage ? (
            <View className="py-4 items-center">
              <ActivityIndicator size="small" color={palette.primary} />
            </View>
          ) : null
        }
      />
    );
  }

  const tabs = [{ id: 'all', name: 'All' }, ...sections.map((s) => ({ id: s.id, name: s.name }))];

  return (
    <View className="flex-1">
      <FormHeader
        title={album.name}
        subtitle={audience ? `Choose what ${audience} sees` : 'Choose what everyone here sees'}
        // From the photos the X goes back to the albums, as it goes back a
        // step in New showcase; from the albums it leaves.
        onClose={onBack}
        action={
          shown.length > 0
            ? {
                label: allShownChosen ? 'Clear' : 'Select all',
                onPress: allShownChosen ? clearShown : () => void selectAll(),
                busy: gathering,
              }
            : undefined
        }
      />

      {sections.length > 0 ? (
        // The same chips as the album's own page.
        <View className="border-b border-border/40">
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ paddingHorizontal: PAGE_MARGIN, paddingVertical: 10, gap: 8 }}
            accessibilityLabel="Album sections"
          >
            {tabs.map((t) => (
              <FilterChip key={t.id} label={t.name} on={section === t.id} onPress={() => setSection(t.id)} />
            ))}
          </ScrollView>
        </View>
      ) : null}

      <View className="flex-1">{grid}</View>

      <FormFooter
        label={sender.isPending ? 'Sending…' : n === 0 ? 'Send' : `Send ${words}`}
        onPress={send}
        disabled={n === 0}
        busy={sender.isPending}
        notice={
          <Text className="text-foreground text-body font-semibold text-center" accessibilityLiveRegion="polite">
            {n > 0 ? `${n} chosen` : 'Nothing chosen yet'}
          </Text>
        }
        note={`${audience ? `${audience} gets` : 'Everyone here gets'} a link to just these. Nothing is copied, so your storage doesn't change.`}
      />
    </View>
  );
}

/** One photo, film or recording in the grid; its number once chosen, in the order chosen. */
function PickTile({
  file,
  index,
  size,
  position,
  onPress,
}: {
  file: StoredFile;
  index: number;
  size: number;
  /** Where it is in the choice, or undefined when not chosen. */
  position: number | undefined;
  onPress: (file: StoredFile) => void;
}) {
  const kind = kindOf(file.contentType);
  const still = kind === 'video' ? file.posterUrl : kind === 'image' ? (file.thumbnailUrl ?? file.blurDataUrl) : null;
  const chosen = position !== undefined;
  const what = kind === 'image' ? 'Photo' : kind === 'video' ? 'Film' : kind === 'audio' ? 'Recording' : 'File';

  return (
    <Pressable
      onPress={() => onPress(file)}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: chosen }}
      accessibilityLabel={`${what} ${index + 1}${chosen ? `, chosen, number ${position + 1}` : ''}`}
      className="bg-muted overflow-hidden items-center justify-center active:opacity-60"
      style={{ width: size, height: size }}
    >
      {still ? (
        <RemoteImage
          source={{ uri: still }}
          placeholder={file.blurDataUrl ? { uri: file.blurDataUrl } : undefined}
          placeholderContentFit="cover"
          style={{ width: '100%', height: '100%' }}
          contentFit="cover"
          transition={120}
          recyclingKey={file.key}
        />
      ) : kind === 'audio' ? (
        <MusicIcon size={24} className="text-muted-foreground" />
      ) : (
        <ImagesIcon size={24} className="text-muted-foreground" />
      )}
      {kind === 'video' ? (
        <View
          className="absolute bottom-1.5 left-1.5 w-6 h-6 rounded-full bg-scrim/70 items-center justify-center"
        >
          <PlayIcon size={11} className="text-white" fill="white" />
        </View>
      ) : null}
      <View
        className={`absolute top-1.5 right-1.5 w-[26px] h-[26px] rounded-full items-center justify-center border-2 border-white ${
          chosen ? 'bg-action' : 'bg-scrim/10'
        }`}
      >
        {chosen ? (
          <Text className="text-action-foreground text-meta font-bold" maxFontSizeMultiplier={1.3}>
            {position + 1}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}
