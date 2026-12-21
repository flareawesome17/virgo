// Run: node --experimental-strip-types --test src/lib/photo-edit/heic-exif.test.mjs
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { heicDetailsAsJpeg } from './heic-exif.ts';
import { readCameraDetails } from './exif.ts';

const ascii = (text) => [...text].map((c) => c.charCodeAt(0));
const u16 = (n) => [(n >> 8) & 0xff, n & 0xff];
const u32 = (n) => [(n >>> 24) & 0xff, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
const box = (type, body) => [...u32(8 + body.length), ...ascii(type), ...body];

/** A big-endian TIFF block saying Make and Model, as a camera writes it. */
function tiff(make, model) {
  const makeBytes = [...ascii(make), 0];
  const modelBytes = [...ascii(model), 0];
  const dataAt = 8 + 2 + 2 * 12 + 4;
  return [
    ...ascii('MM'), ...u16(0x2a), ...u32(8),
    ...u16(2),
    ...u16(0x010f), ...u16(2), ...u32(makeBytes.length), ...u32(dataAt),
    ...u16(0x0110), ...u16(2), ...u32(modelBytes.length), ...u32(dataAt + makeBytes.length),
    ...u32(0),
    ...makeBytes,
    ...modelBytes,
  ];
}

/**
 * An iPhone-shaped HEIC: ftyp, then meta with one Exif item, then its bytes
 * in mdat. The Exif item is "Exif\0\0" then the TIFF, as iPhones write it,
 * so its first four bytes say the TIFF starts six bytes on.
 */
function heic(item, { method = 0 } = {}) {
  const ftyp = box('ftyp', [...ascii('heic'), ...u32(0), ...ascii('mif1'), ...ascii('heic')]);
  const infe = box('infe', [2, 0, 0, 0, ...u16(1), ...u16(0), ...ascii('Exif'), 0]);
  const iinf = box('iinf', [0, 0, 0, 0, ...u16(1), ...infe]);
  // Laid out once to learn where mdat's bytes start, then with that offset.
  const build = (offset) => {
    const iloc = method
      ? box('iloc', [1, 0, 0, 0, 0x44, 0x00, ...u16(1), ...u16(1), ...u16(method), ...u16(0), ...u16(1), ...u32(offset), ...u32(item.length)])
      : box('iloc', [0, 0, 0, 0, 0x44, 0x00, ...u16(1), ...u16(1), ...u16(0), ...u16(1), ...u32(offset), ...u32(item.length)]);
    const meta = box('meta', [0, 0, 0, 0, ...iinf, ...iloc]);
    return [...ftyp, ...meta];
  };
  const head = build(0);
  const offset = head.length + 8;
  return new Uint8Array([...build(offset), ...box('mdat', item)]);
}

const iphoneItem = (block) => [...u32(6), ...ascii('Exif'), 0, 0, ...block];

describe('heicDetailsAsJpeg', () => {
  it('lifts an iPhone HEIC’s camera details for the JPEG reader', () => {
    const jpeg = heicDetailsAsJpeg(heic(iphoneItem(tiff('Apple', 'iPhone 15 Pro'))));
    assert.ok(jpeg);
    assert.deepEqual(readCameraDetails(jpeg), { make: 'Apple', model: 'iPhone 15 Pro' });
  });

  it('reads an Exif item whose TIFF starts straight away', () => {
    const jpeg = heicDetailsAsJpeg(heic([...u32(0), ...tiff('Canon', 'EOS R6')]));
    assert.deepEqual(readCameraDetails(jpeg), { make: 'Canon', model: 'EOS R6' });
  });

  it('gives up on an item stored another way rather than reading the wrong bytes', () => {
    assert.equal(heicDetailsAsJpeg(heic(iphoneItem(tiff('Apple', 'iPhone')), { method: 1 })), null);
  });

  it('is null for something that is not a HEIC', () => {
    assert.equal(heicDetailsAsJpeg(new Uint8Array([0xff, 0xd8, 0xff, 0xd9])), null);
    assert.equal(heicDetailsAsJpeg(new Uint8Array(0)), null);
  });
});
