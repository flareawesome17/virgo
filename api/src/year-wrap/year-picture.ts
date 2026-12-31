import sharp from 'sharp';
import { VIRGO_LOGO_PNG } from './logo';

/** What the picture says. Never a client, an album name or money. */
export interface YearPictureWords {
  /** First name, or empty. */
  name: string;
  photos: number;
  films: number;
  albums: number;
  people: number;
}

const WIDTH = 1080;
const HEIGHT = 1350;
const GROUND = '#F8E9DF';
const INK = '#1E1B18';
const SOFT = '#54433C';
/**
 * Inter comes from Debian's fonts-inter, in the runtime image (Dockerfile).
 * The others are what a machine without it falls back to: the picture then has
 * a plainer face, not missing words.
 */
const FONT = "Inter, 'Segoe UI', 'DejaVu Sans', sans-serif";

/** x, y, width, height, turn, border: where each print lies, by how many there are. */
const LAYOUTS: Record<number, [number, number, number, number, number, number][]> = {
  1: [[120, 244, 840, 900, -1.5, 24]],
  2: [
    [48, 262, 540, 800, -2.5, 20],
    [508, 330, 524, 800, 2.5, 20],
  ],
  3: [
    [52, 250, 600, 470, -2, 20],
    [648, 236, 380, 470, 3, 18],
    [190, 690, 700, 470, -1.5, 20],
  ],
  4: [
    [52, 250, 600, 470, -2, 20],
    [648, 236, 380, 470, 3, 18],
    [44, 700, 420, 450, 2, 18],
    [466, 706, 570, 440, -2, 18],
  ],
  5: [
    [52, 250, 600, 470, -2, 20],
    [648, 236, 380, 470, 3, 18],
    [44, 700, 330, 440, 2, 18],
    [372, 716, 350, 420, -3, 18],
    [706, 690, 334, 450, 2, 18],
  ],
};

/** For text inside the SVG. Control characters are not allowed in XML at all. */
export function xmlText(value: string): string {
  return value
    .replace(/[\u0000-\u001f\u007f\ufffe\uffff]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const grouped = (n: number) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');

/**
 * The line along the foot: only what there is some of, spread as the board
 * has it, and smaller when six-figure counts would run off the edge.
 */
export function countLine(words: YearPictureWords): {
  scale: number;
  entries: { number: string; label: string; x: number }[];
} {
  const entries = (
    [
      [words.photos, 'photo', 'photos'],
      [words.films, 'film', 'films'],
      [words.albums, 'album', 'albums'],
      [words.people, 'person', 'people'],
    ] as const
  )
    .filter(([n]) => n > 0)
    .map(([n, one, many]) => ({ number: grouped(n), label: n === 1 ? one : many }));
  // Near enough to lay them out: figures are close to one width in this face.
  const natural = entries.map((e) => e.number.length * 38 + 12 + e.label.length * 18);
  const line = WIDTH - 128;
  const gaps = Math.max(0, entries.length - 1);
  const scale = Math.min(1, (line - gaps * 24) / natural.reduce((sum, w) => sum + w, 0));
  const widths = natural.map((w) => w * scale);
  const room = line - widths.reduce((sum, w) => sum + w, 0);
  const gap = gaps > 0 ? Math.min(room / gaps, 90) : 0;
  let x = 64;
  return {
    scale,
    entries: entries.map((entry, i) => {
      const at = { ...entry, x: Math.round(x) };
      x += widths[i] + gap;
      return at;
    }),
  };
}

/**
 * "Marco’s 2026" (board 377): the photographs somebody chose, as prints, over
 * four counts. Drawn here rather than in each app so a phone, a browser and
 * the desktop app share the same picture. Returns a JPEG, 1080 x 1350.
 */
export async function drawYearPicture(words: YearPictureWords, photos: Buffer[]): Promise<Buffer> {
  const layout = LAYOUTS[Math.min(photos.length, 5)];
  if (!layout) throw new Error('A year picture needs at least one photograph');

  const prints = await Promise.all(
    layout.map(async ([x, y, w, h, turn, border], i) => {
      const inner = { width: w - border * 2, height: h - border * 2 };
      const image = await sharp(photos[i], { failOn: 'none' })
        .rotate()
        // Prints are cropped to their shape: keep the part people look at.
        .resize({ ...inner, fit: 'cover', position: sharp.strategy.attention })
        .flatten({ background: GROUND })
        .jpeg({ quality: 92, chromaSubsampling: '4:4:4' })
        .toBuffer();
      const place = `transform="rotate(${turn} ${x + w / 2} ${y + h / 2})"`;
      return `<g ${place}>
        <rect x="${x + 2}" y="${y + 12}" width="${w - 4}" height="${h - 4}" fill="#1E1B18" fill-opacity="0.28" filter="url(#soft)"/>
        <rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#FFFFFF"/>
        <image x="${x + border}" y="${y + border}" width="${inner.width}" height="${inner.height}" xlink:href="data:image/jpeg;base64,${image.toString('base64')}"/>
      </g>`;
    }),
  );

  const title = words.name ? `${words.name}’s 2026` : 'My 2026';
  const size = Math.min(124, Math.floor(800 / (title.length * 0.54)));
  const { scale, entries } = countLine(words);
  const counts = entries
    .map(
      ({ number, label, x }) =>
        `<text x="${x}" y="1266" font-family="${FONT}" fill="${SOFT}" font-size="${(34 * scale).toFixed(1)}" font-weight="500"><tspan fill="${INK}" font-size="${(66 * scale).toFixed(1)}" font-weight="800" letter-spacing="${(-2.4 * scale).toFixed(1)}">${number}</tspan><tspan dx="${Math.round(12 * scale)}">${label}</tspan></text>`,
    )
    .join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">
    <defs><filter id="soft" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="14"/></filter></defs>
    <rect width="${WIDTH}" height="${HEIGHT}" fill="${GROUND}"/>
    <text x="60" y="${124 + Math.round(size * 0.36)}" font-family="${FONT}" font-size="${size}" font-weight="800" letter-spacing="${(-size * 0.04).toFixed(1)}" fill="${INK}">${xmlText(title)}</text>
    <image x="900" y="58" width="132" height="132" xlink:href="data:image/png;base64,${VIRGO_LOGO_PNG}"/>
    ${prints.join('')}
    ${counts}
  </svg>`;
  return sharp(Buffer.from(svg), { unlimited: true })
    .flatten({ background: GROUND })
    .jpeg({ quality: 90, chromaSubsampling: '4:4:4' })
    .toBuffer();
}
