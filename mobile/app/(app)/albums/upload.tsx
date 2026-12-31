import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { ChevronRightIcon, FolderIcon, ImageIcon, MusicIcon, type LucideIcon } from 'lucide-react-native';
import { useAlbum, useAlbums, useAuth, useTheme, useUsage } from '@/src/hooks';
import { FormCard, FormHint, FormNotice, FormRow, FormSection } from '@/components/Form';
import { FormHeader } from '@/components/FormHeader';
import { InsetFrame } from '@/components/InsetFrame';
import { ListRow } from '@/components/ListRow';
import { LoadFailed } from '@/components/LoadFailed';
import { AlbumUploadToSheet } from '@/components/AlbumUploadToSheet';
import { RowsSkeleton } from '@/components/Skeleton';
import { useUploadPicker, type UploadSource } from '@/components/upload/useUploadPicker';
import { PAGE_MARGIN, SECTION_GAP, usePageBottom } from '@/src/lib/layout';
import { PALETTES } from '@/theme';
import { sizeText } from '@/src/lib/size-text';

/** What the API lets add files: the owner, and upload or manage access. */
function canUploadTo(access: string | null | undefined): boolean {
  return access === undefined || access === 'owner' || access === 'upload' || access === 'manage';
}

/**
 * Adding files from somewhere that is not an album: the album first, then
 * what to add.
 *
 * Inside an album there is no screen for this at all: Upload opens a short
 * sheet and the phone's picker, and the files start (UploadSourceSheet). This
 * page is for the places that have no album yet to add to, such as a showcase
 * post, where the album has to be said before anything else can be. (A
 * workspace's Upload asks among its own albums, without this page.) Once the
 * files are handed over it goes to that album, which is where their progress
 * is shown.
 *
 * It was the whole of uploading: a list of the chosen files by name, a button
 * to start them, and the running queue underneath. The queue is a sheet over
 * every screen now (UploadsSheet), and the list was the phone's picker shown
 * a second time, worse.
 */
export default function UploadScreen() {
  const pageBottom = usePageBottom();
  // `kind` carries the intent of whatever opened this screen. Tapping "Upload
  // audio" inside an album's Audio list used to land here with "Photos &
  // videos" as the primary button, which opens the gallery — and the gallery
  // holds no audio.
  const { albumId: routeAlbumId, kind } = useLocalSearchParams<{ albumId?: string; kind?: UploadSource }>();
  const { user } = useAuth();
  const { storageLimitBytes, storageUsedBytes } = useUsage();

  // Chosen here when we did not arrive from inside an album. Uploading
  // without one is what produced files that used quota and showed in no album.
  const [pickedAlbumId, setPickedAlbumId] = useState<string | null>(null);
  const [choosingAlbum, setChoosingAlbum] = useState(false);
  // The album tapped in the sheet, held until the sheet has gone: iOS will
  // not present the photo picker over a sheet that is still leaving.
  const chosenInSheet = useRef<string | null>(null);
  // Bumped to open the picker once the chosen album has reached the picker.
  const [pickAsked, setPickAsked] = useState(0);
  const albumId = routeAlbumId ?? pickedAlbumId ?? undefined;

  const { data: album } = useAlbum(albumId);
  // Only needed for the picker, so it is not fetched when an album is already
  // fixed by the route.
  const { albums: listed, loadFailed: albumsFailed, isLoading: albumsLoading, refetch: refetchAlbums } = useAlbums(
    { orderBy: 'created_at', direction: 'desc', limit: 100 },
    { enabled: !routeAlbumId },
  );
  // Only the ones you can add to. It listed every album you could see, so a
  // view-only one could be picked and every file failed after you had left.
  const albums = listed.filter((a) => canUploadTo(a.my_access));
  const refused = !!album && !canUploadTo(album.my_access);

  // Only against your own storage when the album is yours: see useUploadPicker.
  const billedToMe = !album || (album.my_access ? album.my_access === 'owner' : album.user_id === user?.id);
  const picker = useUploadPicker({ albumId, albumName: album?.name, billedToMe });

  const add = async (source: UploadSource) => {
    if (!albumId) {
      setChoosingAlbum(true);
      return;
    }
    const sent = await picker.pick(source);
    // To the album, where the files now show as they go up. Replaced, not
    // pushed: Back from the album should not come here again.
    if (sent > 0) router.replace(`/albums/${albumId}`);
  };

  /**
   * Opens the right chooser straight away when the caller said what it wanted
   * and where. Guarded by a ref: once per mount, never again on a re-render.
   */
  const autoOpened = useRef(false);
  useEffect(() => {
    if (!kind || !routeAlbumId || autoOpened.current) return;
    autoOpened.current = true;
    void add(kind);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, routeAlbumId]);

  /*
   * Choosing the album opens the phone's picker straight away (Round 5,
   * board 295). It went back to this page, where "Photos and videos" had to
   * be tapped a second time for what had plainly been asked already. A
   * render after the choice, so the picker is the chosen album's.
   */
  useEffect(() => {
    if (!pickAsked || !albumId) return;
    void add(kind === 'audio' ? 'audio' : 'media');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickAsked]);

  const free = storageLimitBytes != null ? Math.max(storageLimitBytes - storageUsedBytes, 0) : null;

  return (
    <InsetFrame edges={['top']}>
      <FormHeader title="Upload" subtitle={album ? `To ${album.name}` : undefined} />
      <ScrollView contentContainerStyle={{ padding: PAGE_MARGIN, paddingBottom: pageBottom, gap: SECTION_GAP }}>
        {refused && (
          <FormNotice
            title={`You can’t add to ${album?.name ?? 'this album'}.`}
            body="It is shared with you to look at. Ask whoever owns it for upload access, or choose another album."
          />
        )}

        {!routeAlbumId && (
          <FormSection title="Where it goes">
            {albumsFailed && albums.length === 0 ? (
              // Offering "Create your first album" to someone who has ten of
              // them, because the list failed, is how duplicates happen.
              <LoadFailed what="your albums" onRetry={() => void refetchAlbums()} compact />
            ) : albumsLoading && albums.length === 0 ? (
              <FormCard>
                <RowsSkeleton count={2} label="Loading your albums" className="px-4" />
              </FormCard>
            ) : albums.length === 0 ? (
              <FormCard>
                <FormRow
                  first
                  icon={FolderIcon}
                  label="Create your first album"
                  onPress={() => router.push('/albums/create')}
                />
              </FormCard>
            ) : (
              <FormCard>
                <FormRow
                  first
                  icon={FolderIcon}
                  label="Album"
                  value={album?.name ?? 'Choose one'}
                  empty={!album}
                  onPress={() => setChoosingAlbum(true)}
                  accessibilityHint="Choose which album the files go into"
                />
              </FormCard>
            )}
          </FormSection>
        )}

        <FormSection title="What to add">
          {kind !== 'audio' && (
            <MainSource
              icon={ImageIcon}
              name="Photos and videos"
              detail="From this phone’s library"
              disabled={refused || picker.busy}
              onPress={() => void add('media')}
            />
          )}
          {kind === 'audio' ? (
            <MainSource
              icon={MusicIcon}
              name="Audio files"
              detail="Vows, speeches, a finished track"
              disabled={refused || picker.busy}
              onPress={() => void add('audio')}
            />
          ) : kind !== 'media' ? (
            <FormCard>
              <ListRow
                first
                icon={MusicIcon}
                title="Audio files"
                note="Vows, speeches, a finished track"
                disabled={refused || picker.busy}
                onPress={() => void add('audio')}
              />
            </FormCard>
          ) : null}
          {picker.busy ? <FormHint>Checking what the album already has…</FormHint> : null}
        </FormSection>

        {free !== null && storageLimitBytes ? (
          <View className="gap-2">
            <View className="h-1.5 rounded-full bg-muted overflow-hidden">
              <View
                className="h-full rounded-full bg-secondary-foreground"
                style={{ width: `${Math.round(Math.min(storageUsedBytes / storageLimitBytes, 1) * 100)}%` }}
              />
            </View>
            <Text className="text-muted-foreground text-meta">
              <Text className="text-foreground font-semibold">{sizeText(free)} free</Text> of{' '}
              {sizeText(storageLimitBytes)}
            </Text>
          </View>
        ) : null}
      </ScrollView>

      <AlbumUploadToSheet
        visible={choosingAlbum}
        albums={albums}
        loading={albumsLoading}
        failed={albumsFailed}
        onRetry={() => void refetchAlbums()}
        onChoose={(chosen) => {
          chosenInSheet.current = chosen.id;
          setPickedAlbumId(chosen.id);
          setChoosingAlbum(false);
        }}
        onNewAlbum={() => {
          setChoosingAlbum(false);
          router.push('/albums/create');
        }}
        onClose={() => setChoosingAlbum(false)}
        onClosed={() => {
          if (!chosenInSheet.current) return;
          chosenInSheet.current = null;
          setPickAsked((n) => n + 1);
        }}
      />
    </InsetFrame>
  );
}

/**
 * What this screen is for: its main button, with a line under its name saying
 * where the files come from, which a Button has no room for.
 */
function MainSource({
  icon: Icon,
  name,
  detail,
  disabled,
  onPress,
}: {
  icon: LucideIcon;
  name: string;
  detail: string;
  disabled: boolean;
  onPress: () => void;
}) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const ink = disabled ? palette.mutedForeground : palette.actionForeground;
  const words = disabled ? 'text-muted-foreground' : 'text-action-foreground';
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      accessibilityLabel={`${name}. ${detail}`}
      className={`min-h-[64px] rounded-[20px] flex-row items-center gap-3 px-4 py-2.5 active:opacity-60 ${
        disabled ? 'bg-muted' : 'bg-action'
      }`}
    >
      <Icon size={20} color={ink} />
      <View className="flex-1 min-w-0">
        <Text className={`text-control font-semibold ${words}`}>{name}</Text>
        <Text className={`text-meta ${words}`}>{detail}</Text>
      </View>
      <ChevronRightIcon size={16} color={ink} />
    </Pressable>
  );
}
