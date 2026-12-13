/**
 * Lightroom's masks, read into Virgo's (masks.ts), for presets and sidecars
 * imported from Lightroom and Camera Raw.
 *
 * Read: linear and radial gradients, Select Subject and Select Sky (and the
 * subject turned around, Virgo's Background), and luminance ranges, added,
 * taken away or kept where they meet as Lightroom combines them, with the
 * mask sliders Virgo has. Left out, and said so: brushes, colour and depth
 * ranges, people and object selections, and a combination Virgo's masks
 * can't make (a gradient kept only where another part is, say).
 *
 * How Lightroom keeps them, as observed (Adobe publishes no description):
 * - Corrections sit in MaskGroupBasedCorrections (Lightroom 11 and later) or,
 *   older, Gradient-, CircularGradient- and PaintBasedCorrections. Each one is
 *   a mask: its Local sliders, CorrectionAmount, CorrectionActive, and its
 *   parts in CorrectionMasks.
 * - Sliders are kept as -1…1 for -100…100; LocalExposure2012 as a quarter of
 *   its stops (0.5 is +2).
 * - A part's MaskBlendMode: 0 adds, 1 takes away, 2 keeps where they meet;
 *   MaskInverted turns it around.
 * - Coordinates are 0–1 of the photo across and down, y down, before crops,
 *   as Virgo keeps them. A gradient is full at Full and nothing at Zero. A
 *   radial is the box Top/Left/Bottom/Right turned by Angle (degrees), soft
 *   by Feather; it acts inside, except in the older radial filter, which
 *   acts outside unless Flipped.
 */

import { LOCAL_SLIDERS, MAX_MASKS, MAX_PARTS, PART_NAMES, newId, type LocalAdjust, type LocalKey, type Mask, type MaskColour, type MaskPart, type PartMode } from './masks';

/** A value as either file kind keeps it, read into plain data. */
export type LrValue = string | number | boolean | null | LrValue[] | { [key: string]: LrValue };
type LrObject = { [key: string]: LrValue };

/** One correction, and the element it came from. */
export interface LrCorrection {
  from: string;
  data: LrObject;
}

export const MASK_CONTAINERS = ['MaskGroupBasedCorrections', 'GradientBasedCorrections', 'CircularGradientBasedCorrections', 'PaintBasedCorrections'];

/** Lightroom's mask sliders that Virgo's masks have, and how each is kept. */
const LOCALS: [string, LocalKey, number][] = [
  ['LocalExposure2012', 'exposure', 4],
  ['LocalContrast2012', 'contrast', 100],
  ['LocalHighlights2012', 'highlights', 100],
  ['LocalShadows2012', 'shadows', 100],
  ['LocalWhites2012', 'whites', 100],
  ['LocalBlacks2012', 'blacks', 100],
  ['LocalTemperature', 'temp', 100],
  ['LocalTint', 'tint', 100],
  ['LocalSaturation', 'saturation', 100],
  // Lightroom's mask Hue: ±1 for its slider's ±100 (as others read it; Adobe publishes no description).
  ['LocalHue', 'hue', 100],
  ['LocalTexture', 'texture', 100],
  ['LocalClarity2012', 'clarity', 100],
  ['LocalDehaze', 'dehaze', 100],
  ['LocalSharpness', 'sharpness', 100],
  ['LocalLuminanceNoise', 'noise', 100],
];
/** Lightroom's mask Color swatch: its hue in degrees and its saturation (0–1, or 0–100 in some files). */
const SWATCH = ['LocalToningHue', 'LocalToningSaturation'];
const READ_LOCALS = new Set([...LOCALS.map(([name]) => name), ...SWATCH]);

/** The Color swatch as a mask's colour, at `amount` (Lightroom's CorrectionAmount past 1). */
function swatchFrom(data: Record<string, LrValue>, amount: number): MaskColour | undefined {
  const sat = number(data.LocalToningSaturation) ?? 0;
  if (sat <= 0) return undefined;
  const percent = clamp((sat <= 1 ? sat * 100 : sat) * Math.max(1, amount), 0, 100);
  const hue = (((number(data.LocalToningHue) ?? 0) % 360) + 360) % 360;
  return Math.round(percent) ? { SwatchHue: Math.round(hue) % 360, SwatchSat: Math.round(percent) } : undefined;
}
/** Process 2010's sliders, which the 2012 ones above replace. */
const OLD_LOCALS = new Set(['LocalExposure', 'LocalContrast', 'LocalClarity', 'LocalBrightness', 'LocalToningLuminance']);

// ---------------------------------------------------------------- reading the files

interface XmlNode {
  name: string;
  attrs: [string, string][];
  children: XmlNode[];
  text: string;
}

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

function decode(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] === '#') {
      const point = code[1] === 'x' || code[1] === 'X' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(point) ? String.fromCodePoint(point) : whole;
    }
    return ENTITIES[code.toLowerCase()] ?? whole;
  });
}

function scalar(text: string): LrValue {
  const value = decode(text).trim();
  if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(value)) return Number(value);
  if (value === 'True' || value === 'true') return true;
  if (value === 'False' || value === 'false') return false;
  return value;
}

/** The elements of a piece of XMP, as a tree. Forgiving: an unclosed element closes with its parent. */
function parseXml(source: string): XmlNode {
  const root: XmlNode = { name: '', attrs: [], children: [], text: '' };
  const stack = [root];
  const pattern = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<(\/?)([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  for (const [, closing, name, attrText, selfClosing, text] of source.matchAll(pattern)) {
    const top = stack[stack.length - 1];
    if (text !== undefined) {
      top.text += text;
      continue;
    }
    if (!name) continue;
    if (closing) {
      const at = stack.map((node) => node.name).lastIndexOf(name);
      if (at > 0) stack.length = at;
      continue;
    }
    const attrs: [string, string][] = [];
    for (const [, key, double, single] of (attrText ?? '').matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs.push([key, double ?? single ?? '']);
    const node: XmlNode = { name, attrs, children: [], text: '' };
    top.children.push(node);
    if (!selfClosing) stack.push(node);
  }
  return root;
}

const local = (name: string) => name.slice(name.indexOf(':') + 1);

/** An element as plain data: a list for rdf:Seq and rdf:Bag, an object for a description, else its text. */
function plainXml(node: XmlNode): LrValue {
  const list = node.children.find((child) => child.name === 'rdf:Seq' || child.name === 'rdf:Bag');
  if (list) return list.children.filter((child) => child.name === 'rdf:li').map(plainXml);
  const fields = node.attrs.filter(([key]) => !key.startsWith('xmlns') && !key.startsWith('rdf:') && !key.startsWith('xml:'));
  const elements = node.children.filter((child) => child.name !== 'rdf:Description');
  const description = node.children.find((child) => child.name === 'rdf:Description');
  if (!fields.length && !elements.length && !description) return scalar(node.text);
  const out: LrObject = {};
  if (description) Object.assign(out, plainXml(description));
  for (const [key, value] of fields) out[local(key)] = scalar(value);
  for (const child of elements) out[local(child.name)] = plainXml(child);
  return out;
}

const isObject = (value: LrValue | undefined): value is LrObject => !!value && typeof value === 'object' && !Array.isArray(value);

/** The corrections in one mask element of an .xmp (`<crs:MaskGroupBasedCorrections>…`). */
export function xmpCorrections(from: string, block: string): LrCorrection[] {
  const element = parseXml(block).children[0];
  if (!element) return [];
  const value = plainXml(element);
  return (Array.isArray(value) ? value : []).filter(isObject).map((data) => ({ from, data }));
}

/** An .lrtemplate's table as plain data: a list when it has only items. */
export function plainLua(value: unknown): LrValue {
  if (value === null) return null;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value;
  if (!value || typeof value !== 'object') return null;
  const table = value as { fields: Map<string, unknown>; items: unknown[] };
  if (table.fields.size === 0) return table.items.map(plainLua);
  const out: LrObject = {};
  for (const [key, field] of table.fields) out[key] = plainLua(field);
  return out;
}

/** The corrections in one mask table of an .lrtemplate. */
export function luaCorrections(from: string, table: unknown): LrCorrection[] {
  const value = plainLua(table);
  return (Array.isArray(value) ? value : []).filter(isObject).map((data) => ({ from, data }));
}

// ---------------------------------------------------------------- understanding them

const number = (value: LrValue | undefined): number | undefined => (typeof value === 'number' && Number.isFinite(value) ? value : undefined);
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const round = (v: number, places = 4) => Number(v.toFixed(places));

/** Why a mask was left out, as the note lists it. */
type Reason = 'brushes' | 'colour ranges' | 'depth ranges' | 'people and object selections' | 'combined' | 'too many';

type Read = { part: MaskPart; inverted: boolean; blend: PartMode } | { trim: true } | { reason: Reason };

function rangePart(range: LrObject, blend: PartMode): Read {
  const type = number(range.Type);
  if (type === 1) return { reason: 'colour ranges' };
  if (type === 3) return { reason: 'depth ranges' };
  if (type !== 2) return { reason: 'combined' };
  const raw = range.LumRange;
  const values = (Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[\s,]+/) : []).map(Number).filter(Number.isFinite);
  if (values.length < 4) return { reason: 'combined' };
  const [a, b, c, d] = values.map((v) => clamp(v, 0, 1));
  // Virgo's band fades over 0.01 + smooth × 0.3 past each end (masks.ts maskUniforms).
  const falloff = (Math.max(0, b - a) + Math.max(0, d - c)) / 2;
  const smooth = Math.round(clamp(((falloff - 0.01) / 0.3) * 100, 0, 100));
  return { part: { id: newId(), kind: 'brightness', mode: blend, lo: Math.round(b * 100), hi: Math.round(c * 100), smooth }, inverted: range.Invert === true, blend };
}

function readPart(component: LrObject, from: string): Read | null {
  if (component.MaskActive === false) return null;
  const what = typeof component.What === 'string' ? component.What : '';
  const mode = number(component.MaskBlendMode) ?? 0;
  const blend: PartMode = mode === 1 ? 'subtract' : mode === 2 ? 'intersect' : 'add';
  const inverted = component.MaskInverted === true;
  if (what === 'Mask/Gradient') {
    const [zx, zy, fx, fy] = ['ZeroX', 'ZeroY', 'FullX', 'FullY'].map((key) => number(component[key]));
    if (zx === undefined || zy === undefined || fx === undefined || fy === undefined) return { reason: 'combined' };
    return { part: { id: newId(), kind: 'linear', mode: 'add', x0: round(fx), y0: round(fy), x1: round(zx), y1: round(zy) }, inverted, blend };
  }
  if (what === 'Mask/CircularGradient') {
    const [top, left, bottom, right] = ['Top', 'Left', 'Bottom', 'Right'].map((key) => number(component[key]));
    if (top === undefined || left === undefined || bottom === undefined || right === undefined) return { reason: 'combined' };
    // The older radial filter acts outside the ellipse unless it is Flipped.
    const outside = from === 'CircularGradientBasedCorrections' ? component.Flipped !== true : inverted;
    const legacy = component.Version === undefined;
    const feather = clamp((number(component.Feather) ?? 50) * (legacy ? 0.5 : 1), 0, 100);
    let angle = (((number(component.Angle) ?? 0) * Math.PI) / 180) % (2 * Math.PI);
    if (angle > Math.PI) angle -= 2 * Math.PI;
    if (angle < -Math.PI) angle += 2 * Math.PI;
    return {
      part: {
        id: newId(),
        kind: 'radial',
        mode: 'add',
        cx: round((left + right) / 2),
        cy: round((top + bottom) / 2),
        rx: round(clamp(Math.abs(right - left) / 2, 0.002, 2)),
        ry: round(clamp(Math.abs(bottom - top) / 2, 0.002, 2)),
        angle: round(angle),
        feather: Math.round(feather),
        frame: true,
      },
      inverted: outside,
      blend,
    };
  }
  if (what === 'Mask/Image') {
    const type = number(component.MaskSubType);
    if (type === 1) return { part: { id: newId(), kind: inverted ? 'background' : 'subject', mode: 'add' }, inverted: false, blend };
    if (type === 2 && !inverted) return { part: { id: newId(), kind: 'sky', mode: 'add' }, inverted: false, blend };
    return { reason: type === 2 ? 'combined' : 'people and object selections' };
  }
  if (what === 'Mask/RangeMask') {
    const range = component.CorrectionRangeMask;
    return isObject(range) ? rangePart(range, blend) : { reason: 'combined' };
  }
  if (what === 'Mask/Paint' || what === 'Mask/Aggregate' || what === 'Mask/Brush') {
    // A brush that only rubs out part of a gradient: the gradient is kept
    // whole, so it reaches a little further than it did.
    const erases = number(component.MaskValue) === 0 || blend === 'subtract';
    return erases ? { trim: true } : { reason: 'brushes' };
  }
  return { reason: 'combined' };
}

/** A part's place in Virgo's mask, Lightroom's blend and turning-around together; null when Virgo's masks can't do it. */
function placed(read: { part: MaskPart; inverted: boolean; blend: PartMode }): MaskPart | null {
  const range = read.part.kind === 'brightness';
  if (range) return read.inverted ? null : { ...read.part, mode: read.blend };
  // Shapes and found parts add or take away; "keep only where it meets" is for ranges.
  if (!read.inverted) return read.blend === 'intersect' ? null : { ...read.part, mode: read.blend };
  // Keeping only where a turned-around shape is, is taking the shape away.
  return read.blend === 'intersect' ? { ...read.part, mode: 'subtract' } : null;
}

export interface LrMasks {
  masks: Mask[];
  /** Corrections that do something; what the note counts. */
  total: number;
  left: number;
  reasons: Reason[];
  /** A brush rubbing out part of a kept mask was left behind. */
  trimmed: boolean;
  /** A kept mask uses a slider Virgo's masks don't have. */
  extras: boolean;
}

/** Lightroom's corrections as Virgo masks, and what could not come across. */
export function masksFromLightroom(corrections: readonly LrCorrection[]): LrMasks {
  const out: LrMasks = { masks: [], total: 0, left: 0, reasons: [], trimmed: false, extras: false };
  const reasons = new Set<Reason>();
  for (const { from, data } of corrections) {
    const amount = clamp(number(data.CorrectionAmount) ?? 1, 0, 2);
    const adjust: LocalAdjust = {};
    for (const [name, key, scale] of LOCALS) {
      const value = number(data[name]);
      if (value === undefined || value === 0) continue;
      const spec = LOCAL_SLIDERS.find((s) => s.key === key)!;
      const scaled = clamp(value * scale * Math.max(1, amount), spec.min, spec.max);
      adjust[key] = spec.step < 1 ? round(scaled, 2) : Math.round(scaled);
    }
    const unread = Object.entries(data).some(
      ([name, value]) => /^Local/.test(name) && !READ_LOCALS.has(name) && !OLD_LOCALS.has(name) && typeof value === 'number' && value !== 0,
    );
    const colour = swatchFrom(data, amount);
    const changes = Object.keys(adjust).length > 0 || colour !== undefined;
    // A mask that changes nothing Virgo draws, and nothing else either, is left quietly.
    if (!changes && !unread) continue;
    out.total++;
    if (!changes) {
      out.left++;
      out.extras = true;
      continue;
    }
    const components = Array.isArray(data.CorrectionMasks) ? data.CorrectionMasks.filter(isObject) : [];
    const reads = components.map((component) => readPart(component, from)).filter((read): read is Read => read !== null);
    // An older correction carries its luminance range on itself: kept only where it meets.
    if (isObject(data.CorrectionRangeMask) && (number(data.CorrectionRangeMask.Type) ?? 0) !== 0) reads.push(rangePart(data.CorrectionRangeMask, 'intersect'));

    let invert = false;
    let reason: Reason | null = null;
    const parts: MaskPart[] = [];
    let trimmed = false;
    const shapes = reads.filter((read): read is Extract<Read, { part: MaskPart }> => 'part' in read);
    for (const read of reads) {
      if ('reason' in read) {
        reason = read.reason;
        break;
      }
      if ('trim' in read) {
        trimmed = true;
        continue;
      }
      // One part turned around on its own is the whole mask turned around.
      if (read.inverted && shapes.length === 1 && read.blend === 'add' && read.part.kind !== 'brightness') {
        parts.push({ ...read.part, mode: 'add' });
        invert = true;
        continue;
      }
      const part = placed(read);
      if (!part) {
        reason = 'combined';
        break;
      }
      parts.push(part);
    }
    // Nothing Virgo can draw it on (or on nothing at all): left out, with no reason to give.
    if (!reason && !parts.length) {
      out.left++;
      continue;
    }
    if (!reason && parts.length > MAX_PARTS) reason = 'combined';
    if (!reason && out.masks.length >= MAX_MASKS) reason = 'too many';
    if (reason) {
      out.left++;
      reasons.add(reason);
      continue;
    }
    out.trimmed ||= trimmed;
    out.extras ||= unread;
    const name = typeof data.CorrectionName === 'string' && data.CorrectionName.trim() ? data.CorrectionName.trim().slice(0, 60) : PART_NAMES[parts[0].kind];
    out.masks.push({
      id: newId(),
      name,
      parts,
      invert,
      amount: Math.round(Math.min(1, amount) * 100),
      off: data.CorrectionActive === false,
      adjust,
      ...(colour ? { colour } : {}),
    });
  }
  out.reasons = [...reasons];
  return out;
}

const list = (items: readonly string[]) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`);

/** What an import says about its masks; nothing when they all came across whole. */
export function maskNotes(read: LrMasks): string[] {
  const notes: string[] = [];
  if (read.left) {
    const which = read.left === read.total ? (read.total === 1 ? 'Its mask is' : 'Its masks are') : `${read.left} of its ${read.total} masks ${read.left === 1 ? 'is' : 'are'}`;
    const kinds = read.reasons.filter((reason) => reason !== 'combined' && reason !== 'too many');
    const whys = [
      ...(kinds.length ? [`Virgo can’t read Lightroom’s ${list(kinds)}`] : []),
      ...(read.reasons.includes('combined') ? [`${kinds.length ? 'or' : 'Virgo can’t make'} parts combined the way they are`] : []),
      ...(read.reasons.includes('too many') ? [`Virgo keeps ${MAX_MASKS} masks a photo`] : []),
    ];
    const why = whys.length ? `: ${whys.join(kinds.length && read.reasons.includes('combined') ? ' ' : '; ')}` : '';
    notes.push(`${which} left out${why}. Make ${read.left === 1 ? 'it' : 'them'} again in Masks.`);
  }
  if (read.trimmed) notes.push('Brush touch-ups on its masks are left out, so a mask may reach a little further.');
  if (read.extras) notes.push('Some of its mask settings (such as moiré or defringe) aren’t in Virgo’s masks and are left out.');
  return notes;
}
