import { useState, type ReactNode } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
// expo-image rather than RN Image, as everywhere else in this app.
import { Image } from 'expo-image';
import { router, type Href } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { ChevronLeftIcon, MessageCircleIcon, PlusIcon } from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { CreateSheet, type CreateKind } from '@/components/CreateSheet';
import { NotificationBell } from '@/components/NotificationBell';
import { usePeopleUnseen, useUnreadCount } from '@/src/hooks';

for (const Icon of [ChevronLeftIcon, MessageCircleIcon, PlusIcon]) {
  cssInterop(Icon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
}

/**
 * The mark itself, transparent — not assets/icon.png, which is the store
 * tile with a cream ground baked into it. Cropped to 28px that ground was the
 * logo and the mark a speck inside it. The welcome screen shows this same
 * asset bare for the same reason: the mark carries its own colour, and a
 * container behind it only competes with it.
 */
const LOGO = require('@/assets/splash-icon.png');

/**
 * The bar every tab screen wears, and the only header a tab has.
 *
 * Left, where: the screen's name — or, on Home, your photo. Right, the
 * things you reach for from anywhere: + to make something, your messages, and
 * what is new. Each tab used to put its own big title under this bar, so every
 * screen started with two headers; and four of them had their own + in four
 * different places and shapes.
 *
 * Your photo opens your profile and settings, and is on Home alone: Home
 * wears its own bar over the cover (CoverBar), and this one once the cover
 * has scrolled away. Three icons is as many as a bar this size holds before
 * they start to read as a row of tabs.
 *
 * It has no motion of its own. TabScreen draws it and slides it away and back
 * by transform; it used to collapse its own height, which the native driver
 * cannot animate, so it faded out and then the screen jumped up under it.
 */
export function AppTopBar({
  title,
  create,
  leading,
  back,
  colors,
}: {
  /** The screen's name. Without one the bar shows the mark. */
  title?: string;
  /** What this screen makes, marked in the Create sheet. */
  create?: CreateKind;
  /** In place of the mark, when there is no title: your photo, on Home. */
  leading?: ReactNode;
  /**
   * A way back, before the title, on a screen reached from this bar rather
   * than from a tab (board 278): Messages and People. `label` names where it
   * goes, for VoiceOver.
   */
  back?: { label: string; onPress: () => void };
  /**
   * The bar in other colours than the app's (board 279): the Photo editor
   * tab's dark ground, with the same +, Messages and bell as every other tab.
   */
  colors?: { foreground: string; background: string };
}) {
  const connect = useConnectAlerts();
  const [creating, setCreating] = useState(false);

  const openCreate = () => {
    tapToCreate();
    setCreating(true);
  };

  return (
    <View
      className={`min-h-12 flex-row items-center pr-1 ${back ? 'pl-1' : 'pl-5'} ${colors ? '' : 'bg-background'}`}
      style={colors ? { backgroundColor: colors.background } : undefined}
    >
      {back ? (
        <Pressable
          onPress={back.onPress}
          accessibilityRole="button"
          accessibilityLabel={back.label}
          className="w-11 h-11 items-center justify-center active:opacity-60"
        >
          {colors ? (
            <ChevronLeftIcon size={26} color={colors.foreground} />
          ) : (
            <ChevronLeftIcon size={26} className="text-foreground" />
          )}
        </Pressable>
      ) : null}
      {title ? (
        <Text
          accessibilityRole="header"
          numberOfLines={1}
          className={`flex-1 text-title font-bold tracking-tight ${colors ? '' : 'text-foreground'}`}
          style={colors ? { color: colors.foreground } : undefined}
        >
          {title}
        </Text>
      ) : (
        <View className="flex-1 flex-row">{leading ?? <VirgoMark />}</View>
      )}

      <View className="flex-row items-center">
        <Pressable
          onPress={openCreate}
          accessibilityRole="button"
          accessibilityLabel="Create"
          accessibilityHint="Post your work or a job, or make a workspace, album, event or reminder"
          className="w-11 h-11 items-center justify-center active:opacity-60"
        >
          <View className="w-[34px] h-[34px] rounded-xl bg-action items-center justify-center">
            <PlusIcon size={20} strokeWidth={2.5} className="text-action-foreground" />
          </View>
        </Pressable>

        <Pressable
          onPress={() => router.navigate(connect.href)}
          accessibilityRole="button"
          accessibilityLabel={connect.label}
          className="w-11 h-11 items-center justify-center active:opacity-60"
        >
          {colors ? (
            <MessageCircleIcon size={22} color={colors.foreground} />
          ) : (
            <MessageCircleIcon size={22} className="text-foreground" />
          )}
          {connect.count > 0 && <Dot count={connect.count} ring={colors?.background} />}
        </Pressable>

        <NotificationBell colors={colors} />
      </View>

      <CreateSheet visible={creating} onClose={() => setCreating(false)} current={create} />
    </View>
  );
}

/** What the messages icon counts and opens, here and on Home's cover. */
export function useConnectAlerts() {
  const unread = useUnreadCount();
  // Requests and hire enquiries that arrived since People was last opened.
  // Enquiries are paid work and counted nowhere before; requests counted
  // until answered, so an ignored one kept the dot lit for good.
  const { count: people } = usePeopleUnseen();
  // One dot for both: a message and a request are each somebody waiting on
  // you, and two badges on one icon would be a puzzle rather than a count.
  const count = unread + people;
  return {
    count,
    // The half the dot is about: People when only people are waiting.
    href: (unread === 0 && people > 0 ? '/connect?view=people' : '/connect?view=messages') as Href,
    label: count > 0 ? `Messages and people, ${count} waiting` : 'Messages and people',
  };
}

/**
 * A light tap to say the Create sheet is the + button's doing. Only there:
 * the sheet's own rows navigate, and the screen they open says enough.
 */
export function tapToCreate(): void {
  if (Platform.OS === 'web') return;
  Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
}

/** The mark and the name, which go to Home. */
export function VirgoMark() {
  return (
    <Pressable
      onPress={() => router.navigate('/')}
      accessibilityRole="button"
      accessibilityLabel="Virgo, go to Home"
      hitSlop={8}
      className="min-h-11 flex-row items-center gap-2 active:opacity-60"
    >
      <Image source={LOGO} style={{ width: 26, height: 26 }} contentFit="contain" />
      <Text className="text-foreground text-title font-bold tracking-tight">Virgo</Text>
    </Pressable>
  );
}

/**
 * The count on an icon in the bar.
 *
 * A small disc rather than a wide pill: these sit on 44 pt targets a few
 * pixels apart, and a pill long enough for "99+" on one would touch its
 * neighbour. Ringed in the background colour so it reads as sitting above
 * the icon rather than punched into it.
 */
function Dot({ count, ring }: { count: number; ring?: string }) {
  return (
    <View
      className="absolute right-1 top-1 min-w-[17px] min-h-[17px] items-center justify-center rounded-full bg-action border-2 border-background px-1"
      style={ring ? { borderColor: ring } : undefined}
    >
      <Text className="text-action-foreground text-eyebrow font-bold" maxFontSizeMultiplier={1.3}>
        {count > 99 ? '99+' : count}
      </Text>
    </View>
  );
}
