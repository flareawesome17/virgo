#!/usr/bin/env node
/**
 * Builds public/lensfun/lenses.json, the lens table the photo editor's lens
 * corrections read, from a copy of the Lensfun database (data/db/*.xml in
 * https://github.com/lensfun/lensfun). The table is Lensfun's data, kept
 * under its licence (CC BY-SA 3.0); see public/lensfun/README.txt.
 *
 *   node scripts/lensfun-table.mjs <folder with the .xml files> <commit>
 *
 * What is kept:
 *   - cameras: maker and model as the camera writes them, mount, crop factor;
 *   - lenses with at least one calibration: distortion (ptlens, poly3,
 *     poly5), lateral colour (linear, poly3) and vignetting (pa);
 *   - for vignetting, only the measurement at the farthest focus for each
 *     focal length and aperture. Photos rarely say how far away they were
 *     focused, so the editor corrects as for a distant subject, which is what
 *     Lensfun does without a distance too.
 *
 * Fisheye and other non-rectilinear lenses keep their vignetting and colour
 * but not their distortion: straightening one means a change of projection,
 * which the editor does not do.
 */
import { readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const [, , from, commit] = process.argv;
if (!from || !commit) {
  console.error('Usage: node scripts/lensfun-table.mjs <folder with the .xml files> <commit>');
  process.exit(1);
}

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, '..', 'public', 'lensfun', 'lenses.json');

/** The text between <tag> and </tag> that has no lang attribute. */
function plain(block, tag) {
  const re = new RegExp(`<${tag}>([^<]*)</${tag}>`);
  const m = block.match(re);
  return m ? decode(m[1].trim()) : null;
}
function all(block, tag) {
  return [...block.matchAll(new RegExp(`<${tag}>([^<]*)</${tag}>`, 'g'))].map((m) => decode(m[1].trim()));
}
function english(block, tag) {
  const m = block.match(new RegExp(`<${tag} lang="en">([^<]*)</${tag}>`));
  return m ? decode(m[1].trim()) : null;
}
function decode(text) {
  return text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}
function attrs(tag) {
  const out = {};
  for (const m of tag.matchAll(/([a-z0-9-]+)="([^"]*)"/g)) out[m[1]] = m[2];
  return out;
}
const num = (value) => {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};
/** "4:3" or "1.333" as the long side over the short. */
function ratio(text) {
  if (!text) return null;
  const parts = text.split(':').map(Number);
  const value = parts.length === 2 ? parts[0] / parts[1] : parts[0];
  if (!Number.isFinite(value) || value <= 0) return null;
  return round(Math.max(value, 1 / value));
}
/** Six significant figures: the calibrations carry no more. */
const round = (n) => Number(n.toPrecision(6));

const mounts = {};
const cameras = [];
const lenses = [];
let skippedDistortion = 0;

const files = readdirSync(from).filter((f) => f.endsWith('.xml')).sort();
for (const file of files) {
  const text = readFileSync(join(from, file), 'utf8').replace(/<!--[\s\S]*?-->/g, '');

  for (const [, block] of text.matchAll(/<mount>([\s\S]*?)<\/mount>/g)) {
    const name = plain(block, 'name');
    if (!name) continue;
    mounts[name] = [...new Set([...(mounts[name] ?? []), ...all(block, 'compat')])];
  }

  for (const [, block] of text.matchAll(/<camera>([\s\S]*?)<\/camera>/g)) {
    const maker = plain(block, 'maker');
    const model = plain(block, 'model');
    const mount = plain(block, 'mount');
    const crop = num(plain(block, 'cropfactor'));
    if (!maker || !model || !mount || !crop) continue;
    const variant = plain(block, 'variant');
    const shown = english(block, 'model');
    const row = [maker, model, mount, crop];
    if (shown && shown !== model) row.push(shown);
    // Two cameras can share a maker and model and differ by variant (a
    // widescreen mode); the first is the camera as it usually shoots.
    if (variant && cameras.some((c) => c[0] === maker && c[1] === model)) continue;
    cameras.push(row);
  }

  for (const [, block] of text.matchAll(/<lens>([\s\S]*?)<\/lens>/g)) {
    const maker = plain(block, 'maker');
    const model = plain(block, 'model');
    const crop = num(plain(block, 'cropfactor'));
    if (!maker || !model || !crop) continue;
    const lensMounts = all(block, 'mount');
    const aspect = ratio(plain(block, 'aspect-ratio')) ?? 1.5;
    const type = (plain(block, 'type') ?? 'rectilinear').trim();
    const straight = type === 'rectilinear';

    const distortion = [];
    for (const [tag] of block.matchAll(/<distortion [^>]*\/?>/g)) {
      const a = attrs(tag);
      const focal = num(a.focal);
      if (!focal) continue;
      if (!straight) {
        skippedDistortion++;
        continue;
      }
      let row = null;
      if (a.model === 'ptlens') row = [focal, 1, num(a.a) ?? 0, num(a.b) ?? 0, num(a.c) ?? 0];
      else if (a.model === 'poly3') row = [focal, 3, num(a.k1) ?? 0];
      else if (a.model === 'poly5') row = [focal, 5, num(a.k1) ?? 0, num(a.k2) ?? 0];
      if (!row) continue;
      const real = num(a['real-focal']);
      if (real) row.push(real);
      distortion.push(row.map((n, i) => (i === 1 ? n : round(n))));
    }

    const tca = [];
    for (const [tag] of block.matchAll(/<tca [^>]*\/?>/g)) {
      const a = attrs(tag);
      const focal = num(a.focal);
      if (!focal) continue;
      if (a.model === 'linear') tca.push([focal, 1, num(a.kr) ?? 1, num(a.kb) ?? 1].map((n, i) => (i === 1 ? n : round(n))));
      else if (a.model === 'poly3') {
        tca.push(
          [focal, 3, num(a.vr) ?? 1, num(a.vb) ?? 1, num(a.cr) ?? 0, num(a.cb) ?? 0, num(a.br) ?? 0, num(a.bb) ?? 0].map((n, i) =>
            i === 1 ? n : round(n),
          ),
        );
      }
    }

    // The farthest focus for each focal length and aperture.
    const farthest = new Map();
    for (const [tag] of block.matchAll(/<vignetting [^>]*\/?>/g)) {
      const a = attrs(tag);
      if (a.model !== 'pa') continue;
      const focal = num(a.focal);
      const aperture = num(a.aperture);
      const distance = num(a.distance) ?? 1000;
      if (!focal || !aperture) continue;
      const key = `${focal}/${aperture}`;
      const seen = farthest.get(key);
      if (seen && seen.distance >= distance) continue;
      farthest.set(key, { distance, row: [focal, aperture, num(a.k1) ?? 0, num(a.k2) ?? 0, num(a.k3) ?? 0].map(round) });
    }
    const vignetting = [...farthest.values()].map((v) => v.row).sort((p, q) => p[0] - q[0] || p[1] - q[1]);
    distortion.sort((p, q) => p[0] - q[0]);
    tca.sort((p, q) => p[0] - q[0]);

    if (!distortion.length && !tca.length && !vignetting.length) continue;
    lenses.push([maker, model, lensMounts, crop, aspect, distortion, tca, vignetting]);
  }
}

const table = {
  about:
    'Lens data from the Lensfun project (https://lensfun.github.io), licensed CC BY-SA 3.0 ' +
    '(https://creativecommons.org/licenses/by-sa/3.0/). Converted for Virgo by scripts/lensfun-table.mjs.',
  source: `https://github.com/lensfun/lensfun/tree/${commit}/data/db`,
  version: 1,
  mounts,
  /** [maker, model, mount, crop factor, model as shown?] */
  cameras,
  /**
   * [maker, model, mounts, crop factor, aspect, distortion, tca, vignetting]
   *   distortion: [focal, 1 ptlens | 3 poly3 | 5 poly5, ...terms, real focal?]
   *   tca:        [focal, 1 linear (kr, kb) | 3 poly3 (vr, vb, cr, cb, br, bb)]
   *   vignetting: [focal, aperture, k1, k2, k3] (pa, farthest focus)
   */
  lenses,
};

mkdirSync(dirname(out), { recursive: true });
const json = JSON.stringify(table);
writeFileSync(out, json + '\n');
console.log(`${cameras.length} cameras, ${lenses.length} lenses, ${Object.keys(mounts).length} mounts; ${skippedDistortion} fisheye distortion rows left out`);
console.log(`${out}: ${json.length} bytes`);
