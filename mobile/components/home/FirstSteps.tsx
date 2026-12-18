import { useCallback, useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { CheckIcon, PartyPopperIcon } from 'lucide-react-native';
import { usageApi } from '@/src/api';
import { useAuth, usePlanLimits, useTheme } from '@/src/hooks';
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

const CARD = 'bg-card rounded-[20px] border border-border/40 overflow-hidden';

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
  };

  if (cheering) {
    return (
      <View className={`${CARD} p-[18px] flex-row items-center gap-3`} accessibilityLiveRegion="polite">
        <View className="w-11 h-11 rounded-full bg-action items-center justify-center">
          <PartyPopperIcon size={20} color={palette.actionForeground} />
        </View>
        <View className="flex-1">
          <Text accessibilityRole="header" className="text-foreground text-[17px] font-bold">
            You’re set up
          </Text>
          <Text className="text-muted-foreground text-[14px] leading-5 mt-0.5">
            Your first client delivery is on its way.
          </Text>
        </View>
        <Pressable
          onPress={() => setCheering(false)}
          accessibilityRole="button"
          accessibilityLabel="Close"
          className="h-11 px-2.5 -mr-2 items-center justify-center active:opacity-60"
        >
          <Text className="text-muted-foreground text-[14px] font-semibold">Close</Text>
        </Pressable>
      </View>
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
    <View className={`${CARD} px-[18px] pt-[18px] pb-1.5`}>
      <View className="flex-row items-start gap-2">
        <View className="flex-1">
          <Text accessibilityRole="header" className="text-foreground text-[18px] font-bold tracking-tight">
            Get started
          </Text>
          <Text className="text-muted-foreground text-[14px] leading-5 mt-0.5">
            Three steps to your first client delivery · {doneCount} of 3 done
          </Text>
        </View>
        <Pressable
          onPress={hide}
          accessibilityRole="button"
          accessibilityLabel="Hide Get started"
          className="h-11 px-2.5 -mt-2.5 -mr-2 items-center justify-center active:opacity-60"
        >
          <Text className="text-muted-foreground text-[14px] font-semibold">Hide</Text>
        </Pressable>
      </View>

      <View className="flex-row gap-1 mt-3 mb-1.5" importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        {done.map((d, i) => (
          <View key={i} className={`flex-1 h-1 rounded-full ${i < doneCount ? 'bg-action' : 'bg-muted'}`} />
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
              <View className="w-7 h-7 rounded-full bg-action items-center justify-center">
                <CheckIcon size={16} strokeWidth={3} color={palette.actionForeground} />
              </View>
            ) : (
              <View
                className={`w-7 h-7 rounded-full border-2 items-center justify-center ${
                  isNext ? 'border-action' : 'border-border'
                }`}
              >
                <Text className={`text-[13px] font-bold ${isNext ? 'text-action' : 'text-muted-foreground'}`}>
                  {i + 1}
                </Text>
              </View>
            )}
            <View className="flex-1 gap-0.5">
              <Text
                className={`text-[15px] leading-5 font-semibold ${
                  isDone ? 'text-muted-foreground' : isNext ? 'text-foreground' : 'text-secondary-foreground'
                }`}
              >
                {step.title}
              </Text>
              <Text className="text-muted-foreground text-[13px] leading-[18px]" numberOfLines={2}>
                {isDone ? `Done · ${names[i] ?? ''}` : step.body}
              </Text>
              {isNext ? (
                <Pressable
                  onPress={() => go(i)}
                  accessibilityRole="button"
                  accessibilityHint={step.body}
                  className="self-start mt-2.5 h-11 px-[18px] rounded-xl bg-action items-center justify-center active:opacity-85"
                >
                  <Text className="text-action-foreground text-[15px] font-semibold">{step.action}</Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        );
      })}
    </View>
  );
}
