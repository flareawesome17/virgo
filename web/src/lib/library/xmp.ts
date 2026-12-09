/**
 * Stars and colour labels in .xmp sidecars: the file beside a RAW that
 * Lightroom, Bridge, Capture One and Photo Mechanic all read.
 *
 * Read when a photo is added, so a shoot already culled elsewhere arrives
 * with its stars. Written back when they change here, so the cull is not
 * locked inside Virgo.
 *
 * Writing never replaces a sidecar: it changes the two properties and keeps
 * every other byte, which is where another app's edits are. A rejected photo
 * is written as rating -1, which is how Bridge and Photo Mechanic mark a
 * reject and what Lightroom reads as Rejected on import. Picks have no
 * standard place in XMP, so they stay in the catalog.
 */

export const LABELS = ['Red', 'Yellow', 'Green', 'Blue', 'Purple'] as const;
export type Label = (typeof LABELS)[number];

export interface SidecarState {
  /** -1 rejected, 0 none, 1–5 stars. */
  rating: number;
  label: Label | null;
}

const XMP_NS = 'http://ns.adobe.com/xap/1.0/';
const CRS_NS = 'http://ns.adobe.com/camera-raw-settings/1.0/';
const NAMESPACES: Record<string, string> = { xmp: XMP_NS, crs: CRS_NS };

function attrPattern(name: string): RegExp {
  return new RegExp(`(\\s)${name}\\s*=\\s*(["'])([^"']*)\\2`);
}

function elementPattern(name: string): RegExp {
  return new RegExp(`<${name}>([^<]*)</${name}>`);
}

function readProp(text: string, name: string): string | null {
  return text.match(attrPattern(name))?.[3] ?? text.match(elementPattern(name))?.[1]?.trim() ?? null;
}

/** The stars and label in a sidecar; nothing for what it does not say. */
export function readSidecar(text: string): Partial<SidecarState> {
  const out: Partial<SidecarState> = {};
  const rating = Number(readProp(text, 'xmp:Rating'));
  if (readProp(text, 'xmp:Rating') != null && Number.isInteger(rating) && rating >= -1 && rating <= 5) {
    out.rating = rating;
  }
  const label = readProp(text, 'xmp:Label');
  const known = LABELS.find((l) => l.toLowerCase() === label?.toLowerCase());
  if (known) out.label = known;
  return out;
}

function escape(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

/** Sets (or, with null, removes) one property, as an attribute where none exists. */
function writeProp(text: string, name: string, value: string | null): string {
  const attr = attrPattern(name);
  if (attr.test(text)) {
    return value == null
      // With the space (and line) before it, so no blank line is left behind.
      ? text.replace(new RegExp(`\\s+${name}\\s*=\\s*(["'])[^"']*\\1`), '')
      : text.replace(attr, (_m, space: string, quote: string) => `${space}${name}=${quote}${escape(value)}${quote}`);
  }
  const element = elementPattern(name);
  if (element.test(text)) {
    return value == null
      ? text.replace(new RegExp(`\\s*<${name}>[^<]*</${name}>`), '')
      : text.replace(element, `<${name}>${escape(value)}</${name}>`);
  }
  if (value == null) return text;

  // Onto the first rdf:Description, declaring the namespace there if it is not.
  const open = text.match(/<rdf:Description\b[^>]*?(\/?)>/);
  if (!open || open.index == null) return text;
  const tag = open[0];
  const close = open[1] ? '/>' : '>';
  let head = tag.slice(0, tag.length - close.length);
  const prefix = name.split(':')[0];
  if (!new RegExp(`\\sxmlns:${prefix}\\s*=`).test(head)) head += `\n    xmlns:${prefix}="${NAMESPACES[prefix]}"`;
  head += `\n    ${name}="${escape(value)}"`;
  return text.slice(0, open.index) + head + close + text.slice(open.index + tag.length);
}

const EMPTY = `<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="Virgo">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about=""/>
 </rdf:RDF>
</x:xmpmeta>
`;

/**
 * Sets (or, with null, removes) one property that is a list, as Camera Raw
 * writes its point curves: an element holding an rdf:Seq, one rdf:li each.
 */
function writeList(text: string, name: string, items: readonly string[] | null): string {
  text = text.replace(new RegExp(`\\s*<${name}>\\s*<rdf:(Seq|Bag|Alt)>[\\s\\S]*?</rdf:\\1>\\s*</${name}>`), '');
  if (!items) return text;

  const open = text.match(/<rdf:Description\b[^>]*?(\/?)>/);
  if (!open || open.index == null) return text;
  const tag = open[0];
  const selfClosing = open[1] === '/';
  let head = tag.slice(0, tag.length - (selfClosing ? 2 : 1));
  // Declared on this element or one around it (nothing else comes before the first description).
  const prefix = name.split(':')[0];
  if (!new RegExp(`\\sxmlns:${prefix}\\s*=`).test(text.slice(0, open.index) + head)) {
    head += `\n    xmlns:${prefix}="${NAMESPACES[prefix]}"`;
  }
  const lis = items.map((item) => `\n     <rdf:li>${escape(item)}</rdf:li>`).join('');
  const element = `\n   <${name}>\n    <rdf:Seq>${lis}\n    </rdf:Seq>\n   </${name}>`;
  const replaced = selfClosing ? `${head}>${element}\n  </rdf:Description>` : `${head}>${element}`;
  return text.slice(0, open.index) + replaced + text.slice(open.index + tag.length);
}

/** A Camera Raw setting: a value, a list (point curves), or null to take it out. */
export type DevelopValue = string | readonly string[] | null;

/**
 * The sidecar with these stars and label, starting from `existing` when there
 * is one; and with these Camera Raw settings (`crs:` names, null takes one
 * out) when `develop` is given. See xmp-develop.ts.
 */
export function writeSidecar(existing: string | null, state: SidecarState, develop?: ReadonlyMap<string, DevelopValue>): string {
  let text = existing && /<rdf:Description\b/.test(existing) ? existing : EMPTY;
  text = writeProp(text, 'xmp:Rating', String(state.rating));
  text = writeProp(text, 'xmp:Label', state.label);
  for (const [name, value] of develop ?? []) {
    // Either form may be there already, whichever this one is now.
    const list = Array.isArray(value) ? (value as readonly string[]) : null;
    text = writeList(text, `crs:${name}`, list);
    text = writeProp(text, `crs:${name}`, list ? null : (value as string | null));
  }
  return text;
}

/**
 * The sidecar names a photo may have, in the order they are looked for:
 * Lightroom's DSC_4003.xmp first, then darktable's DSC_4003.NEF.xmp.
 */
export function sidecarNames(fileName: string): string[] {
  const dot = fileName.lastIndexOf('.');
  const base = dot > 0 ? fileName.slice(0, dot) : fileName;
  return [`${base}.xmp`, `${fileName}.xmp`];
}
