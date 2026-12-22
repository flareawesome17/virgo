import { ForbiddenException } from '@nestjs/common';
import type { DatabaseService } from '../database/database.service';
import type { QuotaService, ResolvedAccess } from '../quota/quota.service';
import type { MediaLinkService } from '../storage/media-link.service';
import type { StorageService } from '../storage/storage.service';
import { AlbumCoverService } from './album-cover.service';

const row = (over = {}) => ({
  key: 'users/1/albums/a.jpg',
  width_px: 6000,
  height_px: 4000,
  blur_data_url: 'data:blur',
  display_widths: [1024, 2048],
  revision: 0,
  is_chosen: false,
  has_own_url: false,
  ...over,
});

function harness(found: ReturnType<typeof row> | null, access: ResolvedAccess = 'view') {
  const queryOne = jest.fn(async () => found);
  const mediaUrl = jest.fn(async (key: string) => `https://b2.test/${key}`);
  const service = new AlbumCoverService(
    { queryOne } as unknown as DatabaseService,
    { accessForAlbum: jest.fn(async () => access) } as unknown as QuotaService,
    { mediaUrl } as unknown as StorageService,
    {
      displaySources: (key: string, widths: number[] | null) =>
        (widths ?? []).map((width) => ({ width, url: `https://media.test/${key}-${width}` })),
    } as unknown as MediaLinkService,
  );
  return { service, queryOne, mediaUrl };
}

describe('AlbumCoverService', () => {
  it('hands out the copies, and not the original', async () => {
    const { service, mediaUrl } = harness(row());
    const cover = await service.cover('u', 'a');
    expect(cover?.displaySources.map((s) => s.width)).toEqual([1024, 2048]);
    expect(cover?.url).toBeNull();
    expect(mediaUrl).not.toHaveBeenCalled();
  });

  it('hands out the photograph itself only when it is small', async () => {
    const small = harness(row({ display_widths: null, width_px: 900, height_px: 1200 }));
    expect((await small.service.cover('u', 'a'))?.url).toContain('a.jpg');
    // Still being processed: a camera's original, or one not measured yet.
    for (const over of [{ display_widths: null }, { display_widths: null, width_px: null }]) {
      expect((await harness(row(over)).service.cover('u', 'a'))?.url).toBeNull();
    }
  });

  it('leaves an album with an address of its own to its thumbnail', async () => {
    expect(await harness(row({ has_own_url: true })).service.cover('u', 'a')).toBeNull();
    expect(await harness(row({ has_own_url: true, is_chosen: true })).service.cover('u', 'a')).not.toBeNull();
  });

  it('is null for an album with no photographs', async () => {
    expect(await harness(null).service.cover('u', 'a')).toBeNull();
  });

  it('refuses somebody the album is not shared with, before looking', async () => {
    const { service, queryOne } = harness(row(), null);
    await expect(service.cover('u', 'a')).rejects.toBeInstanceOf(ForbiddenException);
    expect(queryOne).not.toHaveBeenCalled();
  });
});
