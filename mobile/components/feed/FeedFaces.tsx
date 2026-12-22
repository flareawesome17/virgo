import { ActivityIndicator, Alert, Pressable, ScrollView, Text, View } from 'react-native';
import { router } from 'expo-router';
import { MessageCircleIcon, PlusIcon, XIcon } from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { firstNameOf } from '@/components/chat/chat-words';
import { PersonFace } from '@/components/PersonFace';
import { PresenceDot } from '@/components/Presence';
import { Skeleton } from '@/components/Skeleton';
import { useFriendPresence, useOpenDirectChat, useTheme } from '@/src/hooks';
import type { FeedCircle } from '@/src/api';
import { usePresence } from '@/src/lib/presence-store';
import { profileActionMessage } from '@/src/lib/profile-media';
import { PALETTES } from '@/theme';
import { useMe } from './parts';

for (const Icon of [MessageCircleIcon, PlusIcon, XIcon]) {
  cssInterop(Icon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
}

const ITEM = 'w-[74px] items-center gap-[5px] active:opacity-60';
/** A face with its ring, and the picture inside it. */
const RING = 66;
const INSIDE = 55;

/**
 * The faces over the feed: your connections who post, those with something
 * you have not seen first and in a ring, with a green dot on whoever is
 * around now. One tap shows only what is new from them.
 *
 * Only for somebody who has connections who post. A lone "Post" would say
 * less than the box that stands here without them (see FeedComposer).
 */
export function FeedFaces({
  circles,
  chosenId,
  onChoose,
}: {
  circles: FeedCircle[];
  chosenId: string | undefined;
  onChoose: (circle: FeedCircle) => void;
}) {
  const me = useMe();
  // Who is around: read once here, then kept up to date by the socket.
  useFriendPresence();

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      accessibilityLabel="Connections who post"
      contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 5, paddingBottom: 12, gap: 6 }}
    >
      <Pressable
        onPress={() => router.push('/showcase/new')}
        accessibilityRole="button"
        accessibilityLabel="Post your work"
        className={ITEM}
      >
        <View>
          <PersonFace name={me.name} url={me.avatarUrl} size={RING} />
          <View className="absolute -right-0.5 -bottom-0.5 w-6 h-6 rounded-full border-2 border-background bg-action items-center justify-center">
            <PlusIcon size={13} strokeWidth={3} className="text-action-foreground" />
          </View>
        </View>
        <Text className="text-secondary-foreground text-[12px] leading-4">Post</Text>
      </Pressable>
      {circles.map((circle) => (
        <Face
          key={circle.id}
          circle={circle}
          chosen={circle.id === chosenId}
          onPress={() => onChoose(circle)}
        />
      ))}
    </ScrollView>
  );
}

function Face({
  circle,
  chosen,
  onPress,
}: {
  circle: FeedCircle;
  chosen: boolean;
  onPress: () => void;
}) {
  const { online } = usePresence(circle.id);
  const fresh = circle.newCount > 0;
  const news = fresh
    ? `${circle.newCount} new ${circle.newCount === 1 ? 'post' : 'posts'}`
    : 'nothing new';
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: chosen }}
      accessibilityLabel={`${circle.displayName}, ${news}${online ? ', around now' : ''}`}
      className={ITEM}
    >
      <View>
        <View
          className={`rounded-full border-[2.5px] items-center justify-center ${
            chosen ? 'border-foreground' : fresh ? 'border-primary' : 'border-border'
          }`}
          style={{ width: RING, height: RING }}
        >
          <PersonFace name={circle.displayName} url={circle.avatarUrl} size={INSIDE} />
        </View>
        <PresenceDot userId={circle.id} size={16} />
      </View>
      <Text
        numberOfLines={1}
        className={`max-w-full px-0.5 text-[12px] leading-4 ${
          fresh || chosen ? 'text-foreground font-semibold' : 'text-secondary-foreground'
        }`}
      >
        {firstNameOf(circle.displayName)}
      </Text>
    </Pressable>
  );
}

/** The row's shape while it is on its way, so the feed under it does not jump. */
export function FacesLoading() {
  return (
    <View
      className="h-[104px] flex-row gap-1.5 px-4 pt-[5px] overflow-hidden"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {[0, 1, 2, 3, 4].map((i) => (
        <View key={i} className="w-[74px] items-center gap-2">
          <Skeleton className="rounded-full" style={{ width: RING, height: RING }} />
          <Skeleton style={{ width: 40, height: 10 }} />
        </View>
      ))}
    </View>
  );
}

/** Over the posts of the one person chosen: who it is, a message to them, and the way back. */
export function OnlyFrom({
  circle,
  newCount,
  onClose,
}: {
  circle: FeedCircle;
  /** How many were new when they were chosen; 0 when it is all their work. */
  newCount: number;
  onClose: () => void;
}) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const openDirect = useOpenDirectChat();

  const message = () => {
    if (openDirect.isPending) return;
    openDirect.mutate(circle.id, {
      onSuccess: ({ id }) => router.push(`/chat/${id}`),
      onError: (err) => Alert.alert("Couldn't open the chat", profileActionMessage(err, 'message')),
    });
  };

  return (
    <View className="min-h-16 mb-2 pl-4 pr-1.5 py-2 bg-card flex-row items-center">
      <Pressable
        onPress={circle.handle ? () => router.push(`/u/${circle.handle}`) : undefined}
        disabled={!circle.handle}
        accessibilityRole="button"
        accessibilityHint={circle.handle ? 'Opens their profile' : undefined}
        className="flex-1 min-w-0 min-h-11 flex-row items-center gap-[11px] active:opacity-60"
      >
        <PersonFace name={circle.displayName} url={circle.avatarUrl} size={40} />
        <View className="flex-1 min-w-0">
          <Text className="text-foreground text-body leading-5 font-semibold" numberOfLines={1}>
            {newCount > 0 ? `New from ${circle.displayName}` : circle.displayName}
          </Text>
          <Text className="text-muted-foreground text-meta" numberOfLines={1}>
            {newCount > 0
              ? `${newCount} ${newCount === 1 ? 'post' : 'posts'} you have not seen`
              : `Everything ${firstNameOf(circle.displayName)} has posted`}
          </Text>
        </View>
      </Pressable>
      <Pressable
        onPress={message}
        accessibilityRole="button"
        accessibilityLabel={`Message ${circle.displayName}`}
        accessibilityState={{ busy: openDirect.isPending }}
        className="w-11 h-11 items-center justify-center active:opacity-60"
      >
        <View className="w-[38px] h-[38px] rounded-full bg-muted items-center justify-center">
          {openDirect.isPending ? (
            <ActivityIndicator size="small" color={palette.primary} />
          ) : (
            <MessageCircleIcon size={18} className="text-foreground" />
          )}
        </View>
      </Pressable>
      <Pressable
        onPress={onClose}
        accessibilityRole="button"
        accessibilityLabel="Back to the whole feed"
        className="w-11 h-11 items-center justify-center active:opacity-60"
      >
        <XIcon size={20} className="text-secondary-foreground" />
      </Pressable>
    </View>
  );
}
