import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { useVideoPlayer, VideoView } from 'expo-video';
import { PlayIcon, RotateCwIcon, Volume2Icon, VolumeXIcon } from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { RemoteImage } from '@/components/RemoteImage';
import { clock } from '@/src/lib/media-grid';
import { pauseAlbumAudio } from '@/src/providers/AlbumAudioProvider';
import { pauseDockedFilm } from '@/src/providers/VideoPlayerProvider';

/**
 * The backing for controls drawn on a film: dark in both themes. It was the
 * theme's foreground at 55%, which in dark mode is a light disc under a white
 * icon, about 1.1:1.
 */
const BACKING = 'rgba(0,0,0,0.55)';

/** Everything else that might be talking stops when a film starts. */
function quietOthers(): void {
  pauseAlbumAudio();
  pauseDockedFilm();
}
import type { ShowcasePiece } from '@/src/api';

for (const Icon of [PlayIcon, Volume2Icon, VolumeXIcon]) {
  cssInterop(Icon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
}

/**
 * A film inside a showcase.
 *
 * **It does not start on its own.** Every feed this is modelled on autoplays,
 * and every one of them has a global CDN behind it; a film here is served by
 * one box in one region, over connections people pay for by the gigabyte. So
 * the poster frame is what scrolls past — the frame the media worker chose —
 * and a film plays because somebody asked it to.
 *
 * **Until it is asked, there is no player.** This used to hold a `useVideoPlayer`
 * from the moment it rendered, given a null source, and hand it the film later.
 * That meant opening a post built a native player for every film in it before
 * anybody had touched one, and rebuilt each of them on the first tap, because
 * the hook keys on its source. The player now lives in `Film` below, which is
 * not rendered until the tap — so a screen of films that nobody plays
 * constructs nothing, and the player that is constructed is made once, with
 * the film already in it.
 */
export function ShowcaseFilm({
  piece,
  width,
  height,
  loop = true,
  /**
   * Whether this card is the one on screen. A list passes its own answer; a
   * screen showing one film does not have to, because it is always the answer.
   */
  active = true,
  /**
   * Called the moment somebody asks this one to play, so a parent holding
   * several can make it the only one — two films talking over each other is
   * the thing a set of pieces on one screen makes easy to do by accident.
   */
  onPlay,
  /**
   * How far up to lift the running time and the sound control, for a parent
   * that lays something over the foot of the film. The feed's placard covers
   * its bottom 32 points, and both controls sat underneath it.
   */
  controlsInset = 0,
  /**
   * 'contain' for a film that is not its frame's shape — a feed card stops at
   * 9:16 and 3:1 and letterboxes anything past them, on black, rather than
   * cut the film to fit.
   */
  contentFit = 'cover',
}: {
  piece: ShowcasePiece;
  width: number;
  height: number;
  loop?: boolean;
  active?: boolean;
  onPlay?: () => void;
  controlsInset?: number;
  contentFit?: 'cover' | 'contain';
}) {
  const [started, setStarted] = useState(false);
  // A film that would not play says so over its still (board 329). It went
  // back to the still with no word, and looked like a tap that did nothing.
  const [failed, setFailed] = useState(false);
  const source = piece.playbackUrl ?? null;

  // A film with neither a ladder nor a proxy has nothing to play. It still has
  // its poster, so it is shown as a still rather than as a hole in the feed —
  // what is missing is the control, not the piece.
  if (!started || !source) {
    return (
      <Poster
        piece={piece}
        width={width}
        height={height}
        playable={Boolean(source)}
        controlsInset={controlsInset}
        contentFit={contentFit}
        failed={failed}
        onPress={() => {
          quietOthers();
          setFailed(false);
          setStarted(true);
          onPlay?.();
        }}
      />
    );
  }

  return (
    <Film
      source={source}
      poster={piece.url}
      width={width}
      height={height}
      loop={loop}
      active={active}
      controlsInset={controlsInset}
      contentFit={contentFit}
      onPlay={onPlay}
      // Back to the still, which is the honest answer to a proxy that is
      // missing or a ladder that is half-written — not a black rectangle.
      onFailed={() => {
        setStarted(false);
        setFailed(true);
      }}
    />
  );
}

/** The still, the play badge and the running time. No player, no decoder. */
function Poster({
  piece,
  width,
  height,
  playable,
  controlsInset,
  contentFit,
  failed = false,
  onPress,
}: {
  piece: ShowcasePiece;
  width: number;
  height: number;
  playable: boolean;
  controlsInset: number;
  contentFit: 'cover' | 'contain';
  /** The last try at playing it failed. */
  failed?: boolean;
  onPress: () => void;
}) {
  if (failed && playable) {
    return (
      <View style={{ width, height }} className={contentFit === 'contain' ? 'bg-black' : 'bg-muted'}>
        <RemoteImage source={{ uri: piece.url }} style={{ width, height }} contentFit={contentFit} />
        <Pressable
          onPress={onPress}
          accessibilityRole="button"
          accessibilityLabel="Couldn't play this film. Try again"
          className="absolute inset-0 items-center justify-center gap-3"
          style={{ backgroundColor: BACKING }}
        >
          <Text accessibilityLiveRegion="polite" className="text-control font-semibold" style={{ color: '#FFFFFF' }}>
            Couldn’t play this film
          </Text>
          <View
            className="min-h-[44px] px-4 rounded-xl flex-row items-center gap-2 border"
            style={{ borderColor: 'rgba(255,255,255,0.5)', backgroundColor: 'rgba(255,255,255,0.18)' }}
          >
            <RotateCwIcon size={16} color="#FFFFFF" />
            <Text className="text-body font-semibold" style={{ color: '#FFFFFF' }}>Try again</Text>
          </View>
        </Pressable>
      </View>
    );
  }
  return (
    <View style={{ width, height }} className={contentFit === 'contain' ? 'bg-black' : 'bg-muted'}>
      <RemoteImage source={{ uri: piece.url }} style={{ width, height }} contentFit={contentFit} />
      <Pressable
        onPress={playable ? onPress : undefined}
        disabled={!playable}
        accessibilityRole="button"
        accessibilityLabel={playable ? 'Play this film' : 'This film cannot be played yet'}
        accessibilityState={{ disabled: !playable }}
        className="absolute inset-0 items-center justify-center"
      >
        <View
          className="w-16 h-16 rounded-full items-center justify-center"
          style={{ opacity: playable ? 1 : 0.4, backgroundColor: BACKING }}
        >
          {/* Named outright, the way the album player's controls are: a lucide
              fill of currentColor renders hollow on a device, and this badge
              sits on a photograph, where white is right in both themes. */}
          <PlayIcon size={26} color="#fff" fill="#fff" />
        </View>
        {piece.durationMs ? (
          <View
            className="absolute left-3 rounded-full px-2 py-0.5"
            style={{ bottom: 12 + controlsInset, backgroundColor: BACKING }}
          >
            <Text className="text-eyebrow font-bold" style={{ color: '#FFFFFF' }}>
              {clock(piece.durationMs / 1000)}
            </Text>
          </View>
        ) : null}
      </Pressable>
    </View>
  );
}

/**
 * The player, mounted only once somebody has asked for it.
 *
 * `source` never changes for the life of this component — it is given at mount
 * and the parent unmounts the whole thing to give up — so `useVideoPlayer`
 * constructs exactly one native player and no subscription ever outlives the
 * object it was registered on.
 */
function Film({
  source,
  poster,
  width,
  height,
  loop,
  active,
  controlsInset,
  contentFit,
  onPlay,
  onFailed,
}: {
  source: string;
  poster: string;
  width: number;
  height: number;
  loop: boolean;
  active: boolean;
  controlsInset: number;
  contentFit: 'cover' | 'contain';
  onPlay?: () => void;
  onFailed: () => void;
}) {
  const [playing, setPlaying] = useState(false);
  // Silent until asked, everywhere. A film that starts talking because a post
  // was opened is startling, and on a feed the control that would stop it
  // scrolls away with the card.
  const [muted, setMuted] = useState(true);
  const [drawn, setDrawn] = useState(false);

  const player = useVideoPlayer(
    // iOS needs telling that a playlist is HLS — the extension is right, but
    // contentType is what the platform keys off, and saying so costs nothing.
    source.endsWith('.m3u8') ? { uri: source, contentType: 'hls' as const } : { uri: source },
    (instance) => {
      instance.loop = loop;
      instance.muted = true;
      instance.play();
    },
  );

  useEffect(() => {
    player.muted = muted;
  }, [muted, player]);

  useEffect(() => {
    const status = player.addListener('statusChange', (event) => {
      if (event.status === 'error') onFailed();
    });
    // The badge follows the player rather than the tap, so a film that stops
    // on its own shows a play button again instead of a still frame with no
    // way to restart it.
    const playback = player.addListener('playingChange', (event) =>
      setPlaying(event.isPlaying),
    );
    return () => {
      status.remove();
      playback.remove();
    };
    // onFailed is a fresh closure each render and re-subscribing on every one
    // of them would churn native listeners; it only ever calls a setState.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [player]);

  /**
   * Scrolled past, so it stops.
   *
   * A film carried on playing off screen would keep spending somebody's data
   * and — worse — keep talking, with the control that would silence it no
   * longer anywhere on the screen. It is not resumed on the way back: a film
   * that starts itself because a thumb moved is the thing this exists not to
   * do.
   */
  useEffect(() => {
    if (!active) player.pause();
  }, [active, player]);

  return (
    <View style={{ width, height }} className={contentFit === 'contain' ? 'bg-black' : 'bg-muted'}>
      <VideoView
        player={player}
        style={{ width, height }}
        contentFit={contentFit}
        nativeControls={false}
        onFirstFrameRender={() => setDrawn(true)}
      />

      {/* The whole frame is the control: tap to pause, tap to resume. */}
      <Pressable
        onPress={() => {
          if (playing) {
            player.pause();
          } else {
            quietOthers();
            player.play();
            onPlay?.();
          }
        }}
        accessibilityRole="button"
        accessibilityLabel={playing ? 'Pause this film' : 'Resume this film'}
        className="absolute inset-0 items-center justify-center"
      >
        {!playing && (
          <View
            className="w-16 h-16 rounded-full items-center justify-center"
            style={{ backgroundColor: BACKING }}
          >
            <PlayIcon size={26} color="#fff" fill="#fff" />
          </View>
        )}
      </Pressable>

      {/* A 44 pt target around a 36 pt disc. */}
      <Pressable
        onPress={() => setMuted((m) => !m)}
        accessibilityRole="button"
        accessibilityLabel={muted ? 'Turn the sound on' : 'Turn the sound off'}
        className="absolute right-1 w-11 h-11 items-center justify-center active:opacity-60"
        style={{ bottom: 8 + controlsInset }}
      >
        <View
          className="w-9 h-9 rounded-full items-center justify-center"
          style={{ backgroundColor: BACKING }}
        >
          {muted ? (
            <VolumeXIcon size={16} color="#FFFFFF" />
          ) : (
            <Volume2Icon size={16} color="#FFFFFF" />
          )}
        </View>
      </Pressable>

      {!drawn && (
        <View className="absolute inset-0 items-center justify-center" pointerEvents="none">
          <RemoteImage source={{ uri: poster }} style={{ width, height }} contentFit={contentFit} />
          <View className="absolute inset-0 items-center justify-center">
            <ActivityIndicator color="#fff" />
          </View>
        </View>
      )}
    </View>
  );
}
