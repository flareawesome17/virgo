import { useMemo } from 'react';
import { Text, View, useWindowDimensions } from 'react-native';
import { router } from 'expo-router';
import { Image } from 'expo-image';
import { LockIcon, PlayIcon, XIcon } from 'lucide-react-native';
import { Button, IconButton } from '@/components/Button';
import { HomeRow, Panel } from '@/components/home/HomePanel';
import { Pressable } from '@/components/pressable';
import { Confetti, NightSky, PrintedPhoto, type Burst, type TownSpot } from '@/components/year/YearArt';
import { ApiError, type YearPhoto } from '@/src/api';
import { useAuth, useTheme, useYearWrap } from '@/src/hooks';
import { YEAR_COLOURS, firstName, hasClip, isNewYear } from '@/src/lib/year-wrap';
import { markYear, useYearSeen } from '@/src/lib/year-seen';
import { PALETTES } from '@/theme';

const LOGO = require('@/assets/splash-icon.png');
const COVER_HEIGHT = 164;
const SKY_HEIGHT = 158;

const watch = () => router.push('/year');

/**
 * "Your 2026" on Home (board 373): a card that looks like a post from Virgo,
 * made of your own photographs, which only you can see. From midnight on this
 * phone's clock it is Virgo's New Year greeting, for everyone, with the clip
 * one tap away. Watched to the end, it is one quiet row.
 *
 * The X puts each away for good, but putting the card away on 31 December
 * does not take the greeting with it. Nothing shows until the server has
 * answered and it is known what was put away, so nothing flashes up first;
 * a server without it, or the season being over, is nothing at all.
 */
export function YearCard({ now }: { now: Date }) {
  const { user, profile } = useAuth();
  const userId = user?.id;
  const seen = useYearSeen(userId);
  const query = useYearWrap(!!userId && !!seen && !(seen.hidden && seen.greeted));

  // Over, on an app left open since: what it still holds is last season's.
  const over = query.error instanceof ApiError && query.error.status === 404;
  const wrap = over ? undefined : query.data;
  if (!userId || !seen || !wrap) return null;

  const name = firstName(profile?.displayName);
  const clip = hasClip(wrap);

  if (isNewYear(now) && !seen.greeted) {
    return <Greeting name={name} clip={clip} onHide={() => markYear(userId, { greeted: true, hidden: true })} />;
  }
  if (!clip || seen.hidden) return null;
  const onHide = () => markYear(userId, { hidden: true });
  return seen.watched ? <WatchedRow onHide={onHide} /> : <Card name={name} photos={wrap.choices} onHide={onHide} />;
}

function Mark() {
  return (
    <View className="w-[38px] h-[38px] rounded-full bg-action-soft items-center justify-center">
      <Image source={LOGO} contentFit="contain" style={{ width: 34, height: 34 }} />
    </View>
  );
}

function Card({ name, photos, onHide }: { name: string; photos: YearPhoto[]; onHide: () => void }) {
  const { isDark } = useTheme();
  const quiet = (isDark ? PALETTES.dark : PALETTES.light).mutedForeground;
  return (
    <Panel className="">
      <View className="min-h-[60px] flex-row items-center gap-2.5 pl-3.5 pr-1">
        <Mark />
        <View className="flex-1 min-w-0" accessible accessibilityLabel="From Virgo. Only you can see this.">
          <Text className="text-foreground text-body font-bold">Virgo</Text>
          <View className="flex-row items-center gap-1">
            <LockIcon size={12} color={quiet} />
            <Text className="text-muted-foreground text-meta">Only you can see this</Text>
          </View>
        </View>
        <IconButton icon={XIcon} tone="muted" label="Hide your 2026" onPress={onHide} />
      </View>

      <Cover photos={photos} />

      <View className="flex-row items-center gap-2.5 pl-4 pr-3 pt-3 pb-3.5">
        <View className="flex-1 min-w-0">
          <Text accessibilityRole="header" className="text-foreground text-heading font-extrabold tracking-tight">
            {name ? `${name}, here’s your 2026` : 'Here’s your 2026'}
          </Text>
          <Text className="text-secondary-foreground text-meta">Made from your photos</Text>
        </View>
        <Button label="Watch" accessibilityLabel="Watch your 2026" className="px-3" onPress={watch} />
      </View>
    </Panel>
  );
}

/** Three of the photographs, printed, with a play button on the middle one. The Watch button says it for a screen reader. */
function Cover({ photos }: { photos: YearPhoto[] }) {
  const { width } = useWindowDimensions();
  const [middle, left, right] = photos;
  const tall = COVER_HEIGHT * 0.86;
  const wide = tall * 1.08;
  const side = wide * 0.62;
  return (
    <Pressable
      onPress={watch}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={({ pressed }) => ({
        height: COVER_HEIGHT,
        overflow: 'hidden',
        backgroundColor: YEAR_COLOURS.peach.ground,
        opacity: pressed ? 0.85 : 1,
      })}
    >
      <View style={{ position: 'absolute', left: 0, top: 0 }}>
        <Confetti width={width} height={COVER_HEIGHT} count={Math.round((width * COVER_HEIGHT) / 5200)} seed={9} />
      </View>
      {left ? (
        <View style={{ position: 'absolute', left: width * 0.03, top: COVER_HEIGHT * 0.2 }}>
          <PrintedPhoto small photo={left} width={side} height={tall * 0.72} turn={-7} border={7} />
        </View>
      ) : null}
      {right ? (
        <View style={{ position: 'absolute', left: width * 0.97 - side, top: COVER_HEIGHT * 0.18 }}>
          <PrintedPhoto small photo={right} width={side} height={tall * 0.74} turn={7} border={7} />
        </View>
      ) : null}
      <View style={{ position: 'absolute', left: (width - wide) / 2, top: (COVER_HEIGHT - tall) / 2 }}>
        <PrintedPhoto small photo={middle} width={wide} height={tall} turn={-1.5} border={8} />
      </View>
      <View
        style={{
          position: 'absolute',
          left: width / 2 - 36,
          top: COVER_HEIGHT / 2 - 36,
          width: 72,
          height: 72,
          borderRadius: 36,
          borderWidth: 4,
          borderColor: 'white',
          backgroundColor: YEAR_COLOURS.clay.ground,
          alignItems: 'center',
          justifyContent: 'center',
          // A triangle balances on its middle, not on its box's.
          paddingLeft: 4,
        }}
      >
        <PlayIcon size={26} color="white" fill="white" />
      </View>
    </Pressable>
  );
}

function Greeting({ name, clip, onHide }: { name: string; clip: boolean; onHide: () => void }) {
  const { width } = useWindowDimensions();
  const bursts = useMemo<Burst[]>(
    () => [
      [width * 0.5, SKY_HEIGHT * 0.4, SKY_HEIGHT * 0.44, 16],
      [width * 0.17, SKY_HEIGHT * 0.34, SKY_HEIGHT * 0.25, 12],
      [width * 0.83, SKY_HEIGHT * 0.32, SKY_HEIGHT * 0.27, 12],
    ],
    [width],
  );
  const towns = useMemo<TownSpot[]>(() => {
    const count = Math.ceil(width / (SKY_HEIGHT * 1.9));
    return Array.from({ length: count }, (_, i) => [(i * width) / count, SKY_HEIGHT + 1, width / count] as const);
  }, [width]);
  return (
    <Panel className="">
      <View
        style={{ height: SKY_HEIGHT, overflow: 'hidden', backgroundColor: YEAR_COLOURS.night.ground }}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <NightSky width={width} height={SKY_HEIGHT} bursts={bursts} towns={towns} colours="card" />
      </View>
      <View className="px-5 pt-3 pb-3.5">
        <Text accessibilityRole="header" className="text-foreground text-title font-extrabold tracking-tight text-center">
          {name ? `Happy New Year, ${name}!` : 'Happy New Year!'}
        </Text>
        <Text className="text-secondary-foreground text-body text-center -mx-3.5 mt-0.5">
          Thank you for being part of Virgo’s first year.
        </Text>
        {clip ? <Button label="See your 2026" className="mt-3" onPress={watch} /> : null}
      </View>
      {/* After the words, so a screen reader hears what it would hide first. */}
      <View style={{ position: 'absolute', right: 4, top: 4 }}>
        <IconButton icon={XIcon} label="Hide this" color={YEAR_COLOURS.night.ink} onPress={onHide} />
      </View>
    </Panel>
  );
}

function WatchedRow({ onHide }: { onHide: () => void }) {
  return (
    <Panel className="py-0">
      <HomeRow
        lead={<Mark />}
        title="Your 2026"
        sub="Watch again"
        onPress={watch}
        end={
          <View className="-mr-3">
            <IconButton icon={XIcon} tone="muted" label="Hide your 2026" onPress={onHide} />
          </View>
        }
      />
    </Panel>
  );
}
