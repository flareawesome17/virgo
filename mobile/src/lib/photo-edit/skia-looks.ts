/**
 * Profiles (looks.ts) as the phone's shader draws them (skia-shader.ts).
 *
 * The phone edits JPEGs only, so a profile there is a look's S curve on
 * brightness and its colour table, as the computer's engine draws them for a
 * photo that is not a RAW (web/src/lib/photo-edit/engine.ts). Camera Matching
 * and profiles people bring are the desktop app's and draw nothing here, as
 * they draw nothing on a JPEG there.
 *
 * SkSL has no 3D textures and the phone's pictures are 8-bit, so the table is
 * a 2D picture: hue across (with the first hue again at the end, so linear
 * filtering wraps round), and saturation down, one block of rows per value.
 * The shader filters across hue and saturation and mixes the two values
 * itself. Each entry is stored about "no change" at 128: the looks change
 * little, so 8 bits a value are fine steps (TURN_RANGE / 127 degrees, GAIN_RANGE / 127 of a gain).
 */
import { LOOK_TABLE, lookAmount, lookFor, lookTable, lookTone, type LookId } from './looks';
import type { CrsSettings } from './recipe';

/** Largest hue turn the picture holds, in degrees either way. */
export const TURN_RANGE = 8;
/** Largest change of a saturation or value gain it holds, either way of 1. */
export const GAIN_RANGE = 0.5;

/** The table picture's size: hue + 1 across, saturation × value down. */
export const TABLE_WIDTH = LOOK_TABLE.hue + 1;
export const TABLE_HEIGHT = LOOK_TABLE.saturation * LOOK_TABLE.value;

const encode = (v: number, range: number) => Math.round(128 + Math.max(-1, Math.min(1, v / range)) * 127);
/** An entry back from its byte (0–255), as the shader reads it. */
export const decodeTurn = (byte: number) => ((byte - 128) / 127) * TURN_RANGE;
export const decodeGain = (byte: number) => 1 + ((byte - 128) / 127) * GAIN_RANGE;

/** What a recipe's profile asks of the shader. */
export interface PhoneLook {
  /** Which look: the table is made again only for another one. */
  id: LookId | null;
  /** uLookTone: on, then p, g, w. */
  tone: [number, number, number, number];
  /** uLook: Amount, and whether there is a table. */
  look: [number, number];
  /** The table picture as RGBA bytes, TABLE_WIDTH × TABLE_HEIGHT, or null. */
  table: Uint8Array | null;
}

const NONE: PhoneLook = { id: null, tone: [0, 1, 1, 1], look: [0, 0], table: null };

/** The look's colour table as the phone's picture. */
export function tablePicture(table: Float32Array): Uint8Array {
  const { hue: H, saturation: S, value: V } = LOOK_TABLE;
  const out = new Uint8Array(TABLE_WIDTH * TABLE_HEIGHT * 4);
  for (let v = 0; v < V; v++) {
    for (let s = 0; s < S; s++) {
      for (let x = 0; x < TABLE_WIDTH; x++) {
        const h = x % H;
        const from = ((v * S + s) * H + h) * 4;
        const to = ((v * S + s) * TABLE_WIDTH + x) * 4;
        out[to] = encode(table[from], TURN_RANGE);
        out[to + 1] = encode(table[from + 1] - 1, GAIN_RANGE);
        out[to + 2] = encode(table[from + 2] - 1, GAIN_RANGE);
        out[to + 3] = 255;
      }
    }
  }
  return out;
}

/**
 * The profile a recipe draws on the phone. A photo here is never a RAW: no
 * profile named is none, Camera Matching is none, and a name Virgo doesn't
 * know is the look nearest it, applied gently (looks.ts, lookTone).
 */
export function phoneLook(crs: CrsSettings): PhoneLook {
  const look = lookFor(crs, false);
  if (!look || look.id === 'camera' || look.id === 'user') return NONE;
  const amount = lookAmount(crs);
  if (amount <= 0) return NONE;
  const tone = lookTone(look, false, 1);
  let table = pictures.get(look.id);
  if (table === undefined) {
    const made = lookTable(look);
    table = made ? tablePicture(made) : null;
    pictures.set(look.id, table);
  }
  return {
    id: look.id,
    tone: [tone.on ? 1 : 0, tone.p, tone.g, tone.w],
    look: [amount, table ? 1 : 0],
    table,
  };
}

/** Each look's picture, made once: a draw asks on every frame of a drag. */
const pictures = new Map<LookId, Uint8Array | null>();
