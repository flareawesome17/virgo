import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useAudioPlayer, useAudioPlayerStatus } from "expo-audio";
import { enterAlbumMode, setAlbumPlaying } from "@/src/lib/audio-mode";
import { registerAudioPause } from "@/src/lib/media-focus";
import { pauseDockedFilm } from "@/src/providers/VideoPlayerProvider";
import type { StoredFile } from "@/src/api";

type RepeatMode = "off" | "all" | "one";

/**
 * How long a track may take to load before it is called unplayable.
 *
 * expo-audio reports no error for a file it cannot decode — it simply never
 * becomes loaded — so the play button spun for as long as anyone watched it.
 */
const LOAD_GIVE_UP_MS = 15_000;

/**
 * Pauses album audio from outside the provider.
 *
 * For films, which start from components that sit above this provider in the
 * tree (the video surface) or nowhere near it (a showcase). Album audio kept
 * playing under a film that was playing too, the two talking over each other.
 */
let pauseHook: (() => void) | null = null;
export function pauseAlbumAudio(): void {
  pauseHook?.();
}

interface AlbumAudioContextValue {
  queue: StoredFile[];
  current: StoredFile | null;
  currentIndex: number;
  /** The album the queue came from, and its cover: for a player with no album screen under it. */
  albumName: string;
  artworkUrl: string | null;
  playing: boolean;
  /**
   * The track is chosen but not yet audible — still loading, or rebuffering
   * after a stall. A screen that ignores this draws a playing state over
   * silence, which reads as the app being broken rather than the network
   * being slow.
   */
  loading: boolean;
  /** The current track would not load (see LOAD_GIVE_UP_MS). */
  unplayable: boolean;
  position: number;
  duration: number;
  shuffle: boolean;
  repeat: RepeatMode;
  rate: number;
  playQueue: (
    files: StoredFile[],
    index: number,
    albumName: string,
    artworkUrl?: string | null,
  ) => void;
  toggle: () => void;
  next: () => void;
  previous: () => void;
  seekTo: (seconds: number) => void;
  seekBy: (seconds: number) => void;
  setShuffle: (enabled: boolean) => void;
  cycleRepeat: () => void;
  setRate: (rate: number) => void;
  stop: () => void;
}

const AlbumAudioContext = createContext<AlbumAudioContextValue | null>(null);

/**
 * Everything about what is playing except how far through it is.
 *
 * The position moves four times a second, and every reader of the one context
 * there was redrew with it. The album and the recordings list only want to
 * know which recording is playing and to start another; they redrew, grid and
 * all, on every tick for as long as anything played. The dock, the player and
 * the scrubber read the full value; everything else reads this.
 */
export type AlbumAudioControls = Omit<
  AlbumAudioContextValue,
  "position" | "duration" | "seekTo" | "seekBy"
>;
const AlbumAudioControlsContext = createContext<AlbumAudioControls | null>(null);

type RuntimeLockScreenPlayer = {
  setActiveForLockScreen?: (
    active: boolean,
    metadata?: {
      title: string;
      artist?: string;
      albumTitle?: string;
      artworkUrl?: string;
    },
    options?: { showSeekBackward?: boolean; showSeekForward?: boolean },
  ) => void;
  clearLockScreenControls?: () => void;
};

/**
 * Expo Go can bundle an older native expo-audio module than the installed JS
 * package. Its TypeScript surface includes lock-screen methods that are absent
 * at runtime, so every native-only call must be capability checked.
 */
function lockScreenPlayer(player: unknown): RuntimeLockScreenPlayer {
  return player as RuntimeLockScreenPlayer;
}

function clearLockScreen(player: unknown): void {
  const runtime = lockScreenPlayer(player);
  if (typeof runtime.clearLockScreenControls === "function") {
    runtime.clearLockScreenControls();
  } else if (typeof runtime.setActiveForLockScreen === "function") {
    runtime.setActiveForLockScreen(false);
  }
}

export function AlbumAudioProvider({ children }: { children: ReactNode }) {
  const player = useAudioPlayer(null, {
    updateInterval: 250,
    keepAudioSessionActive: true,
  });
  const status = useAudioPlayerStatus(player);
  const [queue, setQueue] = useState<StoredFile[]>([]);
  const [currentIndex, setCurrentIndex] = useState(-1);
  const [albumName, setAlbumName] = useState("Virgo album");
  const [artworkUrl, setArtworkUrl] = useState<string | null>(null);
  const [shuffle, setShuffle] = useState(false);
  const [repeat, setRepeat] = useState<RepeatMode>("off");
  const [rate, setRateState] = useState(1);
  const current = currentIndex >= 0 ? (queue[currentIndex] ?? null) : null;
  const [unplayableKey, setUnplayableKey] = useState<string | null>(null);
  const unplayable = current !== null && unplayableKey === current.key;

  useEffect(() => {
    pauseHook = () => {
      try {
        player.pause();
      } catch {
        // Released: nothing is playing.
      }
    };
    return () => {
      pauseHook = null;
    };
  }, [player]);

  // Gives a track that never loads a verdict instead of a spinner.
  useEffect(() => {
    if (!current || status.isLoaded) return;
    const key = current.key;
    const timer = setTimeout(() => {
      setUnplayableKey(key);
      try {
        player.pause();
      } catch {
        // Released.
      }
    }, LOAD_GIVE_UP_MS);
    return () => clearTimeout(timer);
  }, [current, player, status.isLoaded]);

  /*
   * The audio mode follows playback rather than being set once on mount: a
   * chime takes the session over while nothing plays here (audio-mode.ts),
   * and this takes it back the moment a track plays — however it started,
   * lock-screen controls included.
   */
  useEffect(() => {
    setAlbumPlaying(status.playing);
    if (status.playing) void enterAlbumMode();
  }, [status.playing]);

  /*
   * Clears the lock-screen controls as the provider goes away, which is
   * sign-out: it wraps every signed-in screen and unmounts only then.
   *
   * A layout effect, not a passive one, so that it runs while the player
   * still exists. useAudioPlayer releases the native player in a passive
   * cleanup of its own, and passive cleanups run in the order the hooks were
   * called, so this ran second and called into a released player. Native
   * throws for that ("Unable to find the native shared object"), and nothing
   * catches a throw from a cleanup: the app crashed on every sign-out. Layout
   * cleanups all run before passive ones.
   *
   * Guarded as well, like the video player's cleanup: a released player has
   * no lock-screen controls left to clear.
   */
  useLayoutEffect(
    () => () => {
      try {
        clearLockScreen(player);
      } catch {
        // Already released.
      }
    },
    [player],
  );

  const activate = useCallback(
    (file: StoredFile, index: number) => {
      if (!file.url) return;
      player.replace({ uri: file.url });
      player.setPlaybackRate(rate);
      const runtime = lockScreenPlayer(player);
      if (typeof runtime.setActiveForLockScreen === "function") {
        runtime.setActiveForLockScreen(
          true,
          {
            title: file.mediaTitle || file.originalName,
            artist: file.mediaArtist || undefined,
            albumTitle: albumName,
            artworkUrl: artworkUrl || undefined,
          },
          { showSeekBackward: true, showSeekForward: true },
        );
      }
      setCurrentIndex(index);
      // One at a time: a docked film kept playing under the recording.
      pauseDockedFilm();
      void enterAlbumMode().then(() => player.play());
    },
    [albumName, artworkUrl, player, rate],
  );

  const playQueue = useCallback(
    (
      files: StoredFile[],
      index: number,
      nextAlbumName: string,
      nextArtwork?: string | null,
    ) => {
      setQueue(files);
      setAlbumName(nextAlbumName);
      setArtworkUrl(nextArtwork ?? null);
      const file = files[index];
      if (!file?.url) return;
      player.replace({ uri: file.url });
      player.setPlaybackRate(rate);
      const runtime = lockScreenPlayer(player);
      if (typeof runtime.setActiveForLockScreen === "function") {
        runtime.setActiveForLockScreen(
          true,
          {
            title: file.mediaTitle || file.originalName,
            artist: file.mediaArtist || undefined,
            albumTitle: nextAlbumName,
            artworkUrl: nextArtwork || undefined,
          },
          { showSeekBackward: true, showSeekForward: true },
        );
      }
      setCurrentIndex(index);
      // One at a time: a docked film kept playing under the recording.
      pauseDockedFilm();
      void enterAlbumMode().then(() => player.play());
    },
    [player, rate],
  );

  const next = useCallback(() => {
    if (!queue.length) return;
    let index: number;
    if (shuffle && queue.length > 1) {
      index = currentIndex;
      while (index === currentIndex)
        index = Math.floor(Math.random() * queue.length);
    } else if (currentIndex < queue.length - 1) index = currentIndex + 1;
    else if (repeat === "all") index = 0;
    else {
      player.pause();
      return;
    }
    activate(queue[index], index);
  }, [activate, currentIndex, player, queue, repeat, shuffle]);

  const previous = useCallback(() => {
    if (!queue.length) return;
    if (status.currentTime > 3) {
      player.seekTo(0);
      return;
    }
    const index = currentIndex <= 0 ? queue.length - 1 : currentIndex - 1;
    activate(queue[index], index);
  }, [activate, currentIndex, player, queue, status.currentTime]);

  /*
   * The end of a track, once: the effect hangs on `didJustFinish` alone, so it
   * acts as that turns true and not again until it has been false — however
   * many status updates repeat it. What to do then is read from refs.
   *
   * It used to guard with a flag cleared by a 300 ms timer, and also depend on
   * `next` and `repeat`. Advancing changes `next` (it closes over the index),
   * so the effect ran again at once and its cleanup cancelled the timer; the
   * flag stayed set for good and every later end was ignored. A queue played
   * the first track, moved to the second, and stopped at its end — and
   * Repeat one repeated once.
   */
  const onFinish = useRef<() => void>(() => undefined);
  onFinish.current = () => {
    if (repeat === "one") {
      player.seekTo(0);
      player.play();
    } else next();
  };
  useEffect(() => {
    if (status.didJustFinish) onFinish.current();
  }, [status.didJustFinish]);

  const setRate = useCallback(
    (value: number) => {
      setRateState(value);
      player.setPlaybackRate(value);
    },
    [player],
  );
  const stop = useCallback(() => {
    player.pause();
    clearLockScreen(player);
    setCurrentIndex(-1);
    setQueue([]);
  }, [player]);

  // So a film starting can pause this, without the two providers importing
  // each other (media-focus).
  useEffect(() => {
    registerAudioPause(() => player.pause());
    return () => registerAudioPause(null);
  }, [player]);

  const value = useMemo<AlbumAudioContextValue>(
    () => ({
      queue,
      current,
      currentIndex,
      albumName,
      artworkUrl,
      playing: status.playing,
      loading:
        currentIndex >= 0 &&
        !unplayable &&
        (!status.isLoaded || (status.isBuffering && !status.playing)),
      unplayable,
      position: status.currentTime,
      duration: status.duration,
      shuffle,
      repeat,
      rate,
      playQueue,
      toggle: () => {
        if (status.playing) {
          player.pause();
          return;
        }
        pauseDockedFilm();
        player.play();
      },
      next,
      previous,
      seekTo: (seconds) =>
        player.seekTo(
          Math.max(0, Math.min(seconds, status.duration || seconds)),
        ),
      seekBy: (seconds) =>
        player.seekTo(Math.max(0, status.currentTime + seconds)),
      setShuffle,
      cycleRepeat: () =>
        setRepeat((value) =>
          value === "off" ? "all" : value === "all" ? "one" : "off",
        ),
      setRate,
      stop,
    }),
    [
      albumName,
      artworkUrl,
      current,
      currentIndex,
      next,
      playQueue,
      player,
      previous,
      queue,
      rate,
      repeat,
      setRate,
      shuffle,
      status.currentTime,
      status.duration,
      status.isBuffering,
      status.isLoaded,
      status.playing,
      stop,
      unplayable,
    ],
  );

  // The same, less the position: built from its own dependencies, not cut
  // out of `value`, which is new on every tick.
  const loading =
    currentIndex >= 0 &&
    !unplayable &&
    (!status.isLoaded || (status.isBuffering && !status.playing));
  const isPlaying = status.playing;
  const controls = useMemo<AlbumAudioControls>(
    () => ({
      queue,
      current,
      currentIndex,
      albumName,
      artworkUrl,
      playing: isPlaying,
      loading,
      unplayable,
      shuffle,
      repeat,
      rate,
      playQueue,
      toggle: () => {
        if (isPlaying) {
          player.pause();
          return;
        }
        pauseDockedFilm();
        player.play();
      },
      next,
      previous,
      setShuffle,
      cycleRepeat: () =>
        setRepeat((value) =>
          value === "off" ? "all" : value === "all" ? "one" : "off",
        ),
      setRate,
      stop,
    }),
    [
      albumName,
      artworkUrl,
      current,
      currentIndex,
      isPlaying,
      loading,
      next,
      playQueue,
      player,
      previous,
      queue,
      rate,
      repeat,
      setRate,
      shuffle,
      stop,
      unplayable,
    ],
  );

  return (
    <AlbumAudioControlsContext.Provider value={controls}>
      <AlbumAudioContext.Provider value={value}>
        {children}
      </AlbumAudioContext.Provider>
    </AlbumAudioControlsContext.Provider>
  );
}

/** What is playing and how to change it, without its position. See AlbumAudioControls. */
export function useAlbumAudioControls() {
  const value = useContext(AlbumAudioControlsContext);
  if (!value)
    throw new Error("useAlbumAudioControls must be used inside AlbumAudioProvider");
  return value;
}

export function useAlbumAudio() {
  const value = useContext(AlbumAudioContext);
  if (!value)
    throw new Error("useAlbumAudio must be used inside AlbumAudioProvider");
  return value;
}
