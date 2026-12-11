// Run: node --experimental-strip-types --import ../web/src/lib/photo-edit/test-hooks.mjs --test src/lib/photo-edit/inflate.test.mjs
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { crc32, deflateRawSync } from 'node:zlib';
import { inflateRaw } from './inflate.ts';
import { decodeUtf8 } from './text-decoder.ts';

function noise(length, seed) {
  const out = new Uint8Array(length);
  let x = seed;
  for (let i = 0; i < length; i++) {
    x = (x * 1103515245 + 12345) >>> 0;
    out[i] = x >>> 24;
  }
  return out;
}

/** A zip, built here so the phone's reader is checked against Node's own deflate. */
function zip(files) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const [name, text, deflate] of files) {
    const data = Buffer.from(text);
    const body = deflate ? deflateRawSync(data) : data;
    const nameBytes = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(deflate ? 8 : 0, 8);
    local.writeUInt32LE(crc32(data), 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0);
    dir.writeUInt16LE(20, 6);
    dir.writeUInt16LE(deflate ? 8 : 0, 10);
    dir.writeUInt32LE(crc32(data), 16);
    dir.writeUInt32LE(body.length, 20);
    dir.writeUInt32LE(data.length, 24);
    dir.writeUInt16LE(nameBytes.length, 28);
    dir.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, body);
    central.push(dir, nameBytes);
    offset += 30 + nameBytes.length + body.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, directory, end]));
}

const XMP = `<x:xmpmeta xmlns:x="adobe:ns:meta/">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about="" xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/"
   crs:PresetType="Normal" crs:Exposure2012="+0.40" crs:Contrast2012="-12" crs:Vibrance="+15">
   <crs:Name><rdf:Alt><rdf:li xml:lang="x-default">Golden · café</rdf:li></rdf:Alt></crs:Name>
  </rdf:Description>
 </rdf:RDF>
</x:xmpmeta>`;

describe('inflate', () => {
  it('unpacks what zlib packs, at every level, text and noise alike', () => {
    const text = new TextEncoder().encode('Exposure2012 Contrast2012 Highlights2012 '.repeat(400));
    for (const data of [text, noise(70_000, 7), new Uint8Array(0), new Uint8Array([42])]) {
      for (const level of [0, 1, 6, 9]) {
        const packed = new Uint8Array(deflateRawSync(data, { level }));
        assert.deepEqual(inflateRaw(packed, data.length), data, `level ${level}, ${data.length} bytes`);
      }
    }
  });

  it('grows past a wrong size, and stops at the limit', () => {
    const data = noise(5000, 3);
    const packed = new Uint8Array(deflateRawSync(data));
    assert.deepEqual(inflateRaw(packed, 10), data);
    assert.throws(() => inflateRaw(new Uint8Array(deflateRawSync(new Uint8Array(100_000))), 0, 50_000), /more than/);
  });

  it('refuses damaged data rather than looping', () => {
    assert.throws(() => inflateRaw(new Uint8Array([0xff, 0xff, 0xff])));
    assert.throws(() => inflateRaw(new Uint8Array(deflateRawSync(noise(2000, 9))).slice(0, 100)));
  });
});

describe('UTF-8 without TextDecoder', () => {
  it('matches Node on accents, emoji, a byte-order mark and broken bytes', () => {
    const text = 'Golden · café — 🌅 Ελληνικά 日本';
    assert.equal(decodeUtf8(new Uint8Array(Buffer.from(text))), text);
    assert.equal(decodeUtf8(new Uint8Array([0xef, 0xbb, 0xbf, 0x41])), 'A');
    const broken = new Uint8Array([0x41, 0xc3, 0x28, 0xe2, 0x82, 0x42]);
    assert.equal(decodeUtf8(broken), new TextDecoder().decode(broken));
  });
});

describe('a preset pack on the phone', () => {
  it('reads presets out of a zip with no TextDecoder', async () => {
    const real = globalThis.TextDecoder;
    // The phone's JavaScript may have none: the reader must bring its own.
    delete globalThis.TextDecoder;
    try {
      const { ensureTextDecoder } = await import('./text-decoder.ts');
      ensureTextDecoder();
      const { readPresetFiles } = await import('./lightroom.ts');
      const pack = zip([
        ['Wedding Pack/Golden.xmp', XMP, true],
        ['__MACOSX/Wedding Pack/._Golden.xmp', 'junk', false],
      ]);
      const result = await readPresetFiles([{ name: 'Wedding Pack.zip', bytes: pack }]);
      assert.deepEqual(result.failures, []);
      assert.deepEqual(result.presets.map((p) => p.name), ['Golden · café']);
      assert.equal(result.presets[0].settings.values.exposure, 0.4);
      assert.equal(result.suggestedGroup, 'Imported · Wedding Pack');
    } finally {
      globalThis.TextDecoder = real;
    }
  });
});
