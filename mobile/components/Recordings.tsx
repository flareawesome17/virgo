import { useEffect } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import {
  CheckIcon,
  HeartIcon,
  PauseIcon,
  PlayIcon,
  ShuffleIcon,
  type LucideIcon,
  type LucideProps,
} from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { Button, IconButton } from '@/components/Button';
import { useTheme } from '@/src/hooks';
import { clockTime, shortDate } from '@/src/lib/dates';
import { clock } from '@/src/lib/media-grid';
import { PALETTES } from '@/theme';
import type { StoredFile } from '@/src/api';

for (const Icon of [CheckIcon, HeartIcon, PauseIcon, PlayIcon, ShuffleIcon]) {
  cssInterop(Icon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
}

/** Play and pause are solid, and Button gives an icon its colour for the line alone. */
const SolidPlay = ((props: LucideProps) => <PlayIcon {...props} fill={props.color} />) as unknown as LucideIcon;
const SolidPause = ((props: LucideProps) => <PauseIcon {...props} fill={props.color} />) as unknown as LucideIcon;

/** One bar of the equaliser, scaled from its base so it grows upward. */
function Bar({ playing, from, duration, color }: { playing: boolean; from: number; duration: number; color: string }) {
  const height = useSharedValue(from);

  useEffect(() => {
    cancelAnimation(height);
    height.value = playing
      ? withRepeat(withTiming(1, { duration }), -1, true)
      : withTiming(0.28, { duration: 160 });
    return () => cancelAnimation(height);
  }, [playing, duration, height]);

  const style = useAnimatedStyle(() => ({ transform: [{ scaleY: height.value }] }));

  return (
    <Animated.View
      style={[{ width: 3, height: 14, borderRadius: 2, backgroundColor: color, transformOrigin: 'bottom' }, style]}
    />
  );
}

/**
 * The three bars beside the recording that is playing.
 *
 * They stop when playback stops: a row that is merely chosen should not look
 * like a row that is making sound.
 */
export function PlayingBars({ playing, color }: { playing: boolean; color: string }) {
  return (
    <View className="flex-row items-end gap-[2px] h-3.5">
      <Bar playing={playing} from={0.45} duration={460} color={color} />
      <Bar playing={playing} from={1} duration={330} color={color} />
      <Bar playing={playing} from={0.7} duration={570} color={color} />
    </View>
  );
}

/** "Mon, Dec 21 · 3:48 PM", from the recorder when it wrote one, else the day of the upload. */
export function recordedLabel(file: StoredFile): string {
  return file.takenAt ? `${shortDate(file.takenAt)} · ${clockTime(file.takenAt)}` : shortDate(file.createdAt);
}

/**
 * One recording, as a row of the card every list in the app uses.
 *
 * Recordings were grey squares with a music note in the album's grid, cropped
 * to the size of a photograph and telling nothing a recording has to tell: its
 * name, when, and how long.
 *
 * It draws its own share of the card's edge, so a virtualised list can be one
 * card without a wrapper around rows it has not rendered.
 */
export function RecordingRow({
  file,
  number,
  first,
  last,
  active,
  playing,
  loading,
  selecting,
  selected,
  onPress,
  onLongPress,
}: {
  file: StoredFile;
  /** Its place in the list, shown while it is not the one playing. */
  number: number;
  first: boolean;
  last: boolean;
  active: boolean;
  playing: boolean;
  loading: boolean;
  selecting?: boolean;
  selected?: boolean;
  onPress: () => void;
  onLongPress?: () => void;
}) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const name = file.mediaTitle || file.originalName;
  const length = file.durationMs
    ? clock(file.durationMs / 1000)
    : file.processingStatus === 'pending'
      ? 'getting ready'
      : null;

  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      delayLongPress={280}
      accessibilityRole={selecting ? 'checkbox' : 'button'}
      accessibilityState={selecting ? { checked: !!selected } : { selected: active }}
      accessibilityLabel={`Recording ${number}, ${name}${length ? `, ${length}` : ''}${file.picked ? ', picked by your client' : ''}`}
      accessibilityHint={selecting || !onLongPress ? undefined : 'Hold for more'}
      className={`min-h-[60px] flex-row items-center gap-3 pl-2.5 pr-4 bg-card border-x border-border/40 active:opacity-60 ${
        first ? 'rounded-t-[20px] border-t' : 'border-t'
      } ${last ? 'rounded-b-[20px] border-b' : ''}`}
    >
      <View
        className={`w-10 h-10 rounded-xl items-center justify-center ${
          selected ? 'bg-action' : active ? 'bg-primary/10' : 'bg-muted'
        }`}
      >
        {selecting ? (
          selected ? (
            <CheckIcon size={18} className="text-action-foreground" />
          ) : (
            <View className="w-[18px] h-[18px] rounded-full border-2 border-muted-foreground" />
          )
        ) : active && loading ? (
          <ActivityIndicator size="small" color={palette.primary} />
        ) : active ? (
          <PlayingBars playing={playing} color={palette.primary} />
        ) : (
          <Text className="text-muted-foreground text-meta font-semibold">{number}</Text>
        )}
      </View>
      <View className="flex-1 min-w-0">
        <Text
          className={`text-body font-semibold ${active && !selecting ? 'text-primary' : 'text-foreground'}`}
          numberOfLines={1}
        >
          {name}
        </Text>
        <Text className="text-muted-foreground text-meta" numberOfLines={1}>
          {file.mediaArtist || recordedLabel(file)}
        </Text>
      </View>
      {file.picked ? <HeartIcon size={14} color={palette.primary} fill={palette.primary} /> : null}
      <Text className="text-secondary-foreground text-meta font-semibold" style={{ fontVariant: ['tabular-nums'] }}>
        {file.durationMs ? clock(file.durationMs / 1000) : file.processingStatus === 'pending' ? '…' : '--:--'}
      </Text>
    </Pressable>
  );
}

/**
 * Play all, and shuffle: the one filled button a list of recordings has.
 */
export function PlayAllBar({
  playing,
  loading,
  shuffle,
  onPlay,
  onShuffle,
}: {
  /** Something from this list is playing now. */
  playing: boolean;
  loading: boolean;
  shuffle: boolean;
  onPlay: () => void;
  onShuffle: () => void;
}) {
  const { isDark } = useTheme();
  return (
    <View className="flex-row gap-2">
      <Button
        label={playing ? 'Pause' : 'Play all'}
        icon={playing ? SolidPause : SolidPlay}
        busy={loading && 'Loading…'}
        onPress={onPlay}
        className="flex-1"
      />
      <IconButton
        icon={ShuffleIcon}
        label="Shuffle"
        onPress={onShuffle}
        selected={shuffle}
        color={shuffle ? (isDark ? PALETTES.dark : PALETTES.light).primary : undefined}
        filled={!shuffle}
        className={shuffle ? 'bg-primary/10' : ''}
      />
    </View>
  );
}
