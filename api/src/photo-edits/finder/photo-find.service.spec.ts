import { BadRequestException, PayloadTooLargeException, UnprocessableEntityException } from '@nestjs/common';
import { Readable } from 'node:stream';
import sharp from 'sharp';
import type { MediaLinkService } from '../../storage/media-link.service';
import type { StorageService } from '../../storage/storage.service';
import type { PhotoEditsService, PhotoMatte } from '../photo-edits.service';
import { objectKey } from './finder-models';
import type { FoundMatte, MaskFinderService } from './mask-finder.service';
import { checkBox, checkFinderModel, matteNames, PhotoFindService } from './photo-find.service';

const KEY = 'users/owner/albums/a/photo.jpg';
const PNG = Buffer.from('png');

function setup({
  stored = {} as Record<string, PhotoMatte>,
  displayWidths = [1024, 2048] as number[],
  copies = { 'users/owner/albums/a/photo-2048.webp': Buffer.from('copy') } as Record<string, Buffer>,
  contentType = 'image/jpeg',
  found = [{ model: 'subject', width: 10, height: 8, png: PNG }] as FoundMatte[],
} = {}) {
  const kept: { model: string; width: number; height: number }[] = [];
  const edits = {
    photoToFind: jest.fn(async () => ({ contentType, displayWidths })),
    matte: jest.fn(async (_user: string, _key: string, model: string) => stored[model] ?? null),
    keepMatte: jest.fn(async (_u: string, _k: string, model: string, _b: Buffer, width: number, height: number) => {
      kept.push({ model, width, height });
      return '2026-12-15T00:00:00.000Z';
    }),
  } as unknown as PhotoEditsService;
  const media = { readRendition: jest.fn(async (key: string) => copies[key] ?? null) } as unknown as MediaLinkService;
  const storage = {
    readStreamWithSize: jest.fn(async () => ({ stream: Readable.from([Buffer.from('original')]), size: 8 })),
  } as unknown as StorageService;
  const finder = {
    available: jest.fn(() => true),
    find: jest.fn(async () => found),
  } as unknown as MaskFinderService;
  return { service: new PhotoFindService(edits, media, storage, finder), edits, media, storage, finder, kept };
}

describe('the finder checks', () => {
  it('knows the four finders and nothing else', () => {
    expect(checkFinderModel('people')).toBe('people');
    expect(() => checkFinderModel('person')).toThrow(BadRequestException);
    expect(() => checkFinderModel(undefined)).toThrow(BadRequestException);
  });

  it('takes a box as sent, and refuses one that is backwards, outside or tiny', () => {
    expect(checkBox([0.1, 0.2, 0.5, 0.9])).toEqual([0.1, 0.2, 0.5, 0.9]);
    expect(() => checkBox([0.5, 0.2, 0.1, 0.9])).toThrow(BadRequestException);
    expect(() => checkBox([0, 0, 1.2, 1])).toThrow(BadRequestException);
    expect(() => checkBox([0.1, 0.1, 0.105, 0.5])).toThrow(BadRequestException);
    expect(() => checkBox([0.1, 0.1, 0.5])).toThrow(BadRequestException);
    expect(() => checkBox('0,0,1,1')).toThrow(BadRequestException);
  });

  it('names the mattes as the computer does', () => {
    expect(matteNames('sky')).toEqual(['sky']);
    expect(matteNames('people')).toEqual(['person', 'hair', 'face-skin', 'body-skin', 'clothes', 'accessories']);
    // The same name web masks.ts objectKey gives this box.
    expect(matteNames('object', [0.1, 0.2, 0.5, 0.9])).toEqual(['object-053091b4']);
    expect(objectKey([0.1, 0.2, 0.5, 0.9])).toBe('object-053091b4');
  });
});

describe('PhotoFindService', () => {
  it('finds the subject on the 2048 display copy and keeps it', async () => {
    const { service, finder, kept, storage } = setup();
    const mattes = await service.find('owner', KEY, 'subject', undefined);
    expect(finder.find).toHaveBeenCalledWith(Buffer.from('copy'), 'subject', { box: undefined, study: KEY });
    expect(storage.readStreamWithSize).not.toHaveBeenCalled();
    expect(kept).toEqual([{ model: 'subject', width: 10, height: 8 }]);
    expect(mattes).toEqual([
      { key: KEY, model: 'subject', width: 10, height: 8, png: PNG.toString('base64'), madeAt: '2026-12-15T00:00:00.000Z' },
    ]);
  });

  it('answers from what was found before without running a model', async () => {
    const before: PhotoMatte = { key: KEY, model: 'sky', width: 4, height: 4, png: 'x', madeAt: '2026-12-01T00:00:00.000Z' };
    const { service, finder } = setup({ stored: { sky: before } });
    await expect(service.find('owner', KEY, 'sky', undefined)).resolves.toEqual([before]);
    expect(finder.find).not.toHaveBeenCalled();
  });

  it('finds people again when one of the areas is missing', async () => {
    const stored = { person: { key: KEY, model: 'person', width: 1, height: 1, png: '', madeAt: '' } as PhotoMatte };
    const { service, finder } = setup({ stored, found: [] });
    await service.find('owner', KEY, 'people', undefined);
    expect(finder.find).toHaveBeenCalledTimes(1);
  });

  it('wants a box for an object', async () => {
    const { service } = setup();
    await expect(service.find('owner', KEY, 'object', undefined)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('falls back to the original when no display copy is on this server', async () => {
    const { service, finder, storage } = setup({ copies: {} });
    await service.find('owner', KEY, 'subject', undefined);
    expect(storage.readStreamWithSize).toHaveBeenCalledWith(KEY);
    expect(finder.find).toHaveBeenCalledWith(Buffer.from('original'), 'subject', expect.anything());
  });

  it('waits for the display copy of a RAW or HEIC photo rather than read the original', async () => {
    const { service, storage } = setup({ copies: {}, displayWidths: [], contentType: 'image/x-sony-arw' });
    await expect(service.find('owner', KEY, 'subject', undefined)).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(storage.readStreamWithSize).not.toHaveBeenCalled();
  });

  it('finds in a phone’s own copy and keeps nothing', async () => {
    const { service, edits, finder } = setup();
    const jpeg = await sharp({ create: { width: 1024, height: 768, channels: 3, background: '#888' } }).jpeg().toBuffer();
    const mattes = await service.findLocal(jpeg, 'subject', undefined);
    expect(finder.find).toHaveBeenCalledWith(jpeg, 'subject', { box: undefined });
    expect(edits.keepMatte).not.toHaveBeenCalled();
    expect(mattes).toEqual([{ model: 'subject', width: 10, height: 8, png: PNG.toString('base64') }]);
  });

  it('refuses a phone copy that is not a small picture', async () => {
    const { service } = setup();
    await expect(service.findLocal(Buffer.alloc(0), 'sky', undefined)).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.findLocal(Buffer.alloc(3 * 1024 * 1024), 'sky', undefined)).rejects.toBeInstanceOf(PayloadTooLargeException);
    await expect(service.findLocal(Buffer.from('not a picture'), 'sky', undefined)).rejects.toBeInstanceOf(UnprocessableEntityException);
    const huge = await sharp({ create: { width: 4000, height: 3000, channels: 3, background: '#888' } }).jpeg({ quality: 10 }).toBuffer();
    await expect(service.findLocal(huge, 'sky', undefined)).rejects.toBeInstanceOf(UnprocessableEntityException);
  });
});
