import { NotFoundException } from '@nestjs/common';
import type { DatabaseService } from '../database/database.service';
import { LikesService } from './likes.service';
import type { ShowcasesService } from './showcases.service';

const ME = 'me-1';
const POST = 'post-1';

function make(visible: boolean) {
  const db = {
    query: jest.fn(async () => []),
    queryOne: jest.fn(async () => ({ like_count: 42, liked: false })),
  };
  const showcases = {
    one: jest.fn(async () => {
      if (!visible) throw new NotFoundException('Showcase not found');
      return {};
    }),
  };
  const service = new LikesService(
    db as unknown as DatabaseService,
    showcases as unknown as ShowcasesService,
  );
  return { service, db, showcases };
}

describe('LikesService.unlike', () => {
  it('removes the like and answers the count for a post the viewer can see', async () => {
    const { service, db } = make(true);
    await expect(service.unlike(ME, POST)).resolves.toEqual({ likeCount: 42, liked: false });
    expect(db.query).toHaveBeenCalledWith(expect.stringContaining('delete from showcase_likes'), [POST, ME]);
  });

  it('still removes the like, but tells nothing about a post the viewer may not see', async () => {
    const { service, db } = make(false);
    await expect(service.unlike(ME, POST)).resolves.toEqual({ likeCount: 0, liked: false });
    expect(db.query).toHaveBeenCalledWith(expect.stringContaining('delete from showcase_likes'), [POST, ME]);
    expect(db.queryOne).not.toHaveBeenCalled();
  });
});
