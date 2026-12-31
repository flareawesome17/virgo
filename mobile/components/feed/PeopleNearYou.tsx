import { useCallback, useMemo, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { router } from 'expo-router';
import { Button } from '@/components/Button';
import { PersonFace } from '@/components/PersonFace';
import { SectionHeading } from '@/components/SectionHeading';
import { Skeleton } from '@/components/Skeleton';
import { useNearbyPeople, useSendFriendRequest } from '@/src/hooks';
import type { NearbyPerson } from '@/src/api';
import { PAGE_MARGIN } from '@/src/lib/layout';
import { toastError } from '@/src/lib/toast';
import { townOf } from './parts';

/** A handful to meet, not the whole list: "See more" is the whole list. */
const SHOWN = 10;
const CARD = 'w-[136px] rounded-[20px] border border-border/40 px-2.5 pt-3.5 pb-2.5 items-center';

/**
 * How far, said as honestly as the server knows it, as Nearby says it: a
 * town's centre is the same point for everybody in it, so those are roughly
 * that ("~4 km", which is all a card has room for), and somebody in your own
 * town is only that.
 */
function howFar(person: NearbyPerson): string {
  if (person.approximate && person.place) {
    return person.distanceKm >= 1 ? `~${person.distanceKm} km` : (townOf(person.place) ?? '');
  }
  return person.distanceKm < 1 ? 'under 1 km' : `${person.distanceKm} km`;
}

/** Who has been asked to connect from the feed, and the asking. */
export interface Asking {
  asked: ReadonlySet<string>;
  connect: (person: NearbyPerson) => void;
}

/**
 * Held by the screen rather than the row, which is taken down once it is a few
 * posts away: somebody asked stays in it, saying so, rather than vanish.
 */
export function useAsking(): Asking {
  const { mutateAsync } = useSendFriendRequest();
  const [asked, setAsked] = useState<ReadonlySet<string>>(new Set());

  const connect = useCallback(
    (person: NearbyPerson) => {
      setAsked((now) => new Set(now).add(person.id));
      // Each one's own answer: a second tap on somebody else must not lose the
      // first one's failure.
      mutateAsync({ userId: person.id }).catch((err: unknown) => {
        setAsked((now) => {
          const next = new Set(now);
          next.delete(person.id);
          return next;
        });
        toastError(`Couldn’t ask ${person.name}`, err);
      });
    },
    [mutateAsync],
  );

  return useMemo(() => ({ asked, connect }), [asked, connect]);
}

/**
 * People near you that you are not connected with, to one side of the other.
 * Nothing at all when there is nobody, or nowhere to measure from.
 */
export function PeopleNearYou({ asking }: { asking: Asking }) {
  const { people, isLoading } = useNearbyPeople();
  const { asked, connect } = asking;

  const strangers = people
    .filter((person) => person.relationship === 'none' || asked.has(person.id))
    .slice(0, SHOWN);

  if (!isLoading && strangers.length === 0) return null;

  return (
    <View className="mb-2 pt-3.5 pb-4 bg-card">
      <SectionHeading
        className="px-5"
        action={{
          label: 'See more',
          accessibilityLabel: 'See more people near you',
          onPress: () => router.push('/discover/nearby'),
        }}
      >
        People near you
      </SectionHeading>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: PAGE_MARGIN, paddingTop: 12, gap: 10 }}
      >
        {isLoading
          ? [0, 1, 2].map((i) => <CardLoading key={i} />)
          : strangers.map((person) => (
              <PersonCard
                key={person.id}
                person={person}
                asked={asked.has(person.id)}
                onConnect={() => connect(person)}
              />
            ))}
      </ScrollView>
    </View>
  );
}

function PersonCard({
  person,
  asked,
  onConnect,
}: {
  person: NearbyPerson;
  asked: boolean;
  onConnect: () => void;
}) {
  // On a line each: side by side, a long role left no room to say how far.
  const lines = [person.roles?.[0], howFar(person)].filter((line): line is string => Boolean(line));
  return (
    <View className={CARD}>
      <Pressable
        onPress={person.handle ? () => router.push(`/u/${person.handle}`) : undefined}
        disabled={!person.handle}
        accessibilityRole={person.handle ? 'button' : undefined}
        accessibilityLabel={[person.name, ...lines].join('. ')}
        accessibilityHint={person.handle ? 'Opens their profile' : undefined}
        className="self-stretch mb-[11px] items-center active:opacity-60"
      >
        <PersonFace name={person.name} url={person.avatarUrl} size={60} />
        <Text className="mt-[9px] text-foreground text-body font-semibold" numberOfLines={1}>
          {person.name}
        </Text>
        {lines.map((line) => (
          <Text key={line} className="text-muted-foreground text-meta" numberOfLines={1}>
            {line}
          </Text>
        ))}
      </Pressable>
      {/* At the foot, so the buttons line up beside somebody with a line less. */}
      <Button
        size="sm"
        label={asked ? 'Requested' : 'Connect'}
        accessibilityLabel={asked ? `Asked ${person.name}` : `Connect with ${person.name}`}
        disabled={asked}
        onPress={onConnect}
        className="mt-auto self-stretch"
      />
    </View>
  );
}

function CardLoading() {
  return (
    <View className={CARD}>
      <Skeleton className="rounded-full" style={{ width: 60, height: 60 }} />
      <Skeleton style={{ width: 84, height: 12, marginTop: 13 }} />
      <Skeleton style={{ width: 72, height: 10, marginTop: 9 }} />
      <Skeleton style={{ width: 44, height: 10, marginTop: 8 }} />
      <Skeleton className="rounded-full" style={{ width: 114, height: 36, marginTop: 15 }} />
    </View>
  );
}
