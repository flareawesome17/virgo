import type { ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { router } from 'expo-router';
import { CheckIcon, ImageIcon, MapPinIcon, UsersIcon } from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { firstNameOf } from '@/components/chat/chat-words';
import { EmptyState } from '@/components/EmptyState';
import { FEED_KINDS, type FeedCircle } from '@/src/api';
import type { ShownFeed } from './FeedFilters';

for (const Icon of [CheckIcon, ImageIcon, MapPinIcon, UsersIcon]) {
  cssInterop(Icon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
}

/** One connection's posts, in place of the feed. */
export interface ChosenPerson {
  circle: FeedCircle;
  /** Only what is newer than this; all of their work without it. */
  since?: string;
}

const post = () => router.push('/showcase/new');

/** Nothing to read, said for what was asked for, with the way out of it. */
export function NothingHere({
  person,
  shown,
  near,
  onEverything,
}: {
  person: ChosenPerson | null;
  shown: ShownFeed;
  /** Where near is measured from; null when nothing places you anywhere. */
  near: { place: string | null } | null | undefined;
  onEverything: () => void;
}) {
  const everything = { label: "Show everyone's work", onPress: onEverything };
  const kind = FEED_KINDS.find((k) => k.value === shown.kind)?.label.toLowerCase();

  if (person) {
    return (
      <EmptyState
        icon={ImageIcon}
        title={`Nothing here from ${firstNameOf(person.circle.displayName)}`}
        body="What they posted may have been taken down since."
        action={everything}
      />
    );
  }
  if (shown.scope === 'near' && near === null) {
    return (
      <EmptyState
        icon={MapPinIcon}
        title="Where are you?"
        body="Add your town to see work by people around you. Only the town is ever shown."
        action={{ label: 'Add your town', onPress: () => router.push('/discover/nearby') }}
      />
    );
  }
  if (shown.scope === 'connections') {
    return (
      <EmptyState
        icon={UsersIcon}
        title={kind ? `No ${kind} from your connections yet` : 'Nothing from your connections yet'}
        body="Work by people you are connected with shows here as they post it."
        action={{ label: 'Find people', onPress: () => router.push('/connect?view=people') }}
        secondary={everything}
      />
    );
  }
  if (shown.scope === 'near') {
    const where = near?.place ? `near ${near.place}` : 'near you';
    return (
      <EmptyState
        icon={MapPinIcon}
        title={kind ? `No ${kind} ${where} yet` : `Nothing ${where} yet`}
        body="Nobody around there has posted any. Yours could be the first."
        action={{ label: 'Post your work', onPress: post }}
        secondary={everything}
      />
    );
  }
  if (kind) {
    return (
      <EmptyState
        icon={ImageIcon}
        title={`No ${kind} yet`}
        body="Choose the kind of work when you post, and it shows here."
        action={{ label: 'Post your work', onPress: post }}
        secondary={everything}
      />
    );
  }
  return (
    <EmptyState
      icon={ImageIcon}
      title="Nothing here yet"
      body="A piece of work, and a note on how you made it. Yours could be the first."
      action={{ label: 'Post your work', onPress: post }}
    />
  );
}

/** The end of what was asked for: said plainly, with what is left to do. */
export function FeedEnd({
  person,
  narrowed,
  onAllOfTheirs,
  onEverything,
  onTop,
}: {
  person: ChosenPerson | null;
  narrowed: boolean;
  onAllOfTheirs: () => void;
  onEverything: () => void;
  onTop: () => void;
}) {
  const said = person?.since
    ? `That is everything new from ${person.circle.displayName}.`
    : person
      ? `That is everything ${person.circle.displayName} has posted.`
      : narrowed
        ? 'That is every post that fits what you chose.'
        : 'That is every piece of work on the feed. Add yours, and say how you made it.';

  return (
    <View className="bg-card px-5 py-6 items-center">
      <View className="w-12 h-12 rounded-full bg-muted items-center justify-center mb-3">
        <CheckIcon size={22} className="text-secondary-foreground" strokeWidth={2.4} />
      </View>
      <Text className="text-foreground text-heading font-bold text-center" accessibilityRole="header">
        You have seen it all
      </Text>
      <Text className="text-muted-foreground text-body text-center mt-1.5">{said}</Text>
      <View className="flex-row gap-2 self-stretch mt-4">
        {person?.since ? (
          <EndButton filled onPress={onAllOfTheirs}>
            See all their posts
          </EndButton>
        ) : person || narrowed ? (
          <EndButton filled onPress={onEverything}>
            {person ? 'Back to the feed' : "Everyone's work"}
          </EndButton>
        ) : (
          <EndButton filled onPress={post}>
            Post your work
          </EndButton>
        )}
        {person?.since ? (
          <EndButton onPress={onEverything}>Back to the feed</EndButton>
        ) : (
          <EndButton onPress={onTop}>Back to the top</EndButton>
        )}
      </View>
    </View>
  );
}

function EndButton({
  filled = false,
  onPress,
  children,
}: {
  filled?: boolean;
  onPress: () => void;
  children: ReactNode;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      className={`flex-1 h-11 px-2 rounded-full items-center justify-center active:opacity-60 ${filled ? 'bg-action' : 'bg-muted'}`}
    >
      <Text
        numberOfLines={1}
        className={`text-body leading-5 font-semibold ${filled ? 'text-action-foreground' : 'text-foreground'}`}
      >
        {children}
      </Text>
    </Pressable>
  );
}
