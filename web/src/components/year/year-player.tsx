'use client';

import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Pause, Play, RotateCcw } from 'lucide-react';
import { SCENE_MS, STAGE, YEAR_COLOURS, type YearScene as Scene } from '@/lib/year-wrap';
import { cn } from '@/lib/utils';
import { sceneWords, YearScene } from './year-scene';

const CALM = '(prefers-reduced-motion: reduce)';
function subscribeCalm(listener: () => void) {
  const query = window.matchMedia(CALM);
  query.addEventListener('change', listener);
  return () => query.removeEventListener('change', listener);
}
function subscribeVisible(listener: () => void) {
  document.addEventListener('visibilitychange', listener);
  return () => document.removeEventListener('visibilitychange', listener);
}

/**
 * Where the clip is and whether it is moving. Kept apart from the drawing
 * because the panel's keys work it too.
 *
 * It plays by itself unless somebody opened it to share, or asked their
 * computer for less motion; then Play still plays it, because they asked.
 */
export function useYearPlayer({
  count,
  autoplay,
  held,
  onEnd,
}: {
  count: number;
  autoplay: boolean;
  /** Something is in front of the clip: wait, and carry on afterwards. */
  held: boolean;
  /** The last scene is showing. */
  onEnd: () => void;
}) {
  const calm = useSyncExternalStore(subscribeCalm, () => window.matchMedia(CALM).matches, () => true);
  const visible = useSyncExternalStore(subscribeVisible, () => !document.hidden, () => true);
  const [place, setPlace] = useState(0);
  const [wanted, setWanted] = useState(autoplay && !calm);

  // Fresh photographs can make the clip a scene shorter under somebody.
  const index = Math.min(place, count - 1);
  const ended = index === count - 1;

  const go = useCallback(
    (to: number) => {
      const next = Math.max(0, Math.min(count - 1, to));
      setPlace(next);
      if (next === count - 1) onEnd();
    },
    [count, onEnd],
  );
  const again = useCallback(() => {
    setPlace(0);
    setWanted(true);
  }, []);
  const toggle = useCallback(() => {
    if (ended) again();
    else setWanted((was) => !was);
  }, [ended, again]);

  return { index, ended, calm, wanted, playing: wanted && !ended && visible && !held, go, toggle, again };
}

export type YearPlayerState = ReturnType<typeof useYearPlayer>;

/**
 * The clip: scenes that cross-fade, with where it is along the top, as the
 * phone draws it. The left third steps back and the rest steps on.
 */
export function YearPlayer({ scenes, player, className }: { scenes: Scene[]; player: YearPlayerState; className?: string }) {
  const { index, ended, playing, wanted, calm, go, toggle, again } = player;
  const frame = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);
  // Drawn up to the scene after this one, so its photographs are already here
  // when it fades in, and nobody downloads scenes they never reach.
  const [reached, setReached] = useState(index);
  if (index > reached) setReached(index);

  useLayoutEffect(() => {
    const el = frame.current;
    if (!el) return;
    const measure = () => setScale(el.clientWidth / STAGE.width);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const scene = scenes[index];
  const colours = YEAR_COLOURS[scene.ground];

  return (
    <div
      ref={frame}
      role="group"
      aria-label="Your 2026, the clip"
      className={cn('relative shrink-0 overflow-hidden rounded-[18px]', className)}
      style={{ background: colours.ground }}
    >
      {/* The scene in words. Read out as it changes only when it is not
          playing: a new sentence every five seconds would talk over
          everything else in the panel. */}
      <p className="sr-only" aria-live={playing ? 'off' : 'polite'}>
        {`${index + 1} of ${scenes.length}. ${sceneWords(scene)}`}
      </p>

      <div
        className="absolute left-0 top-0 origin-top-left"
        style={{ width: STAGE.width, height: STAGE.height, transform: `scale(${scale})`, visibility: scale ? undefined : 'hidden' }}
      >
        {scenes.map((each, i) =>
          i <= reached + 1 ? <YearScene key={each.kind} scene={each} active={i === index} /> : null,
        )}
      </div>

      <StepZone side="left" disabled={index === 0} onClick={() => go(index - 1)} />
      {!ended && <StepZone side="right" disabled={false} onClick={() => go(index + 1)} />}

      <div
        className="pointer-events-none absolute left-0 top-0 origin-top-left transition-colors duration-500 motion-reduce:transition-none"
        style={{
          width: STAGE.width,
          height: STAGE.height,
          transform: `scale(${scale})`,
          visibility: scale ? undefined : 'hidden',
          color: colours.ink,
        }}
      >
        <div className="absolute inset-x-4 top-[58px]">
          <Progress count={scenes.length} index={index} playing={playing} calm={calm} onDone={() => go(index + 1)} />
          <div className="mt-2 flex h-11 items-center">
            <span className="flex-1 text-[13px] font-bold leading-[18px]">Your 2026</span>
            {!ended && (
              <button
                type="button"
                onClick={toggle}
                aria-label={wanted ? 'Pause' : 'Play'}
                className="pointer-events-auto -mr-2 grid size-11 place-items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-current"
              >
                {wanted ? <Pause className="size-[18px] fill-current" /> : <Play className="size-[18px] fill-current" />}
              </button>
            )}
          </div>
        </div>

        {ended && (
          <button
            type="button"
            onClick={again}
            className="pointer-events-auto absolute left-1/2 top-[716px] flex h-12 -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-[14px] border-[1.5px] border-[#B89C8B] px-6 text-[15px] font-bold outline-none transition-colors hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-current"
          >
            <RotateCcw className="size-[18px]" aria-hidden />
            Watch again
          </button>
        )}
      </div>
    </div>
  );
}

function StepZone({ side, disabled, onClick }: { side: 'left' | 'right'; disabled: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={side === 'left' ? 'Previous' : 'Next'}
      disabled={disabled}
      // A click leaves the keyboard where it was, so Space still pauses
      // instead of pressing this again.
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      className={cn(
        'absolute inset-y-0 rounded-[18px] outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white',
        side === 'left' ? 'left-0 w-1/3' : 'left-1/3 right-0',
      )}
    />
  );
}

/**
 * One bar per scene. The bar that is filling is also the clock: when it is
 * full the clip moves on, so what somebody sees and when it happens can never
 * drift apart, and pausing one pauses the other.
 */
function Progress({
  count,
  index,
  playing,
  calm,
  onDone,
}: {
  count: number;
  index: number;
  playing: boolean;
  calm: boolean;
  onDone: () => void;
}) {
  const fill = useRef<HTMLSpanElement>(null);
  const clock = useRef<Animation | null>(null);
  const done = useEffectEvent(onDone);
  const last = index === count - 1;

  useEffect(() => {
    if (last || !fill.current) return;
    // Less motion: the bar is simply full, and still keeps the time.
    const animation = fill.current.animate(
      [{ transform: calm ? 'none' : 'scaleX(0)' }, { transform: calm ? 'none' : 'scaleX(1)' }],
      { duration: SCENE_MS, fill: 'both' },
    );
    animation.pause();
    animation.onfinish = () => done();
    clock.current = animation;
    return () => {
      animation.onfinish = null;
      animation.cancel();
      clock.current = null;
    };
  }, [index, last, calm]);

  useEffect(() => {
    if (playing) clock.current?.play();
    else clock.current?.pause();
  }, [playing, index, last, calm]);

  return (
    <div aria-hidden className="flex gap-1">
      {Array.from({ length: count }, (_, i) => (
        <span key={i} className="relative h-[3px] flex-1 overflow-hidden rounded-[2px]">
          <span className="absolute inset-0 bg-current opacity-30" />
          {i <= index && (
            <span ref={i === index ? fill : undefined} className="absolute inset-0 origin-left bg-current" />
          )}
        </span>
      ))}
    </div>
  );
}
