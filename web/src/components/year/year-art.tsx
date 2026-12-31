import { useId, type CSSProperties, type ReactNode } from 'react';
import {
  confetti,
  FEATHER_PATH,
  firework,
  RAY_STOPS,
  STAGE,
  TOWN,
  TOWN_COLOURS,
  YEAR_COLOURS,
  type Feather,
} from '@/lib/year-wrap';
import { cn } from '@/lib/utils';

/**
 * The drawings of "Your 2026": fireworks and confetti made of the feathers of
 * Virgo's logo, the town under them, and a printed photograph. All of it is
 * decoration, so all of it is hidden from a screen reader; whoever draws it
 * says the words.
 */

const FILL = 'pointer-events-none absolute inset-0 block size-full';

function RayGradient({ id }: { id: string }) {
  return (
    <linearGradient id={id} x1="0" y1="1" x2="0" y2="0">
      {RAY_STOPS.map((stop) => (
        <stop key={stop.at} offset={stop.at} stopColor={stop.colour} />
      ))}
    </linearGradient>
  );
}

function Burst({ x = 0, y = 0, radius, rays, fill }: { x?: number; y?: number; radius: number; rays: number; fill: string }) {
  return firework(x, y, radius, rays).map((ray) => (
    <path key={ray.transform} d={FEATHER_PATH} fill={fill} transform={ray.transform} />
  ));
}

type Town = (typeof TOWN_COLOURS)[keyof typeof TOWN_COLOURS];

function Palm({ palm, colour }: { palm: (typeof TOWN.palms)[number]; colour: string }) {
  return (
    <g>
      <path d={palm.trunk} stroke={colour} strokeWidth={4} fill="none" strokeLinecap="round" />
      {palm.fronds.map((transform) => (
        <path key={transform} d={TOWN.frond} fill={colour} transform={transform} />
      ))}
    </g>
  );
}

/** Drawn 400 x 110, standing on its base line. */
function Houses({ colours }: { colours: Town }) {
  return (
    <g>
      <path d={TOWN.back} fill={colours.back} />
      <path d={TOWN.front} fill={colours.front} />
      {TOWN.windows.map(([x, y, width, height]) => (
        <rect key={`${x}-${y}`} x={x} y={y} width={width} height={height} rx={1} fill={colours.lit} />
      ))}
      {TOWN.palms.map((palm) => (
        <Palm key={palm.trunk} palm={palm} colour={colours.front} />
      ))}
    </g>
  );
}

/** The last scene: three fireworks over the town, and the dark ground the words stand on. */
export function NightSky() {
  const id = useId();
  const fill = `url(#${id})`;
  return (
    <svg aria-hidden viewBox={`0 0 ${STAGE.width} ${STAGE.height}`} className={FILL}>
      <defs>
        <RayGradient id={id} />
      </defs>
      <Burst x={196} y={268} radius={128} rays={16} fill={fill} />
      <Burst x={56} y={180} radius={58} rays={12} fill={fill} />
      <Burst x={336} y={164} radius={64} rays={12} fill={fill} />
      <g transform={`translate(0 560) scale(${STAGE.width / TOWN.width}) translate(0 -${TOWN.height})`}>
        <Houses colours={TOWN_COLOURS.scene} />
      </g>
      <rect y={559} width={STAGE.width} height={STAGE.height - 559} fill={TOWN_COLOURS.scene.front} />
    </svg>
  );
}

/**
 * The greeting's picture on Home, `height` tall and as wide as it is given.
 *
 * The fireworks keep their size and place themselves by the width, and the
 * town repeats along the foot, so a narrow phone and a wide window both get a
 * whole picture rather than one cut from the other.
 */
export function GreetingArt({ height, className }: { height: number; className?: string }) {
  const id = useId();
  const fill = `url(#${id}-ray)`;
  const scale = (height * 1.9) / TOWN.width;
  const townTop = height + 1 - TOWN.height * scale;
  return (
    <div className={cn('relative overflow-hidden', className)} style={{ height, background: YEAR_COLOURS.night.ground }}>
      <svg aria-hidden className={FILL}>
        <defs>
          <RayGradient id={`${id}-ray`} />
          <pattern
            id={`${id}-town`}
            width={TOWN.width}
            height={TOWN.height}
            patternUnits="userSpaceOnUse"
            patternTransform={`translate(0 ${townTop}) scale(${scale})`}
          >
            <Houses colours={TOWN_COLOURS.card} />
            {/* The last palm leans past the edge; this is its tip, on the next stretch of town. */}
            <g transform={`translate(-${TOWN.width} 0)`}>
              <Palm palm={TOWN.palms[1]} colour={TOWN_COLOURS.card.front} />
            </g>
          </pattern>
        </defs>
        {[
          { x: '50%', y: 0.4, radius: 0.44, rays: 16 },
          { x: '17%', y: 0.34, radius: 0.25, rays: 12 },
          { x: '83%', y: 0.32, radius: 0.27, rays: 12 },
        ].map((burst) => (
          <svg key={burst.x} x={burst.x} y={height * burst.y} overflow="visible">
            <Burst radius={height * burst.radius} rays={burst.rays} fill={fill} />
          </svg>
        ))}
        {/* From just under the tile's top edge, which is empty and would show as a hairline. */}
        <rect y={townTop + 4 * scale} width="100%" height={height - townTop} fill={`url(#${id}-town)`} />
      </svg>
    </div>
  );
}

function Feathers({ feathers }: { feathers: Feather[] }) {
  return feathers.map((feather) => (
    <path key={feather.transform} d={FEATHER_PATH} fill={feather.colour} transform={feather.transform} />
  ));
}

const OPEN_CONFETTI = confetti(STAGE.width, STAGE.height, 34, 77, [
  [0, 40, 390, 330],
  [30, 330, 360, 740],
]);
const MONTH_CONFETTI = confetti(STAGE.width, STAGE.height, 18, 1234, [
  [0, 40, 390, 292],
  [10, 292, 380, 844],
]);
const CARD_CONFETTI = confetti(536, 190, 16, 31);

/** Feathers that have already fallen, clear of the words and the photographs. */
export function Confetti({ on }: { on: 'open' | 'month' | 'card' }) {
  const card = on === 'card';
  return (
    <svg
      aria-hidden
      viewBox={card ? '0 0 536 190' : `0 0 ${STAGE.width} ${STAGE.height}`}
      preserveAspectRatio="xMidYMid slice"
      className={FILL}
    >
      <Feathers feathers={card ? CARD_CONFETTI : on === 'open' ? OPEN_CONFETTI : MONTH_CONFETTI} />
    </svg>
  );
}

/**
 * A printed photograph: white border, laid down by hand.
 *
 * `settle` lets it land once, a little above its place and then in it. The
 * turn is on the outside and the landing on the inside, so the photograph
 * never swings.
 */
export function PrintedPhoto({
  src,
  blur,
  turn,
  border,
  caption,
  captionSize = 15,
  settle = false,
  order = 0,
  style,
  children,
}: {
  src: string | null;
  /** A few blurred pixels to stand in while the photograph loads. */
  blur?: string | null;
  turn: number;
  border: number;
  caption?: string;
  captionSize?: number;
  settle?: boolean;
  /** Its place in the pile: each lands just after the one under it. */
  order?: number;
  /** Where it lies and how large, on whatever holds it. */
  style: CSSProperties;
  /** Drawn in the border instead, when there is no photograph. */
  children?: ReactNode;
}) {
  return (
    <div className="absolute" style={{ ...style, transform: `rotate(${turn}deg)` }}>
      <div
        className={cn(
          'flex size-full flex-col rounded-[4px] bg-white shadow-[0_8px_22px_rgba(66,33,14,0.22)]',
          settle &&
            'animate-in zoom-in-105 slide-in-from-top-2 fill-mode-backwards duration-700 ease-out motion-reduce:animate-none',
        )}
        style={{
          padding: `${border}px ${border}px ${caption ? 0 : border}px`,
          animationDelay: settle ? `${order * 70}ms` : undefined,
        }}
      >
        {src ? (
          // eslint-disable-next-line @next/next/no-img-element -- display copies come from the media host, which next/image may not load
          <img
            src={src}
            alt=""
            draggable={false}
            className="block min-h-0 w-full flex-1 select-none rounded-[2px] bg-[#E9DCD2] bg-cover bg-center object-cover"
            style={blur ? { backgroundImage: `url(${blur})` } : undefined}
          />
        ) : (
          <div className="flex min-h-0 w-full flex-1 items-center justify-center rounded-[2px]" style={{ background: '#E9DCD2' }}>
            {children}
          </div>
        )}
        {caption && (
          <span
            className="block flex-none truncate text-center font-semibold"
            style={{
              fontSize: captionSize,
              height: Math.round(captionSize * 2.3),
              lineHeight: `${Math.round(captionSize * 2.3)}px`,
              color: YEAR_COLOURS.peach.ink,
            }}
          >
            {caption}
          </span>
        )}
      </div>
    </div>
  );
}
