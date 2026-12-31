import { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { CheckIcon, PartyPopperIcon } from 'lucide-react-native';
import { Button, TextButton } from '@/components/Button';
import { Panel } from '@/components/home/HomePanel';
import { SectionHeading } from '@/components/SectionHeading';
import { usageApi } from '@/src/api';
import { useAuth, usePlanLimits, useTheme } from '@/src/hooks';
import { toast } from '@/src/lib/toast';
import { PALETTES } from '@/theme';

/**
 * "Get started" (boards 268–270): the three steps to a first client delivery,
 * at the top of a new account's Home.
 *
 * A new account used to open on a clear schedule, ₱0 and 0 B, with the one
 * thing worth doing — make a workspace — last on the screen, its button under
 * the tab bar. Each step ticks itself when it is done anywhere (phone, web or
 * computer: the server says), and the first open one carries the button.
 *
 * Shown until all three are done or Hide is tapped. Once all three are done
 * it says "You're set up" once, then goes. An account that already had a
 * workspace and an album the first time it was looked at never sees it: that
 * is somebody with work, not somebody starting.
 */

type Seen = { hidden?: boolean; started?: boolean; celebrated?: boolean };

const storeKey = (userId: string) => `virgo.firstSteps.${userId}`;

async function readSeen(userId: string): Promise<Seen | null> {
  try {
    const raw = await AsyncStorage.getItem(storeKey(userId));
    return raw ? (JSON.parse(raw) as Seen) : null;
  } catch {
    return null;
  }
}

function writeSeen(userId: string, seen: Seen) {
  AsyncStorage.setItem(storeKey(userId), JSON.stringify(seen)).catch(() => undefined);
}

const STEPS = [
  {
    title: 'Make a workspace',
    body: 'One for a client, a brand, or a season of work.',
    action: 'Make a workspace',
  },
  { title: 'Add an album', body: 'Upload the photos from a shoot.', action: 'Add an album' },
  {
    title: 'Send your client the link',
    body: 'They see the photos and pick favourites. No sign-up.',
    action: 'Send the link',
  },
] as const;

export function FirstSteps() {
  const { user } = useAuth();
  const userId = user?.id;
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const { guardWorkspaceCreate } = usePlanLimits();

  // undefined while read from storage: nothing shows until it is known, so a
  // hidden card never flashes up first.
  const [seen, setSeen] = useState<Seen | null | undefined>(undefined);
  // Said once, on the visit the last step was found done.
  const [cheering, setCheering] = useState(false);

  useEffect(() => {
    setSeen(undefined);
    if (!userId) return;
    let live = true;
    void readSeen(userId).then((value) => {
      if (live) setSeen(value);
    });
    return () => {
      live = false;
    };
  }, [userId]);

  const settled = seen !== undefined && !seen?.hidden && !seen?.celebrated;
  const query = useQuery({
    queryKey: ['me', 'first-steps', userId],
    queryFn: () => usageApi.firstSteps(),
    enabled: !!userId && settled,
    staleTime: 0,
    // A server older than the card answers 404: stay away, quietly.
    retry: false,
  });
  const { refetch } = query;

  // Back on Home after making something: the step ticks without a pull.
  useFocusEffect(
    useCallback(() => {
      if (userId && settled) void refetch();
    }, [userId, settled, refetch]),
  );

  const steps = query.data;
  const done: [boolean, boolean, boolean] = [!!steps?.workspace, !!steps?.album, !!steps?.clientLink];
  const doneCount = done.filter(Boolean).length;

  useEffect(() => {
    if (!userId || !steps || seen === undefined || seen?.hidden || seen?.celebrated) return;
    const now = seen ?? {};
    if (!now.started) {
      // First look: somebody with a workspace and an album already has work.
      if (steps.workspace && steps.album) {
        const next = { ...now, hidden: true };
        writeSeen(userId, next);
        setSeen(next);
        return;
      }
      const next = { ...now, started: true };
      writeSeen(userId, next);
      setSeen(next);
      return;
    }
    if (doneCount === 3) {
      const next = { ...now, celebrated: true };
      writeSeen(userId, next);
      setCheering(true);
    }
  }, [userId, steps, seen, doneCount]);

  const hide = () => {
    if (!userId) return;
    const next = { ...(seen ?? {}), hidden: true };
    writeSeen(userId, next);
    setSeen(next);
    setCheering(false);
    // Hidden, it never comes back by itself.
    toast({
      text: 'Get started is hidden',
      action: {
        label: 'Undo',
        onPress: () => {
          const back = { ...next, hidden: false };
          writeSeen(userId, back);
          setSeen(back);
        },
      },
    });
  };

  if (cheering) {
    return (
      <Panel className="px-5 py-4">
        <View className="flex-row items-center gap-3" accessibilityLiveRegion="polite">
          <View className="w-11 h-11 rounded-full bg-primary/10 items-center justify-center">
            <PartyPopperIcon size={20} color={palette.primary} />
          </View>
          <SectionHeading
            className="flex-1"
            note="Your first client delivery is on its way."
            right={<TextButton small tone="quiet" label="Close" onPress={() => setCheering(false)} />}
          >
            You’re set up
          </SectionHeading>
        </View>
      </Panel>
    );
  }

  if (!settled || !seen?.started || !steps || doneCount === 3) return null;

  const next = done.findIndex((d) => !d);
  const names = [steps.workspace, steps.album?.name, steps.clientLink];
  const go = (i: number) => {
    if (i === 0) guardWorkspaceCreate(() => router.push('/workspaces/create'))();
    else if (i === 1) router.push('/albums/create');
    else if (steps.album) router.push({ pathname: '/albums/[albumId]', params: { albumId: steps.album.id, link: '1' } });
  };

  return (
    <Panel className="px-5 pt-4 pb-1.5">
      <SectionHeading
        note={`Three steps to your first client delivery · ${doneCount} of 3 done`}
        right={
          <TextButton small tone="quiet" label="Hide" accessibilityLabel="Hide Get started" onPress={hide} className="-my-3" />
        }
      >
        Get started
      </SectionHeading>

      <View className="flex-row gap-1 mt-3 mb-1.5" importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        {done.map((d, i) => (
          <View key={i} className={`flex-1 h-1 rounded-full ${i < doneCount ? 'bg-primary' : 'bg-muted'}`} />
        ))}
      </View>

      {STEPS.map((step, i) => {
        const isDone = done[i];
        const isNext = i === next;
        return (
          <View
            key={step.title}
            className={`flex-row gap-3 py-3 ${i ? 'border-t border-border/40' : ''}`}
            accessible={!isNext}
            accessibilityLabel={isNext ? undefined : `${step.title}. ${isDone ? `Done, ${names[i] ?? ''}` : 'Not yet'}`}
          >
            {isDone ? (
              <View className="w-7 h-7 rounded-full bg-success/10 items-center justify-center">
                <CheckIcon size={16} color={palette.success} />
              </View>
            ) : (
              <View
                className={`w-7 h-7 rounded-full border-2 items-center justify-center ${
                  isNext ? 'border-primary' : 'border-border/40'
                }`}
              >
                <Text className={`text-meta font-bold ${isNext ? 'text-primary' : 'text-muted-foreground'}`}>
                  {i + 1}
                </Text>
              </View>
            )}
            <View className="flex-1 gap-0.5">
              <Text
                className={`text-body font-semibold ${
                  isDone ? 'text-muted-foreground' : isNext ? 'text-foreground' : 'text-secondary-foreground'
                }`}
              >
                {step.title}
              </Text>
              <Text className="text-muted-foreground text-meta" numberOfLines={2}>
                {isDone ? `Done · ${names[i] ?? ''}` : step.body}
              </Text>
              {isNext ? (
                <Button
                  label={step.action}
                  onPress={() => go(i)}
                  accessibilityHint={step.body}
                  className="self-start mt-2.5"
                />
              ) : null}
            </View>
          </View>
        );
      })}
      {/* The steps stop at the client's link. Where the rest is made, for
          somebody who has not met the + yet; not a step to tick. */}
      <View className="border-t border-border/40 py-3">
        <Text
          accessibilityLabel="The Create button at the top also adds events to your schedule and posts your work to the Feed."
          className="text-muted-foreground text-meta"
        >
          The + at the top also adds events to your schedule and posts your work to the Feed.
        </Text>
      </View>
    </Panel>
  );
}
