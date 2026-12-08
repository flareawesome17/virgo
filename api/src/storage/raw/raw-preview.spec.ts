import sharp from 'sharp';
import { makeDng } from '../../../test/raw-fixture';
import { isHeifType } from '../heic/jpeg-metadata';
import {
  ALLOWED_CONTENT_TYPES,
  COVER_CONTENT_TYPES,
  EXTENSION_BY_CONTENT_TYPE,
  PROFILE_PHOTO_CONTENT_TYPES,
} from '../storage.config';
import { rawStill } from './raw-preview';
import { quarterTurns, wallClockOf } from './raw-preview.worker';
import { RAW_CONTENT_TYPES, isRawType } from './raw-types';

// Each test starts a worker thread that loads LibRaw through ts-node.
jest.setTimeout(60_000);

/** A flat JPEG, as a camera would embed for its preview, optionally with its own EXIF turn. */
function previewJpeg(width: number, height: number, colour: { r: number; g: number; b: number }, orientation?: number): Promise<Buffer> {
  const image = sharp({ create: { width, height, channels: 3, background: colour } }).jpeg({ quality: 95 });
  return (orientation ? image.withMetadata({ orientation }) : image).toBuffer();
}

async function pixel(jpeg: Buffer, x: number, y: number): Promise<number[]> {
  const { data, info } = await sharp(jpeg).raw().toBuffer({ resolveWithObject: true });
  const at = (y * info.width + x) * info.channels;
  return [data[at], data[at + 1], data[at + 2]];
}

const BLUE = { r: 20, g: 40, b: 220 };

describe('RAW content types', () => {
  it('are taken into albums and stored under their own extension', () => {
    for (const type of RAW_CONTENT_TYPES) {
      expect(ALLOWED_CONTENT_TYPES).toContain(type);
      expect(EXTENSION_BY_CONTENT_TYPE[type]).toMatch(/^[a-z0-9]{3}$/);
    }
    expect(EXTENSION_BY_CONTENT_TYPE['image/x-canon-cr3']).toBe('cr3');
    expect(EXTENSION_BY_CONTENT_TYPE['image/x-adobe-dng']).toBe('dng');
  });

  it('are never a cover or a profile photo', () => {
    for (const type of RAW_CONTENT_TYPES) {
      expect(COVER_CONTENT_TYPES as readonly string[]).not.toContain(type);
      expect(PROFILE_PHOTO_CONTENT_TYPES as readonly string[]).not.toContain(type);
    }
  });

  it('are told apart from everything else, and from HEIC', () => {
    expect(isRawType('image/x-sony-arw')).toBe(true);
    expect(isRawType('IMAGE/X-SONY-ARW')).toBe(true);
    expect(isRawType('image/jpeg')).toBe(false);
    expect(isRawType('image/tiff')).toBe(false);
    expect(isRawType(null)).toBe(false);
    for (const type of RAW_CONTENT_TYPES) expect(isHeifType(type)).toBe(false);
  });
});

describe('quarterTurns and wallClockOf', () => {
  it('reads LibRaw orientation codes as clockwise quarter turns', () => {
    expect([0, 3, 5, 6, 1, 7].map(quarterTurns)).toEqual([0, 2, 3, 1, 0, 0]);
  });

  it('writes the camera clock the way EXIF does', () => {
    const local = new Date(2024, 4, 6, 7, 8, 9);
    expect(wallClockOf(local.getTime() / 1000)).toBe('2024:05:06 07:08:09');
    expect(wallClockOf(0)).toBeNull();
    expect(wallClockOf(Number.NaN)).toBeNull();
  });
});

describe('rawStill', () => {
  it('uses the JPEG the camera stored, and measures the photograph itself', async () => {
    const preview = await previewJpeg(160, 120, BLUE);
    const still = await rawStill(Buffer.from(makeDng({ preview })));
    expect([still.width, still.height]).toEqual([160, 120]);
    expect(still.full).toEqual({ width: 64, height: 48 });
    const [r, , b] = await pixel(still.jpeg, 80, 60);
    expect(b).toBeGreaterThan(180);
    expect(r).toBeLessThan(60);
  });

  it('turns the stored JPEG as the camera was held', async () => {
    const preview = await previewJpeg(160, 120, BLUE);
    const still = await rawStill(Buffer.from(makeDng({ preview, orientation: 6 })));
    expect([still.width, still.height]).toEqual([120, 160]);
    expect(still.full).toEqual({ width: 48, height: 64 });
    // Upright now, with no turn of its own for anything after to apply again.
    expect((await sharp(still.jpeg).metadata()).orientation ?? 1).toBe(1);
  });

  it('turns a preview that carries its own EXIF turn once, not twice', async () => {
    // LibRaw reads the turn out of the preview too, so the photograph is
    // sideways by its account; the copy must agree with it, not be turned
    // again by sharp on top.
    for (const orientation of [1, 6]) {
      const preview = await previewJpeg(160, 120, BLUE, 6);
      const still = await rawStill(Buffer.from(makeDng({ preview, orientation })));
      const portrait = still.full.height > still.full.width;
      expect(still.height > still.width).toBe(portrait);
      expect((await sharp(still.jpeg).metadata()).orientation ?? 1).toBe(1);
    }
  });

  it('develops the sensor data when there is no preview', async () => {
    const still = await rawStill(Buffer.from(makeDng({ orientation: 6 })));
    // Half size, turned: the red square from the top left is now top right.
    expect([still.width, still.height]).toEqual([24, 32]);
    expect(still.full).toEqual({ width: 48, height: 64 });
    const [r, g] = await pixel(still.jpeg, 20, 3);
    expect(r).toBeGreaterThan(150);
    expect(g).toBeLessThan(r / 2);
  });

  it('develops when the stored JPEG is only a postage stamp', async () => {
    // 16 px against a 64 px photograph.
    const preview = await previewJpeg(16, 12, BLUE);
    const still = await rawStill(Buffer.from(makeDng({ preview, previewSize: [16, 12] })));
    expect([still.width, still.height]).toEqual([32, 24]);
  });

  it('refuses a file LibRaw cannot read', async () => {
    await expect(rawStill(Buffer.alloc(4096))).rejects.toThrow(/LibRaw could not read it/);
  });
});
