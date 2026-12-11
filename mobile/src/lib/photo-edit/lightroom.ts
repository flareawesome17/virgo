/**
 * Reads Lightroom presets: .xmp files, the older .lrtemplate files, and .zip
 * packs of either, on this computer.
 *
 * Both formats are a list of Camera Raw settings by name (`Exposure2012`,
 * `ToneCurvePV2012`, `ColorGradeMidtoneHue`…). Light, white balance,
 * colour and crop become recipe fields; the later panels keep their Camera
 * Raw names, which the editor draws as they are. A few are kept without
 * being drawn (automatic Upright, a camera profile), and what can't come
 * across at all (masks, spot removal, Adobe's lens profiles) is said in one
 * sentence each, for the import report.
 *
 * The look is close to Lightroom's, not identical: Adobe's maths is not
 * published.
 */

import { crsDrawn } from './crs';
import { isDefaultProfile, nearestLook, profileNote } from './looks';
import { MASK_CONTAINERS, luaCorrections, maskNotes, masksFromLightroom, xmpCorrections, type LrCorrection } from './lightroom-masks';
import {
  PRESET_VERSION,
  crsGroup,
  groupSpec,
  isCrsGroup,
  readPresetSettings,
  type GroupKey,
  type PresetSettings,
} from './presets';
import type { CrsValue, Recipe } from './recipe';
import { unzip, ZipError } from './zip';

export type PresetKind = 'xmp' | 'lrtemplate';

export interface ImportedPreset {
  name: string;
  /** The group the file itself names, if any. */
  fileGroup: string | null;
  /** The file's name, with its folder inside a zip. */
  file: string;
  kind: PresetKind;
  settings: PresetSettings;
  /** Groups the editor draws today. */
  now: GroupKey[];
  /** Groups with settings kept but not drawn yet. */
  later: GroupKey[];
  /** What could not be carried over, one sentence each. */
  notes: string[];
}

export interface ImportFailure {
  file: string;
  message: string;
}

export interface ImportResult {
  presets: ImportedPreset[];
  failures: ImportFailure[];
  /** Read, but left out: the .lrtemplate copies of presets whose .xmp came too. */
  skipped: ImportFailure[];
  /** Where to save them unless the person says otherwise: "Imported · Wedding Pack". */
  suggestedGroup: string;
}

/** Presets one import may bring; the API takes no more in one request. */
export const MAX_IMPORT = 500;
const MAX_FILE_BYTES = 4 * 1024 * 1024;
const MAX_SETTINGS_BYTES = 24_000;

/** What a .xmp or .lrtemplate says, before it is understood. */
export interface ParsedPreset {
  name: string | null;
  group: string | null;
  /** crs:PresetType in an .xmp ("Normal", "Look"…), `type` in an .lrtemplate ("Develop"…). */
  type: string | null;
  settings: Record<string, CrsValue>;
  /** The profile's look, by name, and how strongly. */
  look: { name: string; amount: number | null } | null;
  /** Whether it has masks at all, read or not. */
  masks: boolean;
  /** Its masks, as Lightroom keeps them (lightroom-masks.ts). */
  corrections: LrCorrection[];
  spots: boolean;
}

// ---------------------------------------------------------------- .xmp

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

function decodeXml(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] === '#') {
      const point = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(point) ? String.fromCodePoint(point) : whole;
    }
    return ENTITIES[code.toLowerCase()] ?? whole;
  });
}

function xmpValue(text: string): CrsValue {
  const value = decodeXml(text).trim();
  if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(value)) return Number(value);
  if (value === 'True' || value === 'true') return true;
  if (value === 'False' || value === 'false') return false;
  return value;
}

/** Removes every `<crs:name …/>` or `<crs:name …>…</crs:name>`; says whether there was one. */
function cut(text: string, name: string): { text: string; found: string[] } {
  const found: string[] = [];
  const pattern = new RegExp(`<crs:${name}\\b(?:[^>]*?\\/>|[^>]*>[\\s\\S]*?<\\/crs:${name}>)`, 'g');
  return { text: text.replace(pattern, (block) => (found.push(block), '')), found };
}

const MASK_ELEMENTS = MASK_CONTAINERS;
const SPOT_ELEMENTS = ['RetouchAreas', 'RetouchInfo'];

export function parseXmp(xml: string): ParsedPreset {
  let text = xml;
  const alt = (name: string): string | null => {
    const block = text.match(new RegExp(`<crs:${name}>\\s*<rdf:Alt>([\\s\\S]*?)<\\/rdf:Alt>\\s*<\\/crs:${name}>`));
    if (!block) return null;
    const item =
      block[1].match(/<rdf:li[^>]*xml:lang="x-default"[^>]*>([\s\S]*?)<\/rdf:li>/) ?? block[1].match(/<rdf:li[^>]*>([\s\S]*?)<\/rdf:li>/);
    const value = item ? decodeXml(item[1]).trim() : '';
    return value || null;
  };
  const name = alt('Name');
  const group = alt('Group');

  let look: ParsedPreset['look'] = null;
  const looks = cut(text, 'Look');
  text = looks.text;
  if (looks.found[0]) {
    const block = looks.found[0];
    const lookName = block.match(/\bcrs:Name="([^"]*)"/)?.[1] ?? block.match(/<crs:Name>([^<]*)<\/crs:Name>/)?.[1];
    const amount = block.match(/\bcrs:Amount="([^"]*)"/)?.[1] ?? block.match(/<crs:Amount>([^<]*)<\/crs:Amount>/)?.[1];
    if (lookName) look = { name: decodeXml(lookName).trim(), amount: amount && Number.isFinite(Number(amount)) ? Number(amount) : null };
  }

  let masks = false;
  const corrections: LrCorrection[] = [];
  for (const element of MASK_ELEMENTS) {
    const result = cut(text, element);
    text = result.text;
    masks ||= result.found.length > 0;
    for (const block of result.found) corrections.push(...xmpCorrections(element, block));
  }
  let spots = false;
  for (const element of SPOT_ELEMENTS) {
    const result = cut(text, element);
    text = result.text;
    spots ||= result.found.length > 0;
  }

  const settings: Record<string, CrsValue> = {};
  // Curves: a sequence of "x, y" points.
  text = text.replace(/<crs:(ToneCurve\w*)>\s*<rdf:Seq>([\s\S]*?)<\/rdf:Seq>\s*<\/crs:\1>/g, (_, key: string, items: string) => {
    const points: number[] = [];
    for (const [, item] of items.matchAll(/<rdf:li[^>]*>([^<]*)<\/rdf:li>/g)) {
      const [x, y] = item.split(',').map((part) => Number(part.trim()));
      if (Number.isFinite(x) && Number.isFinite(y)) points.push(x, y);
    }
    if (points.length >= 4) settings[key] = points;
    return '';
  });
  // Anything else made of a list is nothing the editor reads.
  text = text.replace(/<crs:(\w+)>\s*<rdf:(Alt|Bag|Seq)>[\s\S]*?<\/rdf:\2>\s*<\/crs:\1>/g, '');

  for (const [, key, value] of text.matchAll(/\bcrs:(\w+)\s*=\s*"([^"]*)"/g)) settings[key] = xmpValue(value);
  for (const [, key, value] of text.matchAll(/<crs:(\w+)>([^<]*)<\/crs:\1>/g)) settings[key] = xmpValue(value);

  const type = typeof settings.PresetType === 'string' ? settings.PresetType : null;
  return { name, group, type, settings, look, masks, corrections, spots };
}

// ---------------------------------------------------------------- .lrtemplate

type LuaValue = string | number | boolean | null | LuaTable;
interface LuaTable {
  fields: Map<string, LuaValue>;
  items: LuaValue[];
}

class LuaReader {
  private at = 0;
  private readonly text: string;

  constructor(text: string) {
    this.text = text;
  }

  fail(): never {
    throw new Error('This .lrtemplate file can’t be read.');
  }

  private space(): void {
    const { text } = this;
    for (;;) {
      while (this.at < text.length && /\s/.test(text[this.at])) this.at++;
      if (text.startsWith('--', this.at)) {
        const long = text.slice(this.at + 2).match(/^\[(=*)\[/);
        if (long) {
          const close = text.indexOf(`]${long[1]}]`, this.at);
          this.at = close < 0 ? text.length : close + long[1].length + 2;
        } else {
          const line = text.indexOf('\n', this.at);
          this.at = line < 0 ? text.length : line + 1;
        }
        continue;
      }
      return;
    }
  }

  private name(): string | null {
    this.space();
    const match = this.text.slice(this.at).match(/^[A-Za-z_][A-Za-z0-9_]*/);
    if (!match) return null;
    this.at += match[0].length;
    return match[0];
  }

  /** Moves past `s =` (or `return`) to the table that follows. */
  start(): LuaTable {
    this.space();
    const head = this.text.slice(this.at).match(/^(?:local\s+)?[A-Za-z_]\w*\s*=|^return\b/);
    if (head) this.at += head[0].length;
    const value = this.value();
    if (!value || typeof value !== 'object') this.fail();
    return value;
  }

  private string(): string {
    const { text } = this;
    const quote = text[this.at];
    if (quote === '[') {
      const open = text.slice(this.at).match(/^\[(=*)\[/);
      if (!open) this.fail();
      const close = text.indexOf(`]${open[1]}]`, this.at + open[0].length);
      if (close < 0) this.fail();
      const value = text.slice(this.at + open[0].length, close).replace(/^\r?\n/, '');
      this.at = close + open[1].length + 2;
      return value;
    }
    this.at++;
    let out = '';
    while (this.at < text.length && text[this.at] !== quote) {
      const char = text[this.at++];
      if (char !== '\\') {
        out += char;
        continue;
      }
      const next = text[this.at++];
      const escapes: Record<string, string> = { n: '\n', t: '\t', r: '\r', a: '\x07', b: '\b', f: '\f', v: '\v' };
      if (next in escapes) out += escapes[next];
      else if (/\d/.test(next)) {
        const digits = text.slice(this.at - 1).match(/^\d{1,3}/)![0];
        this.at += digits.length - 1;
        out += String.fromCharCode(Number(digits));
      } else if (next === '\n') out += '\n';
      else out += next;
    }
    if (text[this.at] !== quote) this.fail();
    this.at++;
    return out;
  }

  private value(): LuaValue {
    this.space();
    const { text } = this;
    const char = text[this.at];
    if (char === '{') return this.table();
    if (char === '"' || char === "'" || (char === '[' && /^\[=*\[/.test(text.slice(this.at)))) return this.string();
    const number = text.slice(this.at).match(/^-?(0x[0-9a-f]+|\d+\.?\d*(e[+-]?\d+)?|\.\d+(e[+-]?\d+)?)/i);
    if (number) {
      this.at += number[0].length;
      return Number(number[0]);
    }
    const word = this.name();
    if (word === 'true') return true;
    if (word === 'false') return false;
    if (word === 'nil') return null;
    if (word) {
      // A call with one string, as Lightroom writes titles: ZSTR "…".
      this.space();
      if (text[this.at] === '"' || text[this.at] === "'" || text[this.at] === '[') return this.string();
      if (text[this.at] === '(') {
        this.at++;
        const inner = this.value();
        this.space();
        if (text[this.at] === ')') this.at++;
        return inner;
      }
      return null;
    }
    return this.fail();
  }

  private table(): LuaTable {
    const table: LuaTable = { fields: new Map(), items: [] };
    this.at++;
    for (;;) {
      this.space();
      const char = this.text[this.at];
      if (char === undefined) this.fail();
      if (char === '}') {
        this.at++;
        return table;
      }
      if (char === ',' || char === ';') {
        this.at++;
        continue;
      }
      if (char === '[' && !/^\[=*\[/.test(this.text.slice(this.at))) {
        this.at++;
        const key = this.value();
        this.space();
        if (this.text[this.at] !== ']') this.fail();
        this.at++;
        this.expect('=');
        const value = this.value();
        if (typeof key === 'string') table.fields.set(key, value);
        else if (typeof key === 'number') table.items[key - 1] = value;
        continue;
      }
      const mark = this.at;
      const key = this.name();
      if (key) {
        this.space();
        if (this.text[this.at] === '=' && this.text[this.at + 1] !== '=') {
          this.at++;
          table.fields.set(key, this.value());
          continue;
        }
        this.at = mark;
      }
      table.items.push(this.value());
    }
  }

  private expect(char: string): void {
    this.space();
    if (this.text[this.at] !== char) this.fail();
    this.at++;
  }
}

function luaField(table: LuaValue | undefined, ...path: string[]): LuaValue | undefined {
  let at: LuaValue | undefined = table;
  for (const key of path) {
    if (!at || typeof at !== 'object') return undefined;
    at = at.fields.get(key);
  }
  return at;
}

/** "$$$/AgDevelop/Presets/Golden01=Golden 01" → "Golden 01". */
function lightroomString(value: LuaValue | undefined): string | null {
  if (typeof value !== 'string') return null;
  const text = value.startsWith('$$$') && value.includes('=') ? value.slice(value.indexOf('=') + 1) : value;
  return text.trim() || null;
}

export function parseLrTemplate(text: string): ParsedPreset {
  const root = new LuaReader(text.replace(/^﻿/, '')).start();
  const name = lightroomString(luaField(root, 'title')) ?? lightroomString(luaField(root, 'internalName'));
  const type = lightroomString(luaField(root, 'type'));
  const table = luaField(root, 'value', 'settings');
  const settings: Record<string, CrsValue> = {};
  let masks = false;
  const corrections: LrCorrection[] = [];
  let spots = false;
  if (table && typeof table === 'object') {
    for (const [key, value] of table.fields) {
      if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'string') {
        settings[key] = value;
      } else if (value && typeof value === 'object') {
        if (MASK_ELEMENTS.includes(key)) {
          masks ||= value.items.length > 0;
          corrections.push(...luaCorrections(key, value));
        }
        else if (SPOT_ELEMENTS.includes(key)) spots ||= value.items.length > 0;
        else if (value.fields.size === 0 && value.items.every((item) => typeof item === 'number')) {
          settings[key] = value.items as number[];
        }
      }
    }
  }
  return { name, group: null, type, settings, look: null, masks, corrections, spots };
}

// ---------------------------------------------------------------- understanding it

/** White balance names, as Lightroom shows them, at the kelvin it uses. */
const NAMED_KELVIN: Record<string, number> = {
  Daylight: 5500,
  Cloudy: 6500,
  Shade: 7500,
  Tungsten: 2850,
  Fluorescent: 3800,
  Flash: 5500,
};

/**
 * A raw photo's white balance in kelvin, as the editor's Temp slider.
 *
 * Kelvin only means something against the camera's own reading of the light,
 * which a preset can't carry; this reads it as a shift from daylight (5500 K),
 * by the mired difference, so 3200 K comes out cool and 7500 K warm.
 */
export function kelvinToTemp(kelvin: number): number {
  const shift = 1e6 / 5500 - 1e6 / Math.max(2000, Math.min(50000, kelvin));
  return Math.max(-100, Math.min(100, Math.round(shift * 0.855)));
}

const LIGHT_2012: [string, keyof Recipe][] = [
  ['Exposure2012', 'exposure'],
  ['Contrast2012', 'contrast'],
  ['Highlights2012', 'highlights'],
  ['Shadows2012', 'shadows'],
  ['Whites2012', 'whites'],
  ['Blacks2012', 'blacks'],
];
const OLD_PROCESS = ['Brightness', 'FillLight', 'HighlightRecovery', 'Contrast', 'Shadows'];
/** Profile names that are the photo's own colour, nothing to read. */
const PLAIN_PROFILES = new Set(['Adobe Standard', 'Adobe Color', 'Embedded', 'Camera Standard']);

/**
 * A parsed preset as the editor uses it, with what it changes and what it
 * leaves out; or why it can't be used at all.
 */
export function fromCameraRaw(parsed: ParsedPreset, file: string, kind: PresetKind): ImportedPreset | ImportFailure {
  if (kind === 'xmp' && parsed.type && parsed.type !== 'Normal') {
    return {
      file,
      message:
        parsed.type === 'Look'
          ? 'This is a profile, not a preset. Profiles are Adobe’s own and can’t be imported.'
          : `This is a ${parsed.type.toLowerCase()} preset, not an edit.`,
    };
  }
  if (kind === 'lrtemplate' && parsed.type && parsed.type !== 'Develop') {
    return { file, message: `This is a Lightroom ${parsed.type} preset, not an edit.` };
  }
  const s = parsed.settings;
  const number = (key: string): number | undefined => (typeof s[key] === 'number' ? (s[key] as number) : undefined);
  const values: Record<string, unknown> = {};
  const crs: Record<string, CrsValue> = {};
  const groups = new Set<GroupKey>();
  const notes: string[] = [];

  // Light.
  let light = false;
  for (const [key, field] of LIGHT_2012) {
    const value = number(key);
    if (value === undefined) continue;
    values[field] = value;
    light = true;
  }
  if (!light && number('Exposure') !== undefined) {
    values.exposure = number('Exposure');
    light = true;
  }
  if (light) groups.add('light');
  if (!s.Exposure2012 && OLD_PROCESS.some((key) => number(key) !== undefined)) {
    notes.push('Made for Lightroom 3 or older. Only its exposure and colour come across.');
  }

  // White balance.
  const balance = typeof s.WhiteBalance === 'string' ? s.WhiteBalance : null;
  if (number('IncrementalTemperature') !== undefined || number('IncrementalTint') !== undefined) {
    values.temp = number('IncrementalTemperature') ?? 0;
    values.tint = number('IncrementalTint') ?? 0;
    groups.add('whiteBalance');
  } else if (balance && balance !== 'As Shot' && balance !== 'Auto') {
    const kelvin = number('Temperature') ?? NAMED_KELVIN[balance];
    if (kelvin) {
      values.temp = kelvinToTemp(kelvin);
      values.tint = Math.max(-100, Math.min(100, Math.round((number('Tint') ?? 0) / 1.5)));
      groups.add('whiteBalance');
      notes.push(`Its white balance (${Math.round(kelvin).toLocaleString('en-US')} K) is for raw photos; here it is a warmer or cooler shift instead.`);
    }
  } else if (balance === 'Auto') {
    notes.push('Uses Auto white balance, which is left out. Set it by hand with Temp and Tint.');
  }

  // Colour.
  if (number('Vibrance') !== undefined) values.vibrance = number('Vibrance');
  if (number('Saturation') !== undefined) values.saturation = number('Saturation');
  if (typeof s.ConvertToGrayscale === 'boolean') values.mono = s.ConvertToGrayscale;
  if ('vibrance' in values || 'saturation' in values || 'mono' in values) groups.add('colour');

  // Crop, when the preset carries one.
  if (s.HasCrop === true) {
    const [left, top, right, bottom] = ['CropLeft', 'CropTop', 'CropRight', 'CropBottom'].map(number);
    if (left !== undefined && top !== undefined && right !== undefined && bottom !== undefined && right > left && bottom > top) {
      values.crop = { x: left, y: top, w: right - left, h: bottom - top };
      values.aspect = 'free';
      values.angle = number('CropAngle') ?? 0;
      groups.add('crop');
    }
  }

  // The later panels, by their Camera Raw names.
  let lensProfile = false;
  for (const [key, value] of Object.entries(s)) {
    if (/^LensProfile/.test(key)) {
      // "Turn lens corrections on, this much": each photo then finds its own
      // lens. The preset's one lens (name, file, digest) is left behind.
      if (key === 'LensProfileEnable') {
        lensProfile = value === true || value === 1 || value === '1';
        if (lensProfile) {
          crs.LensProfileEnable = 1;
          groups.add('optics');
        }
      } else if (key === 'LensProfileDistortionScale' || key === 'LensProfileVignettingScale') {
        crs[key] = value;
      }
      continue;
    }
    const group = crsGroup(key);
    // The profile is read below, by name.
    if (!group || !isCrsGroup(group) || group === 'profile') continue;
    crs[key] = value;
    groups.add(group);
  }
  if (!lensProfile) {
    delete crs.LensProfileDistortionScale;
    delete crs.LensProfileVignettingScale;
  }
  if (typeof s.PerspectiveUpright === 'number' && s.PerspectiveUpright > 0) {
    notes.push('Uses automatic Upright, which is kept but not drawn yet. Its other perspective settings are.');
  }

  // Lightroom's own defaults stay unset here, so the photo takes its own:
  // Virgo Standard on a RAW, nothing on a JPEG. Any other is drawn with the
  // nearest of Virgo's looks (looks.ts).
  const profile = parsed.look?.name ?? (typeof s.CameraProfile === 'string' ? s.CameraProfile : null);
  if (profile && !PLAIN_PROFILES.has(profile) && !isDefaultProfile(profile)) {
    crs.CameraProfile = nearestLook(profile).look.name;
    if (parsed.look?.amount != null) crs.LookAmount = parsed.look.amount;
    groups.add('profile');
    const note = profileNote(profile);
    if (note) notes.push(note);
  }
  if (parsed.masks) {
    const read = masksFromLightroom(parsed.corrections);
    if (read.masks.length) {
      values.masks = read.masks;
      groups.add('masks');
    }
    notes.push(...maskNotes(read));
  }
  if (parsed.spots) notes.push('Its spot removal is left out: spots only fit the photo they were made on.');

  if (groups.size === 0) {
    return {
      file,
      message: parsed.masks ? 'It only has masks, and none of them can be read here.' : 'There are no edit settings in this file.',
    };
  }
  const settings = readPresetSettings({ v: PRESET_VERSION, groups: [...groups], values, crs });
  if (JSON.stringify(settings).length > MAX_SETTINGS_BYTES) {
    return { file, message: 'This preset is too large to keep.' };
  }
  const base = file.split('/').pop() ?? file;
  return {
    name: (parsed.name ?? base.replace(/\.(xmp|lrtemplate)$/i, '')).slice(0, 120),
    fileGroup: parsed.group,
    file,
    kind,
    settings,
    ...splitDrawn(settings),
    notes,
  };
}

/** Which of a preset's groups the editor draws, and which it only keeps (some or all). */
function splitDrawn(settings: PresetSettings): { now: GroupKey[]; later: GroupKey[] } {
  const now: GroupKey[] = [];
  const later: GroupKey[] = [];
  for (const key of settings.groups) {
    const spec = groupSpec(key);
    if (!isCrsGroup(key)) {
      (spec.drawn ? now : later).push(key);
      continue;
    }
    const names = Object.keys(settings.crs).filter((name) => crsGroup(name) === key);
    if (spec.drawn && (names.length === 0 || names.some(crsDrawn))) now.push(key);
    if (!spec.drawn || names.some((name) => !crsDrawn(name))) later.push(key);
  }
  return { now, later };
}

// ---------------------------------------------------------------- files

const PRESET_FILE = /\.(xmp|lrtemplate)$/i;

function isJunk(path: string): boolean {
  const base = path.split('/').pop() ?? path;
  return path.includes('__MACOSX/') || base.startsWith('._') || base.startsWith('.');
}

function readOne(name: string, bytes: Uint8Array): ImportedPreset | ImportFailure {
  if (bytes.byteLength > MAX_FILE_BYTES) return { file: name, message: 'This file is too large to be a preset.' };
  const text = new TextDecoder('utf-8').decode(bytes);
  const kind: PresetKind = /\.lrtemplate$/i.test(name) ? 'lrtemplate' : 'xmp';
  try {
    const parsed = kind === 'xmp' ? parseXmp(text) : parseLrTemplate(text);
    return fromCameraRaw(parsed, name, kind);
  } catch (err) {
    return { file: name, message: err instanceof Error ? err.message : 'This file can’t be read.' };
  }
}

/**
 * Every preset in the files the person dropped or chose: loose .xmp and
 * .lrtemplate files, and .zip packs of them (a zip inside a zip too, once).
 */
export async function readPresetFiles(files: readonly { name: string; bytes: Uint8Array }[]): Promise<ImportResult> {
  const presets: ImportedPreset[] = [];
  const failures: ImportFailure[] = [];
  const zips: string[] = [];

  const take = (name: string, bytes: Uint8Array) => {
    const result = readOne(name, bytes);
    if ('message' in result) failures.push(result);
    else if (presets.length >= MAX_IMPORT) failures.push({ file: name, message: `Import up to ${MAX_IMPORT} presets at a time.` });
    else presets.push(result);
  };

  const openZip = async (name: string, bytes: Uint8Array, depth: number) => {
    let entries;
    try {
      entries = await unzip(bytes, { wanted: (path) => !isJunk(path) && (PRESET_FILE.test(path) || (depth === 0 && /\.zip$/i.test(path))) });
    } catch (err) {
      failures.push({ file: name, message: err instanceof ZipError ? err.message : 'This zip can’t be read.' });
      return;
    }
    if (entries.length === 0) failures.push({ file: name, message: 'There are no .xmp or .lrtemplate presets in this zip.' });
    entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    for (const entry of entries) {
      if (/\.zip$/i.test(entry.name)) await openZip(`${name}/${entry.name}`, entry.bytes, depth + 1);
      else take(entry.name, entry.bytes);
    }
  };

  for (const file of files) {
    if (/\.zip$/i.test(file.name)) {
      zips.push(file.name);
      await openZip(file.name, file.bytes, 0);
    } else if (PRESET_FILE.test(file.name)) {
      take(file.name, file.bytes);
    } else {
      failures.push({ file: file.name, message: 'Not a preset: choose .xmp, .lrtemplate or .zip files.' });
    }
  }

  // Packs often carry each preset twice: the old .lrtemplate and the .xmp
  // Lightroom makes from it. Both would land side by side under one name, so
  // the .xmp, the newer of the two, is the one kept.
  const folder = (file: string) => file.slice(0, file.lastIndexOf('/') + 1).toLowerCase();
  const stem = (file: string) => folder(file) + (file.split('/').pop() ?? file).replace(PRESET_FILE, '').toLowerCase();
  const titled = (preset: ImportedPreset) => folder(preset.file) + preset.name.trim().toLowerCase();
  const xmps = presets.filter((preset) => preset.kind === 'xmp');
  const xmpStems = new Set(xmps.map((preset) => stem(preset.file)));
  const xmpTitles = new Set(xmps.map(titled));
  const skipped: ImportFailure[] = [];
  const kept = presets.filter((preset) => {
    if (preset.kind !== 'lrtemplate' || !(xmpStems.has(stem(preset.file)) || xmpTitles.has(titled(preset)))) return true;
    skipped.push({ file: preset.file, message: 'The .xmp of this preset came too, and is the one imported.' });
    return false;
  });
  presets.splice(0, presets.length, ...kept);

  const named = new Set(presets.map((preset) => preset.fileGroup).filter(Boolean));
  const label =
    zips.length === 1 && files.length === 1
      ? zips[0].replace(/\.zip$/i, '')
      : named.size === 1 && presets.every((preset) => preset.fileGroup)
        ? [...named][0]!
        : null;
  return { presets, failures, skipped, suggestedGroup: label ? `Imported · ${label}`.slice(0, 120) : 'Imported' };
}
