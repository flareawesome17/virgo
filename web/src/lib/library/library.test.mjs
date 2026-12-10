// Run: node --experimental-strip-types --import ./src/lib/photo-edit/test-hooks.mjs --test src/lib/library/*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cameraName, exifDate, readRawMeta } from './raw-meta';
import { readSidecar, sidecarNames, writeSidecar } from './xmp';
import { orientedJpeg } from './oriented-jpeg';

const source = (bytes) => ({
  size: bytes.length,
  read: async (offset, length) => bytes.subarray(offset, Math.min(offset + length, bytes.length)),
});

/** A JPEG header a browser could show (SOF0), or not (SOF3, DNG's lossless). */
function jpeg(width, height, { sof = 0xc0, exif = null, pad = 800 } = {}) {
  const out = [0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0];
  if (exif) out.push(0xff, 0xe1, (exif.length + 8) >> 8, (exif.length + 8) & 255, 0x45, 0x78, 0x69, 0x66, 0, 0, ...exif);
  out.push(0xff, sof, 0, 17, 8, height >> 8, height & 255, width >> 8, width & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1);
  out.push(0xff, 0xda, 0, 12, 3, 1, 0, 2, 0x11, 3, 0x11, 0, 0x3f, 0);
  for (let i = 0; i < pad; i += 1) out.push(i % 200);
  out.push(0xff, 0xd9);
  return out;
}

/** A little-endian TIFF writer: IFDs and blobs, with pointers patched in as they are placed. */
function tiffWriter({ le = true } = {}) {
  const b = [];
  const u16 = (v) => (le ? b.push(v & 255, (v >> 8) & 255) : b.push((v >> 8) & 255, v & 255));
  const bytes32 = (v) => (le ? [v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255] : [(v >>> 24) & 255, (v >> 16) & 255, (v >> 8) & 255, v & 255]);
  const u32 = (v) => b.push(...bytes32(v));
  const set32 = (at, v) => bytes32(v).forEach((x, i) => { b[at + i] = x; });
  const patches = new Map();
  const later = (key, at) => patches.set(key, [...(patches.get(key) ?? []), at]);
  const here = (key, base = 0) => (patches.get(key) ?? []).forEach((at) => set32(at, b.length - base));
  b.push(...(le ? [0x49, 0x49, 42, 0] : [0x4d, 0x4d, 0, 42]));
  later('ifd0', b.length);
  u32(0);
  return {
    b,
    ifd(key, entries) {
      here(key);
      u16(entries.length);
      const data = [];
      for (const e of [...entries].sort((x, y) => x.tag - y.tag)) {
        u16(e.tag);
        u16(e.type);
        u32(e.count);
        if (e.ref) { later(e.ref, b.length); u32(0); }
        else if (e.bytes.length <= 4) { b.push(...e.bytes, ...Array(4 - e.bytes.length).fill(0)); }
        else { data.push([b.length, e.bytes]); u32(0); }
      }
      u32(0);
      for (const [at, bytes] of data) {
        set32(at, b.length);
        b.push(...bytes);
        if (b.length % 2) b.push(0);
      }
    },
    blob(key, bytes) {
      here(key);
      b.push(...bytes);
    },
    short: (tag, v) => ({ tag, type: 3, count: 1, bytes: le ? [v & 255, v >> 8] : [v >> 8, v & 255] }),
    long: (tag, v) => ({ tag, type: 4, count: 1, bytes: bytes32(v) }),
    ref: (tag, key) => ({ tag, type: 4, count: 1, ref: key }),
    ascii: (tag, s) => ({ tag, type: 2, count: s.length + 1, bytes: [...Buffer.from(s, 'latin1'), 0] }),
    rational: (tag, n, d) => ({ tag, type: 5, count: 1, bytes: [...bytes32(n), ...bytes32(d)] }),
  };
}

function nefLike() {
  const t = tiffWriter();
  const small = jpeg(640, 424);
  const big = jpeg(6048, 4024);
  const raw = jpeg(6080, 4044, { sof: 0xc3 });
  t.ifd('ifd0', [
    t.ascii(0x010f, 'NIKON CORPORATION'),
    t.ascii(0x0110, 'NIKON Z 6_2'),
    t.short(0x0112, 8),
    t.ref(0x8769, 'exif'),
    t.ref(0x0201, 'small'),
    t.long(0x0202, small.length),
    { tag: 0x014a, type: 4, count: 2, bytes: [0, 0, 0, 0, 0, 0, 0, 0] },
  ]);
  // SubIFDs: written by hand, since the entry holds two pointers.
  const subAt = t.b.findIndex((_, i) => t.b[i] === 0x4a && t.b[i + 1] === 0x01 && t.b[i + 2] === 4 && t.b[i + 3] === 0);
  const offsetsAt = t.b[subAt + 8] | (t.b[subAt + 9] << 8) | (t.b[subAt + 10] << 16);
  const subs = [];
  t.ifd('exif', [
    t.ascii(0x9003, '2026:12:06 15:42:07'),
    t.ascii(0x9291, '12'),
    t.rational(0x829a, 1, 500),
    t.rational(0x829d, 18, 10),
    t.short(0x8827, 400),
    t.rational(0x920a, 85, 1),
    t.ascii(0xa434, 'NIKKOR Z 85mm f/1.8 S'),
  ]);
  subs.push(t.b.length);
  t.ifd('sub0', [t.ref(0x0201, 'big'), t.long(0x0202, big.length)]);
  subs.push(t.b.length);
  t.ifd('sub1', [t.short(0x0103, 7), t.ref(0x0111, 'raw'), t.long(0x0117, raw.length)]);
  t.blob('small', small);
  t.blob('big', big);
  t.blob('raw', raw);
  subs.forEach((s, i) => [0, 1, 2, 3].forEach((k) => { t.b[offsetsAt + i * 4 + k] = (s >> (8 * k)) & 255; }));
  return { bytes: Uint8Array.from(t.b), bigAt: t.b.length - raw.length - big.length, bigLength: big.length };
}

test('a TIFF-based RAW: the largest JPEG a browser can show, and the details', async () => {
  const { bytes, bigAt, bigLength } = nefLike();
  const meta = await readRawMeta(source(bytes));
  assert.deepEqual(meta.preview, { offset: bigAt, length: bigLength, width: 6048, height: 4024 });
  assert.equal(meta.camera, 'Nikon Z 6_2');
  assert.equal(meta.lens, 'NIKKOR Z 85mm f/1.8 S');
  assert.equal(meta.taken, '2026-12-06T15:42:07.120');
  assert.equal(meta.iso, 400);
  assert.equal(meta.shutter, 1 / 500);
  assert.equal(meta.aperture, 1.8);
  assert.equal(meta.focal, 85);
  assert.equal(meta.orientation, 8);
  assert.equal(meta.width, 6048);
});

/** An ISO media box. */
function box(type, ...children) {
  const body = children.flat();
  const size = body.length + 8;
  return [size >>> 24, (size >> 16) & 255, (size >> 8) & 255, size & 255, ...Buffer.from(type, 'latin1'), ...body];
}
const uuid = (hex, ...children) => box('uuid', ...Buffer.from(hex, 'hex'), ...children.flat());
const be32 = (v) => [v >>> 24, (v >> 16) & 255, (v >> 8) & 255, v & 255];

test('a CR3: the full-size JPEG of the first track, details from CMT1 and CMT2', async () => {
  const cmt1 = tiffWriter();
  cmt1.ifd('ifd0', [cmt1.ascii(0x010f, 'Canon'), cmt1.ascii(0x0110, 'Canon EOS R5'), cmt1.short(0x0112, 6)]);
  const cmt2 = tiffWriter();
  cmt2.ifd('ifd0', [cmt2.ascii(0x9003, '2026:12:06 16:01:00'), cmt2.short(0x8827, 800), cmt2.ascii(0xa434, 'RF85mm F1.2 L USM')]);
  const full = jpeg(8192, 5464);
  const small = jpeg(1620, 1080);
  const build = (mdatAt) => {
    const stbl = box('stbl', box('stsz', 0, 0, 0, 0, ...be32(full.length), ...be32(1)), box('co64', 0, 0, 0, 0, ...be32(1), ...be32(0), ...be32(mdatAt)));
    const moov = box('moov', uuid('85c0b687820f11e08111f4ce462b6a48', box('CMT1', cmt1.b), box('CMT2', cmt2.b)), box('trak', box('mdia', box('minf', stbl))));
    const prvw = uuid('eaf42b5e1c984b88b9fbb7dc406e4d16', 0, 0, 0, 0, 0, 0, 0, 0, box('PRVW', 0, 0, 0, 0, 0, 1, 0x06, 0x54, 0x04, 0x38, 0, 0, ...be32(small.length), small));
    const head = [...box('ftyp', ...Buffer.from('crx '), 0, 0, 0, 1), ...moov, ...prvw];
    return { head, mdat: box('mdat', full) };
  };
  const first = build(0);
  const mdatAt = first.head.length + 8;
  const { head, mdat } = build(mdatAt);
  const meta = await readRawMeta(source(Uint8Array.from([...head, ...mdat])));
  assert.equal(meta.preview?.offset, mdatAt);
  assert.equal(meta.preview?.width, 8192);
  assert.equal(meta.camera, 'Canon EOS R5');
  assert.equal(meta.lens, 'RF85mm F1.2 L USM');
  assert.equal(meta.taken, '2026-12-06T16:01:00');
  assert.equal(meta.iso, 800);
  assert.equal(meta.orientation, 6);
});

test('a RAF: the header points at the JPEG, and the JPEG has the details', async () => {
  const exif = tiffWriter({ le: false });
  exif.ifd('ifd0', [exif.ascii(0x010f, 'FUJIFILM'), exif.ascii(0x0110, 'X-T5'), exif.short(0x0112, 1), exif.ref(0x8769, 'exif')]);
  exif.ifd('exif', [exif.ascii(0x9003, '2026:11:30 09:10:11'), exif.rational(0x829d, 28, 10)]);
  const preview = jpeg(1920, 1280, { exif: exif.b });
  const header = [...Buffer.from('FUJIFILMCCD-RAW 0201FF383501X-T5'), ...Array(52).fill(0)];
  const at = 160;
  header.splice(84, 8, ...be32(at), ...be32(preview.length));
  const bytes = Uint8Array.from([...header, ...Array(at - header.length).fill(0), ...preview]);
  const meta = await readRawMeta(source(bytes));
  assert.deepEqual(meta.preview, { offset: at, length: preview.length, width: 1920, height: 1280 });
  assert.equal(meta.camera, 'Fujifilm X-T5');
  assert.equal(meta.aperture, 2.8);
  assert.equal(meta.taken, '2026-11-30T09:10:11');
});

test('a JPEG takes its size from its own frame, not EXIF an editor left saying landscape', async () => {
  const exif = tiffWriter();
  exif.ifd('ifd0', [exif.ascii(0x010f, 'Apple'), exif.ascii(0x0110, 'iPhone 13'), exif.short(0x0112, 1), exif.ref(0x8769, 'exif')]);
  exif.ifd('exif', [exif.long(0xa002, 4032), exif.long(0xa003, 3024)]);
  const meta = await readRawMeta(source(Uint8Array.from(jpeg(3024, 4032, { exif: exif.b }))));
  assert.equal(meta.orientation, 1);
  assert.equal(meta.camera, 'Apple iPhone 13');
  assert.deepEqual([meta.width, meta.height], [3024, 4032]);
});

test('a file that is not a photo reads as nothing, without throwing', async () => {
  const meta = await readRawMeta(source(Uint8Array.from(Buffer.from('not a raw file at all'))));
  assert.equal(meta.preview, null);
  assert.equal(meta.camera, null);
});

test('camera names read as people say them', () => {
  assert.equal(cameraName('SONY', 'ILCE-7M4'), 'Sony α7 IV');
  assert.equal(cameraName('SONY', 'ILCE-7RM5'), 'Sony α7R V');
  assert.equal(cameraName('SONY', 'ILCE-1'), 'Sony α1');
  assert.equal(cameraName('OLYMPUS CORPORATION', 'E-M1MarkIII'), 'Olympus E-M1 Mark III');
  assert.equal(cameraName('Canon', 'Canon EOS 5D Mark IV'), 'Canon EOS 5D Mark IV');
  assert.equal(cameraName('SONY', 'ILCE-6700'), 'Sony α6700');
  assert.equal(cameraName('Canon', 'Canon EOS R6m2'), 'Canon EOS R6m2');
  assert.equal(cameraName('OM Digital Solutions', 'OM-1'), 'OM System OM-1');
  assert.equal(cameraName('RICOH IMAGING COMPANY, LTD.', 'PENTAX K-1 Mark II'), 'Pentax K-1 Mark II');
  assert.equal(cameraName(null, null), null);
  assert.equal(exifDate('0000:00:00 00:00:00'), null);
});

test('sidecars: stars and labels read from attributes or elements', () => {
  assert.deepEqual(readSidecar('<rdf:Description xmp:Rating="4" xmp:Label="Green"/>'), { rating: 4, label: 'Green' });
  assert.deepEqual(readSidecar('<rdf:Description><xmp:Rating>-1</xmp:Rating></rdf:Description>'), { rating: -1 });
  assert.deepEqual(readSidecar('<x/>'), {});
  assert.deepEqual(sidecarNames('DSC_4003.NEF'), ['DSC_4003.xmp', 'DSC_4003.NEF.xmp']);
});

test('sidecars: writing keeps everything else, and declares the namespace when it must', () => {
  const lightroom = `<x:xmpmeta xmlns:x="adobe:ns:meta/">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about=""
    xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/"
    crs:Exposure2012="+0.35">
   <crs:ToneCurvePV2012><rdf:Seq><rdf:li>0, 0</rdf:li></rdf:Seq></crs:ToneCurvePV2012>
  </rdf:Description>
 </rdf:RDF>
</x:xmpmeta>`;
  const written = writeSidecar(lightroom, { rating: 3, label: 'Red' });
  assert.match(written, /crs:Exposure2012="\+0\.35"/);
  assert.match(written, /<rdf:li>0, 0<\/rdf:li>/);
  assert.match(written, /xmlns:xmp="http:\/\/ns\.adobe\.com\/xap\/1\.0\/"/);
  assert.deepEqual(readSidecar(written), { rating: 3, label: 'Red' });

  const again = writeSidecar(written, { rating: -1, label: null });
  assert.deepEqual(readSidecar(again), { rating: -1 });
  assert.equal(again.match(/xmlns:xmp=/g).length, 1);

  const fresh = writeSidecar(null, { rating: 5, label: 'Blue' });
  assert.deepEqual(readSidecar(fresh), { rating: 5, label: 'Blue' });
});

test('previews: the EXIF is replaced by one saying which way up, and the rest is kept', () => {
  const exif = [0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 0];
  const original = Uint8Array.from(jpeg(100, 50, { exif, pad: 10 }));
  const turned = orientedJpeg(original, 6);
  // SOI, APP0, then the new APP1 with Orientation 6.
  assert.deepEqual([...turned.subarray(0, 2)], [0xff, 0xd8]);
  assert.equal(turned[2 + 18 + 1], 0xe1);
  const exifStart = 2 + 18 + 4;
  assert.equal(Buffer.from(turned.subarray(exifStart, exifStart + 4)).toString('latin1'), 'Exif');
  assert.equal(turned[exifStart + 6 + 8 + 2 + 9], 6);
  // One APP1 only: the old one is gone.
  const app1s = [...turned].filter((x, i) => x === 0xff && turned[i + 1] === 0xe1).length;
  assert.equal(app1s, 1);
  // Upright with no EXIF: the very same bytes.
  const plain = Uint8Array.from(jpeg(10, 10, { pad: 0 }));
  assert.equal(orientedJpeg(plain, 1), plain);
});
