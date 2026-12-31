import { NotFoundException } from '@nestjs/common';
import sharp from 'sharp';
import type { DatabaseService } from '../database/database.service';
import type { QuotaService } from '../quota/quota.service';
import type { ShowcasesService } from '../showcases/showcases.service';
import type { MediaLinkService } from '../storage/media-link.service';
import type { StorageService } from '../storage/storage.service';
import { countLine, drawYearPicture, xmlText } from './year-picture';
import { WRAP_ENDS_AT, YearWrapService } from './year-wrap.service';

const IN_SEASON = Date.parse('2026-12-31T21:00:00+08:00');

function serviceWith(answer: (sql: string, params: unknown[]) => unknown[]) {
  const query = jest.fn(async (sql: string, params: unknown[]) => answer(sql, params));
  const deleteObject = jest.fn(async () => undefined);
  const create = jest.fn(async () => ({ id: 'showcase-1' }));
  const service = new YearWrapService(
    { query } as unknown as DatabaseService,
    {
      mediaUrls: async (keys: string[]) => keys.map((key) => `https://media.test/${key}`),
      putDerived: async () => undefined,
      deleteObject,
    } as unknown as StorageService,
    {
      displaySources: () => [],
      readRendition: async () => null,
    } as unknown as MediaLinkService,
    {
      assertCanStore: async () => undefined,
      recordFile: async () => true,
    } as unknown as QuotaService,
    { create } as unknown as ShowcasesService,
  );
  return { service, query, create, deleteObject };
}

describe('YearWrapService', () => {
  it('is gone from 16 January, without asking the database', async () => {
    const { service, query } = serviceWith(() => []);

    await expect(service.get('user-1', WRAP_ENDS_AT)).rejects.toBeInstanceOf(NotFoundException);
    expect(query).not.toHaveBeenCalled();
  });

  it('answers an account that has done nothing yet with nothing, not an error', async () => {
    const { service } = serviceWith(() => []);

    await expect(service.get('user-1', IN_SEASON)).resolves.toEqual({
      year: 2026,
      joinedMonth: null,
      photos: 0,
      films: 0,
      albumsSent: 0,
      people: { total: 0, faces: [] },
      topMonth: null,
      biggestAlbum: null,
      choices: [],
    });
  });

  it('counts every photo added, but only compares months of 2026', async () => {
    const { service } = serviceWith((sql) =>
      sql.includes('group by 1, 2')
        ? [
            { year: 2019, month: 5, photos: 900, films: 0 },
            { year: 2026, month: 3, photos: 10, films: 1 },
            { year: 2026, month: 10, photos: 40, films: 2 },
          ]
        : [],
    );

    const wrap = await service.get('user-1', IN_SEASON);

    expect(wrap).toMatchObject({ photos: 950, films: 3, topMonth: { month: 10, photos: 40 } });
  });

  it('knows somebody who joined in December, to welcome them instead', async () => {
    const { service } = serviceWith((sql) => (sql.includes('as joined') ? [{ joined: true }] : []));

    expect((await service.get('user-1', IN_SEASON)).joinedMonth).toBe(12);
  });

  it('names no biggest month when there was only one', async () => {
    const { service } = serviceWith((sql) =>
      sql.includes('group by 1, 2') ? [{ year: 2026, month: 12, photos: 30, films: 0 }] : [],
    );

    expect((await service.get('user-1', IN_SEASON)).topMonth).toBeNull();
  });

  it('reads once for people opening the app again, and again after a failure', async () => {
    let broken = true;
    const { service, query } = serviceWith(() => {
      if (broken) throw new Error('connection lost');
      return [];
    });

    await expect(service.get('user-1', IN_SEASON)).rejects.toThrow('connection lost');
    broken = false;
    await service.get('user-1', IN_SEASON);
    const asked = query.mock.calls.length;
    await service.get('user-1', IN_SEASON + 1000);

    expect(query.mock.calls.length).toBe(asked);
  });

  it("refuses a photo that isn't theirs", async () => {
    jest.useFakeTimers({ now: IN_SEASON, doNotFake: ['nextTick', 'setImmediate'] });
    const { service } = serviceWith(() => []);

    await expect(service.picture('user-1', ['users/user-2/albums/a.jpg'])).rejects.toBeInstanceOf(
      NotFoundException,
    );
    jest.useRealTimers();
  });

  it('leaves no file behind when the post is refused', async () => {
    const { service, create, deleteObject } = serviceWith(() => []);
    jest.spyOn(service, 'picture').mockResolvedValue(Buffer.from('jpeg'));
    create.mockRejectedValueOnce(new Error('refused'));

    await expect(service.share('user-1', ['a.jpg'])).rejects.toThrow('refused');
    expect(deleteObject).toHaveBeenCalledWith(
      'user-1',
      expect.stringMatching(/^users\/user-1\/misc\/2026\/12\/[0-9a-f-]+\.jpg$/),
    );
  });
});

describe('the year picture', () => {
  const words = { name: 'Bea', photos: 12, films: 0, albums: 1, people: 0 };

  it('leaves out what there is none of', () => {
    expect(countLine(words).entries.map((e) => `${e.number} ${e.label}`)).toEqual([
      '12 photos',
      '1 album',
    ]);
  });

  it('keeps six-figure counts on the picture', () => {
    const { scale, entries } = countLine({
      name: '',
      photos: 128450,
      films: 11204,
      albums: 3312,
      people: 148,
    });

    expect(scale).toBeLessThan(1);
    expect(entries[3].x).toBeLessThan(900);
  });

  it('writes a name as text, never as markup', () => {
    expect(xmlText('<b>&"\u0000')).toBe('&lt;b&gt;&amp;&quot;');
  });

  it.each([1, 2, 3, 4, 5])('draws %i photographs as a 1080 x 1350 JPEG', async (count) => {
    const photo = await sharp({
      create: { width: 60, height: 40, channels: 3, background: '#a85d35' },
    })
      .jpeg()
      .toBuffer();

    const picture = await drawYearPicture(words, Array(count).fill(photo));

    await expect(sharp(picture).metadata()).resolves.toMatchObject({
      format: 'jpeg',
      width: 1080,
      height: 1350,
    });
  });
});
