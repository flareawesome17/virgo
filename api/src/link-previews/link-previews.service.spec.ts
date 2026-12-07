import { NotFoundException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { AlbumShareService } from '../albums/share/album-share.service';
import type { DatabaseService } from '../database/database.service';
import type { HiringService } from '../hiring/hiring.service';
import type { ShowcasesService } from '../showcases/showcases.service';
import { LinkPreviewsService } from './link-previews.service';

const ME = 'viewer-1';
const POST = '6b1f2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';

function make(options: { blocked?: boolean; job?: unknown } = {}) {
  const db = {
    queryOne: jest.fn(async () => ({ blocked: options.blocked ?? false })),
  };
  const hiring = {
    bySlug: jest.fn(async () => {
      if (options.job === undefined) throw new NotFoundException('That job post is no longer available');
      return options.job;
    }),
  };
  const showcases = {
    publicOne: jest.fn(async () => ({
      title: 'Golden hour',
      maker: { displayName: 'Ana' },
      pieces: [{ url: 'https://cdn/x.webp' }],
    })),
  };
  const service = new LinkPreviewsService(
    db as unknown as DatabaseService,
    { get: () => undefined } as unknown as ConfigService,
    {} as AlbumShareService,
    showcases as unknown as ShowcasesService,
    hiring as unknown as HiringService,
  );
  return { service, db, hiring, showcases };
}

describe('LinkPreviewsService', () => {
  it('answers a malformed escape with not found, not a 500', async () => {
    const { service } = make();
    await expect(service.preview(ME, 'https://virgo.ph/u/%E0%A4%A')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('reads a job through the job page’s own gates', async () => {
    const { service, hiring } = make({
      job: { title: 'Wedding second shooter', location: 'Cebu', rolesWanted: ['photographer'], eventDate: '2027-01-09' },
    });
    await expect(service.preview(ME, 'virgo.ph/jobs/wedding-cebu')).resolves.toEqual({
      kind: 'job',
      url: 'https://virgo.ph/jobs/wedding-cebu',
      title: 'Wedding second shooter',
      subtitle: 'Cebu · photographer',
      date: '2027-01-09',
    });
    expect(hiring.bySlug).toHaveBeenCalledWith(ME, 'wedding-cebu');
  });

  it('draws no card for a job the page would refuse (expired, say)', async () => {
    const { service } = make();
    await expect(service.preview(ME, 'virgo.ph/jobs/old-job')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('draws a public post for a viewer the maker has not blocked', async () => {
    const { service } = make();
    await expect(service.preview(ME, `virgo.ph/p/${POST}`)).resolves.toMatchObject({
      kind: 'post',
      title: 'Golden hour',
    });
  });

  it('draws no post card across a block, as the post page would not open', async () => {
    const { service } = make({ blocked: true });
    await expect(service.preview(ME, `virgo.ph/p/${POST}`)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
