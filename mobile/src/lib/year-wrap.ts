import type { YearPhoto, YearWrap } from '@/src/api';

/**
 * "Your 2026" (boards 373–379): what the clip says and where everything sits.
 *
 * Shared by the phone and the web, so the same year reads and looks the same
 * on both. Each scene is drawn on a 390 x 844 stage and scaled to fit; only
 * the drawing itself is written twice.
 */

export const STAGE = { width: 390, height: 844 } as const;
/** How long a scene stays before the next one, when it is playing by itself. */
export const SCENE_MS = 5000;

export const YEAR_COLOURS = {
  peach: { ground: '#F8E9DF', ink: '#1E1B18', soft: '#54433C' },
  clay: { ground: '#A85D35', ink: '#FFFFFF', soft: '#FFF1E8' },
  cream: { ground: '#FFF8F4', ink: '#1E1B18', soft: '#54433C' },
  bark: { ground: '#8F4A26', ink: '#FFFFFF', soft: '#FBE3D5' },
  night: { ground: '#1E1B18', ink: '#FFF8F4', soft: '#E3CFC2' },
} as const;
/** The town under the fireworks, and the ground it stands on in the last scene. */
export const TOWN_COLOURS = {
  card: { back: '#7A4526', front: '#A85D35', lit: '#FFE2A6' },
  scene: { back: '#5A3622', front: '#3A2417', lit: '#FFD27A' },
} as const;
/** Feather confetti, and the firework rays from root to tip. */
export const CONFETTI_COLOURS = ['#EF5A28', '#FDC04E', '#A11B1F', '#C17745'] as const;
export const RAY_STOPS = [
  { at: 0, colour: '#A11B1F' },
  { at: 0.5, colour: '#EF5A28' },
  { at: 1, colour: '#FDC04E' },
] as const;

/** One feather of Virgo's logo, pointing up from 0,0; 56 tall. */
export const FEATHER_PATH = 'M0 0 C9 -16 8 -38 2 -56 C-3 -40 -5 -18 0 0 Z';

export interface Ray {
  /** An SVG transform for FEATHER_PATH. */
  transform: string;
}
/** A firework: `rays` long feathers around x,y with as many short ones between. */
export function firework(x: number, y: number, radius: number, rays: number): Ray[] {
  const k = radius / 100;
  const out: Ray[] = [];
  for (let i = 0; i < rays; i++) {
    const turn = (i / rays) * 360;
    out.push({ transform: `translate(${x} ${y}) rotate(${turn.toFixed(1)}) scale(${k.toFixed(3)}) translate(0 -38)` });
    out.push({
      transform: `translate(${x} ${y}) rotate(${(turn + 180 / rays).toFixed(1)}) scale(${(k * 0.5).toFixed(3)}) translate(0 -34)`,
    });
  }
  return out;
}

export interface Feather {
  transform: string;
  colour: string;
}
/** Loose feathers, the same ones every time for a given seed. Nothing lands in `clear` ([x0, y0, x1, y1]). */
export function confetti(
  width: number,
  height: number,
  count: number,
  seed: number,
  clear: readonly (readonly [number, number, number, number])[] = [],
): Feather[] {
  let k = seed;
  const next = () => (k = (k * 16807) % 2147483647) / 2147483647;
  const out: Feather[] = [];
  for (let tries = 0; out.length < count && tries < 3000; tries++) {
    const x = next() * width;
    const y = next() * height;
    const turn = next() * 360;
    const size = 0.3 + next() * 0.26;
    const colour = CONFETTI_COLOURS[Math.floor(next() * CONFETTI_COLOURS.length)];
    if (clear.some(([x0, y0, x1, y1]) => x > x0 - 16 && x < x1 + 16 && y > y0 - 16 && y < y1 + 16)) continue;
    out.push({
      transform: `translate(${x.toFixed(0)} ${y.toFixed(0)}) rotate(${turn.toFixed(0)}) scale(${size.toFixed(2)})`,
      colour,
    });
  }
  return out;
}

const palm = (x: number, tall: number) => ({
  trunk: `M${x} 110 C${x + 3} ${110 - tall * 0.5} ${x - 2} ${110 - tall * 0.8} ${x + 4} ${110 - tall}`,
  fronds: [-150, -115, -70, -35, 5, 175].map((turn) => `translate(${x + 4} ${110 - tall}) rotate(${turn})`),
});
/** The town: roofs, a tower, two palms, lit windows. Drawn 400 x 110, standing on y = 110. */
export const TOWN = {
  width: 400,
  height: 110,
  back: 'M0 110 V82 L26 64 L52 82 V74 L84 54 L116 74 V84 H138 V60 L160 46 L182 60 V80 H214 V70 L244 50 L274 70 V78 H300 V62 L326 46 L352 62 V84 H372 L400 70 V110 Z',
  front:
    'M0 110 V98 H22 V88 L48 72 L74 88 V98 H96 V110 Z M118 110 V88 L150 70 L182 88 V110 Z M196 110 V44 L207 28 L218 44 V80 L246 66 L274 80 V110 Z M292 110 V90 L318 74 L344 90 V98 H400 V110 Z',
  /** x, y, width, height. */
  windows: [
    [40, 90, 6, 8],
    [52, 90, 6, 8],
    [138, 92, 7, 9],
    [154, 92, 7, 9],
    [203, 52, 8, 9],
    [234, 88, 6, 8],
    [248, 88, 6, 8],
    [310, 94, 6, 8],
    [322, 94, 6, 8],
  ],
  frond: 'M0 0 C10 -9 24 -8 32 3 C22 -1 10 1 0 0 Z',
  palms: [palm(104, 58), palm(372, 66)],
} as const;

/** A printed photograph on the stage: where it lies, its white border, its turn. */
export interface Print {
  photo: YearPhoto;
  x: number;
  y: number;
  width: number;
  height: number;
  turn: number;
  border: number;
}

export interface SceneText {
  text: string;
  size: number;
}
interface SceneBase {
  ground: keyof typeof YEAR_COLOURS;
  /** Each entry is one line, sized to stay on one line at 342 wide. */
  headline: string[];
  headlineSize: number;
  sub: string | null;
  prints: Print[];
}
export type YearScene = SceneBase &
  (
    | { kind: 'open' }
    | { kind: 'photos' }
    | { kind: 'month' }
    | {
        kind: 'people';
        faces: { id: string; name: string; avatarUrl: string | null; x: number; y: number; width: number; height: number; turn: number }[];
      }
    | { kind: 'albums'; album: { name: string; line: string } | null }
    | { kind: 'end' }
  );

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** 6214 → "6,214", without Intl, which Hermes may not have every locale of. */
export const countOf = (n: number): string => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const plural = (n: number, one: string, many = `${one}s`) => `${countOf(n)} ${n === 1 ? one : many}`;
/** The largest size at which the longest line still fits the stage. */
const fit = (lines: string[], largest: number) =>
  Math.max(26, Math.min(largest, Math.floor(342 / (Math.max(...lines.map((l) => l.length)) * 0.51))));

/** The name to greet somebody by: the first word of their name, or nothing. */
export function firstName(displayName: string | null | undefined): string {
  return displayName?.trim().split(/\s+/)[0]?.slice(0, 18) ?? '';
}

const lay = (photos: YearPhoto[], spots: Omit<Print, 'photo'>[]): Print[] =>
  spots.flatMap((spot, i) => (photos[i] ? [{ ...spot, photo: photos[i] }] : []));

const spot = (x: number, y: number, width: number, height: number, turn: number, border = 9) => ({
  x,
  y,
  width,
  height,
  turn,
  border,
});

/** Whether there is anything to watch. Somebody with no photograph gets the greeting alone. */
export const hasClip = (wrap: YearWrap | undefined): wrap is YearWrap => !!wrap && wrap.choices.length > 0;

/**
 * The scenes this person has. One with nothing true to say is left out, so a
 * new account gets a short clip rather than a row of zeros.
 *
 * `picked` are the photographs chosen to share, first; the rest fill the
 * scenes that lay down more than five.
 */
export function yearScenes(wrap: YearWrap, name: string, picked: YearPhoto[]): YearScene[] {
  const pickedKeys = new Set(picked.map((p) => p.fileKey));
  const photos = [...picked, ...wrap.choices.filter((p) => !pickedKeys.has(p.fileKey))];
  const scenes: YearScene[] = [];

  // Somebody a few weeks in has not had a year here yet, and is not told so.
  const joined = wrap.joinedMonth ? MONTHS[wrap.joinedMonth - 1] : null;
  const what = joined ? 'welcome to Virgo' : 'here’s your 2026';
  const hello = name ? [`${name},`, what] : [what[0].toUpperCase() + what.slice(1)];
  scenes.push({
    kind: 'open',
    ground: 'peach',
    headline: hello,
    headlineSize: fit(hello, 43),
    sub: joined ? `You joined in ${joined}. Here’s what you’ve added so far.` : 'A look back at the year you had on Virgo.',
    prints: lay(photos, [spot(34, 326, 322, 398, -2.5, 12)]),
  });

  if (wrap.photos >= 10 && photos.length >= 3) {
    const lines = ['You added', plural(wrap.photos, 'photo')];
    scenes.push({
      kind: 'photos',
      ground: 'clay',
      headline: lines,
      headlineSize: fit(lines, 52),
      sub: wrap.films > 0 ? `and ${plural(wrap.films, 'film')}` : null,
      // The opening photograph last here, so the scene starts with new ones.
      prints: lay(
        [...photos.slice(1), photos[0]],
        photos.length >= 6
          ? [
              spot(176, 306, 226, 176, 4),
              spot(-14, 316, 178, 216, -5),
              spot(214, 468, 168, 204, 3),
              spot(-20, 634, 252, 190, 4),
              spot(78, 456, 170, 214, -3),
              spot(226, 648, 158, 206, -4),
            ]
          : [spot(22, 306, 236, 290, -4, 11), spot(188, 470, 186, 236, 4, 10), spot(30, 620, 168, 190, 3)],
      ),
    });
  }

  if (wrap.topMonth && wrap.topMonth.pictures.length > 0) {
    const lines = [`${MONTHS[wrap.topMonth.month - 1]} was your`, 'biggest month'];
    scenes.push({
      kind: 'month',
      ground: 'cream',
      headline: lines,
      headlineSize: fit(lines, 40),
      sub: plural(wrap.topMonth.photos, 'photo'),
      prints: lay(
        wrap.topMonth.pictures,
        wrap.topMonth.pictures.length === 1
          ? [spot(34, 300, 322, 398, 2, 12)]
          : [spot(22, 284, 236, 300, -3, 11), spot(192, 480, 184, 236, 4, 10), spot(30, 606, 158, 196, 3)],
      ),
    });
  }

  if (wrap.people.total > 0 && wrap.people.faces.length > 0) {
    const faces = wrap.people.faces.slice(0, 6);
    const lines =
      faces.length === 1
        ? ['You made it', `with ${firstName(faces[0].name) || 'a good partner'}`]
        : ['You made it', 'with these people'];
    const more = wrap.people.total - faces.length;
    // One large, two side by side, then the grid.
    const spots =
      faces.length === 1
        ? [[60, 300, 270, 300, -2.5]]
        : [
            [18, 246, 166, 178, -3],
            [204, 254, 166, 178, 3],
            [24, 432, 166, 178, 2],
            [206, 440, 166, 178, -2],
            [18, 618, 166, 178, -2],
            [204, 626, 166, 178, 3],
          ].map(([x, y, w, h, r]) => (faces.length <= 2 ? [x, y + 110, w, h, r] : [x, y, w, h, r]));
    scenes.push({
      kind: 'people',
      ground: 'bark',
      headline: lines,
      headlineSize: fit(lines, 40),
      sub: more > 0 ? `and ${countOf(more)} more` : null,
      prints: [],
      faces: faces.map((face, i) => {
        const [x, y, width, height, turn] = spots[i];
        return { ...face, name: firstName(face.name) || 'Someone', x, y, width, height, turn };
      }),
    });
  }

  if (wrap.albumsSent > 0 && wrap.biggestAlbum?.picture) {
    const lines = wrap.albumsSent === 1 ? ['1 album sent', 'to a client'] : [`${countOf(wrap.albumsSent)} albums sent`, 'to clients'];
    const others = photos.filter((p) => p.fileKey !== wrap.biggestAlbum?.picture?.fileKey);
    scenes.push({
      kind: 'albums',
      ground: 'peach',
      headline: lines,
      headlineSize: fit(lines, 46),
      sub: null,
      // Back to front.
      prints: [
        ...lay(others.slice(-2), [spot(122, 262, 240, 320, 9, 10), spot(26, 268, 240, 320, -9, 10)]),
        ...lay([wrap.biggestAlbum.picture], [spot(50, 312, 290, 340, -1, 11)]),
      ],
      album: {
        name: wrap.biggestAlbum.name,
        line: `${countOf(wrap.biggestAlbum.items)} photos and films`,
      },
    });
  }

  scenes.push({
    kind: 'end',
    ground: 'night',
    headline: name ? ['Happy New Year,', `${name}!`] : ['Happy', 'New Year!'],
    headlineSize: 40,
    sub: 'Thank you for being part of Virgo’s first year.',
    prints: [],
  });
  return scenes;
}

/** On this phone or computer's own clock: the card says Happy New Year from midnight where you are. */
export const isNewYear = (now: Date = new Date()): boolean => now.getFullYear() >= 2027;

export const DEFAULT_CAPTION = 'Salamat, 2026. To everyone I shot with this year, see you on the next one.';
