import { Pressable, ScrollView, Text, View } from 'react-native';
import { router } from 'expo-router';
import { MessageCircleIcon, PlusIcon, XIcon } from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { IconButton } from '@/components/Button';
import { firstNameOf } from '@/components/chat/chat-words';
import { PersonFace } from '@/components/PersonFace';
import { PresenceDot } from '@/components/Presence';
import { Skeleton } from '@/components/Skeleton';
import { useFriendPresence, useOpenDirectChat } from '@/src/hooks';
import type { FeedCircle } from '@/src/api';
import { PAGE_MARGIN } from '@/src/lib/layout';
import { usePresence } from '@/src/lib/presence-store';
import { toastError } from '@/src/lib/toast';
import { useMe } from './parts';

cssInterop(PlusIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });

const ITEM = 'w-[74px] items-center gap-[5px] active:opacity-60';
/** A face with its ring, and the picture inside it. */
const RING = 66;
const INSIDE = 55;
/** A name has 4 more on each side than its ring, and it is the ring that sits on the margin. */
const EDGE = PAGE_MARGIN - 4;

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
      contentContainerStyle={{ paddingHorizontal: EDGE, paddingTop: 5, paddingBottom: 12, gap: 7 }}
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
        <Text className="text-secondary-foreground text-meta">Post</Text>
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
            chosen ? 'border-foreground' : fresh ? 'border-primary' : 'border-border/40'
          }`}
          style={{ width: RING, height: RING }}
        >
          <PersonFace name={circle.displayName} url={circle.avatarUrl} size={INSIDE} />
        </View>
        <PresenceDot userId={circle.id} size={16} />
      </View>
      <Text
        numberOfLines={1}
        className={`max-w-full text-meta ${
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
      className="h-[106px] flex-row pt-[5px] overflow-hidden"
      style={{ paddingHorizontal: EDGE, gap: 7 }}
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
  const openDirect = useOpenDirectChat();

  const message = () => {
    if (openDirect.isPending) return;
    openDirect.mutate(circle.id, {
      onSuccess: ({ id }) => router.push(`/chat/${id}`),
      onError: (err) => toastError('Couldn’t open the chat', err, message),
    });
  };

  return (
    <View className="min-h-16 mb-2 pl-5 pr-2 py-2 bg-card flex-row items-center">
      <Pressable
        onPress={circle.handle ? () => router.push(`/u/${circle.handle}`) : undefined}
        disabled={!circle.handle}
        accessibilityRole="button"
        accessibilityHint={circle.handle ? 'Opens their profile' : undefined}
        className="flex-1 min-w-0 min-h-11 flex-row items-center gap-3 active:opacity-60"
      >
        <PersonFace name={circle.displayName} url={circle.avatarUrl} size={40} />
        <View className="flex-1 min-w-0">
          <Text className="text-foreground text-body font-semibold" numberOfLines={1}>
            {newCount > 0 ? `New from ${circle.displayName}` : circle.displayName}
          </Text>
          <Text className="text-muted-foreground text-meta" numberOfLines={1}>
            {newCount > 0
              ? `${newCount} ${newCount === 1 ? 'post' : 'posts'} you have not seen`
              : `Everything ${firstNameOf(circle.displayName)} has posted`}
          </Text>
        </View>
      </Pressable>
      <IconButton
        icon={MessageCircleIcon}
        label={`Message ${circle.displayName}`}
        busy={openDirect.isPending}
        onPress={message}
      />
      <IconButton icon={XIcon} label="Back to the whole feed" onPress={onClose} />
    </View>
  );
}
