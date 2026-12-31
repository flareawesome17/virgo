import { Pressable, ScrollView, useWindowDimensions, View } from 'react-native';
import { router } from 'expo-router';
import { Panel } from '@/components/home/HomePanel';
import { PersonFace } from '@/components/PersonFace';
import { RemoteImage } from '@/components/RemoteImage';
import { SectionHeading } from '@/components/SectionHeading';
import { useAuth, useFeed } from '@/src/hooks';
import { longEdgeToCover, pieceSource, type FeedItem } from '@/src/api';
import { PAGE_MARGIN } from '@/src/lib/layout';
import { goToTab } from '@/src/lib/navigation';

const TILE = { width: 116, height: 150 };
const SHOWN = 8;

/** The newest post from each of your connections. */
export function NewFromPeople() {
  const { user } = useAuth();
  const { items } = useFeed({ scope: 'connections' });
  const makers = new Set<string>();
  const newest = items
    .filter((item) => {
      if (!item.maker?.id || item.maker.id === user?.id || !item.pieces?.length || makers.has(item.maker.id)) return false;
      makers.add(item.maker.id);
      return true;
    })
    .slice(0, SHOWN);
  if (newest.length === 0) return null;

  return (
    <Panel className="pt-4 pb-4">
      <SectionHeading
        className="px-5"
        action={{ label: 'Feed', onPress: () => goToTab('/(app)/(tabs)/feed') }}
      >
        New from your connections
      </SectionHeading>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: PAGE_MARGIN, paddingTop: 12, gap: 10.5 }}
      >
        {newest.map((item) => (
          <PostTile key={item.id} item={item} />
        ))}
      </ScrollView>
    </Panel>
  );
}

function PostTile({ item }: { item: FeedItem }) {
  const { scale } = useWindowDimensions();
  const piece = item.pieces[0];
  const name = item.maker.displayName;
  return (
    <Pressable
      onPress={() => router.push(`/showcase/${item.id}`)}
      accessibilityRole="button"
      accessibilityLabel={`${name}${item.title ? `, ${item.title}` : ', new post'}`}
      className="rounded-2xl overflow-hidden bg-muted active:opacity-60"
      style={TILE}
    >
      <RemoteImage
        source={{ uri: pieceSource(piece, longEdgeToCover(piece, TILE.width * scale, TILE.height * scale)) }}
        contentFit="cover"
        style={TILE}
      />
      <View className="absolute left-2 top-2 rounded-full bg-card border-2 border-white">
        <PersonFace name={name} url={item.maker.avatarUrl} size={30} />
      </View>
    </Pressable>
  );
}
