import { Pressable, Text, View, useWindowDimensions } from 'react-native';
import { router } from 'expo-router';
import { ImageIcon, LockIcon, MusicIcon, VideoIcon } from 'lucide-react-native';
// expo-image rather than RN Image: it decodes AVIF (and HEIC) on OS
// versions where the RN one silently renders nothing.
import { RemoteImage } from '@/components/RemoteImage';
import { type Album, type AlbumStatus } from '@/src/api';
import { useTheme } from '@/src/hooks';
import { agoLabel } from '@/src/lib/dates';
import { INK_ROOM } from '@/src/lib/ink-room';
import { albumContents, plural } from '@/src/lib/workspaces';
import { PALETTES } from '@/theme';
import { sizeText } from '@/src/lib/size-text';

/** The same words and colours the album screen uses, so a status reads the same everywhere. */
const STATUS: Record<AlbumStatus, { label: string; text: string }> = {
  draft: { label: 'Draft', text: 'text-muted-foreground' },
  review: { label: 'In review', text: 'text-warning' },
  delivered: { label: 'Delivered', text: 'text-success' },
};

/** `meta`'s line height: the one line the size and the age have. */
const LINE = 18;

/**
 * One album in a grid, two across: its cover, its name, and what is in it.
 *
 * The albums list and a workspace drew the same albums two ways, in cards here
 * and as bare pictures there. By itself it shows the status and the counts by
 * kind; a place that has its own thing to say about an album, such as who it
 * is shared with, gives it as `note`: then it is how many files, and that.
 */
export function AlbumCard({
  album,
  note,
  locked,
  width,
}: {
  album: Album;
  /** The last line, in place of the status, the counts by kind and the age. */
  note?: string;
  /** Nobody else can see it: a lock on the cover. */
  locked?: boolean;
  /** For a grid that works out its own columns. Without it the card shares its row. */
  width?: number;
}) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const { fontScale } = useWindowDimensions();
  const status = STATUS[album.status] ?? STATUS.draft;
  // Older APIs send only the total; show it as photographs, which is what it
  // said before counts by kind existed.
  const counts = album.counts ?? { image: album.item_count, video: 0, audio: 0 };
  const kinds = [
    { n: counts.image, Icon: ImageIcon, one: 'photo' },
    { n: counts.video, Icon: VideoIcon, one: 'film' },
    { n: counts.audio, Icon: MusicIcon, one: 'recording' },
  ].filter((kind) => kind.n > 0);
  // The storage it takes; absent from an API older than it.
  const size = album.size_bytes ? sizeText(album.size_bytes) : null;

  const said =
    note !== undefined
      ? [album.name, albumContents(album), note]
      : [album.name, status.label, kinds.map((kind) => plural(kind.n, kind.one)).join(', ') || 'empty', size];

  return (
    <Pressable
      onPress={() => router.push(`/albums/${album.id}`)}
      accessibilityRole="button"
      accessibilityLabel={said.filter(Boolean).join(', ')}
      className={`rounded-[20px] border border-border/40 bg-card overflow-hidden active:opacity-60 ${width ? '' : 'flex-1'}`}
      style={width ? { width } : undefined}
    >
      <View style={{ width: '100%', aspectRatio: 4 / 3 }} className="bg-muted">
        {album.cover_url ? (
          <RemoteImage source={{ uri: album.cover_url }} style={{ width: '100%', height: '100%' }} contentFit="cover" transition={150} />
        ) : (
          <View className="flex-1 items-center justify-center">
            <ImageIcon size={20} color={palette.mutedForeground} />
          </View>
        )}
        {note === undefined ? (
          <View className="absolute left-2 top-2 rounded-full px-2 py-0.5 bg-card/90">
            <Text className={`text-eyebrow font-bold ${status.text}`}>
              {status.label}
              {INK_ROOM}
            </Text>
          </View>
        ) : null}
        {locked ? (
          <View className="absolute right-2 top-2 w-6 h-6 rounded-full bg-scrim/60 items-center justify-center">
            <LockIcon size={12} color={palette.actionForeground} />
          </View>
        ) : null}
      </View>
      <View className="p-4 gap-1">
        <Text className="text-foreground text-body font-semibold" numberOfLines={1}>
          {album.name}
        </Text>
        {note !== undefined ? (
          <>
            <Text className="text-muted-foreground text-meta" numberOfLines={1}>
              {albumContents(album)}
            </Text>
            <Text className="text-muted-foreground text-meta" numberOfLines={1}>
              {note}
            </Text>
          </>
        ) : (
          <>
            {kinds.length > 0 ? (
              <View className="flex-row flex-wrap items-center gap-x-2.5">
                {kinds.map(({ n, Icon, one }) => (
                  <View key={one} className="flex-row items-center gap-1">
                    <Icon size={11} color={palette.mutedForeground} />
                    <Text className="text-muted-foreground text-meta">{n.toLocaleString()}</Text>
                  </View>
                ))}
              </View>
            ) : null}
            {/* One line high, whatever fits on it. An age with no room beside
                the size drops to a second line, which is not shown: better
                gone than cut short, or on a line of its own. */}
            <View className="flex-row flex-wrap overflow-hidden" style={{ height: LINE * fontScale, columnGap: 8, rowGap: LINE }}>
              {size || kinds.length === 0 ? (
                <Text className="text-muted-foreground text-meta">{size ?? 'Empty'}</Text>
              ) : null}
              <Text className="text-muted-foreground text-meta ml-auto" numberOfLines={1}>
                {agoLabel(album.updated_at)}
              </Text>
            </View>
          </>
        )}
      </View>
    </Pressable>
  );
}
