import { ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { router } from 'expo-router';
import { FolderIcon, FolderPlusIcon } from 'lucide-react-native';
import { EmptyState } from '@/components/EmptyState';
import { Panel, PanelFailed } from '@/components/home/HomePanel';
import { useRecentWork } from '@/components/home/useHomeDay';
import { PressableFade } from '@/components/PressableFade';
import { RemoteImage } from '@/components/RemoteImage';
import { SectionHeading } from '@/components/SectionHeading';
import { Skeleton } from '@/components/Skeleton';
import { useWorkspaceCoverAlbum } from '@/components/WorkspaceCover';
import { useAlbumCover, usePlanLimits, useTheme } from '@/src/hooks';
import { displaySourceAtLeast, longEdgeToCover, type Workspace } from '@/src/api';
import { CARD_GAP, PAGE_MARGIN } from '@/src/lib/layout';
import { goToTab } from '@/src/lib/navigation';
import { plural } from '@/src/lib/workspaces';
import { PALETTES, softFill } from '@/theme';

const CARD = { width: 262, height: 186 };

/** The jobs you touched last, large enough to know each by its picture. */
export function PickUp() {
  const { workspaces, isLoading, loadFailed, refetch } = useRecentWork();
  const { guardWorkspaceCreate } = usePlanLimits();
  const none = workspaces.length === 0;

  return (
    <Panel className="pt-4 pb-4">
      <SectionHeading
        className="px-5"
        action={none ? undefined : { label: 'All work', onPress: () => goToTab('/(app)/(tabs)/workspaces') }}
      >
        Pick up where you left off
      </SectionHeading>
      {isLoading && none ? (
        <View className="flex-row gap-4 px-5 pt-3 overflow-hidden" accessible accessibilityLabel="Loading your work">
          {[0, 1].map((i) => (
            <Skeleton key={i} className="rounded-[20px]" style={CARD} />
          ))}
        </View>
      ) : loadFailed && none ? (
        <PanelFailed what="your work" onRetry={() => refetch()} />
      ) : none ? (
        <EmptyState
          compact
          icon={FolderPlusIcon}
          title="No workspaces yet"
          action={{
            label: 'Create your first workspace',
            onPress: guardWorkspaceCreate(() => router.push('/workspaces/create')),
          }}
        />
      ) : (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: PAGE_MARGIN, paddingTop: 12, gap: CARD_GAP }}
        >
          {workspaces.map((workspace) => (
            <WorkCard key={workspace.id} workspace={workspace} />
          ))}
        </ScrollView>
      )}
    </Panel>
  );
}

function WorkCard({ workspace }: { workspace: Workspace }) {
  const { scale } = useWindowDimensions();
  const album = useWorkspaceCoverAlbum(workspace);
  const cover = useAlbumCover(album?.id);
  const large =
    cover &&
    displaySourceAtLeast(cover, longEdgeToCover(cover, CARD.width * scale, CARD.height * scale));
  const { isDark } = useTheme();
  const accent = workspace.accent_color || (isDark ? PALETTES.dark : PALETTES.light).primary;
  const line =
    workspace.files_this_week > 0
      ? `${plural(workspace.files_this_week, 'new file')} this week`
      : plural(workspace.album_count, 'album');

  return (
    <PressableFade
      onPress={() => router.push(`/workspaces/${workspace.id}`)}
      accessibilityRole="button"
      accessibilityLabel={`Open ${workspace.name}. ${line}`}
      style={{ width: CARD.width }}
    >
      <View
        className="rounded-[20px] overflow-hidden items-center justify-center"
        style={{ ...CARD, backgroundColor: softFill(accent) }}
      >
        {album?.cover_url ? (
          <RemoteImage
            source={{ uri: large ?? album.cover_url }}
            placeholder={large ? { uri: album.cover_url } : undefined}
            placeholderContentFit="cover"
            contentFit="cover"
            recyclingKey={album.id}
            style={CARD}
          />
        ) : (
          <FolderIcon size={56} color={accent} />
        )}
      </View>
      <Text numberOfLines={1} className="text-foreground text-body font-semibold mt-2">
        {workspace.name}
      </Text>
      <Text numberOfLines={1} className="text-muted-foreground text-meta">
        {line}
      </Text>
    </PressableFade>
  );
}
