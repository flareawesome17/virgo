import type { DatabaseService } from '../database/database.service';
import { CirclesService } from './circles.service';
import type { CommentsService } from './comments.service';
import { FEED_KINDS, FeedService } from './feed.service';
import type { LikesService } from './likes.service';
import type { ShelvesService } from './shelves.service';
import type { ShowcasesService } from './showcases.service';

/**
 * The Home feed and the faces above it, as far as TypeScript decides them:
 * what narrows a page, what is asked once for all of it, and the shape of the
 * answer. The statements were checked against a real PostgreSQL 18.
 */

const ME = 'me-1';

const post = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  user_id: 'maker',
  cursor_at: '2026-12-20 00:00:00+00',
  display_name: 'Carla Mendoza',
  avatar_url: null,
  user_title: 'Wedding photographer',
  handle: 'carla',
  ...over,
});

function make(rows: ReturnType<typeof post>[], position: unknown = null) {
  const db = {
    query: jest.fn(async (_sql: string, _args?: unknown[]): Promise<unknown[]> => rows),
    queryOne: jest.fn(async () => position),
  };
  const showcases = {
    hydrate: jest.fn(async (page: { id: string }[]) =>
      page.map((r) => ({
        id: r.id,
        userId: 'maker',
        likeCount: r.id === 'liked' ? 4 : 0,
        commentCount: 1,
        allowComments: true,
        pieces: r.id === 'empty' ? [] : [{ url: `cdn:${r.id}` }],
      })),
    ),
  };
  const likes = {
    likedAmong: jest.fn(async () => ['liked']),
    likersAmong: jest.fn(async () => new Map([['liked', [{ id: 'ana', displayName: 'Ana', avatarUrl: null }]]])),
  };
  const comments = { previews: jest.fn(async () => new Map([['liked', [{ id: 'c1' }]]])) };
  const service = new FeedService(
    db as unknown as DatabaseService,
    showcases as unknown as ShowcasesService,
    { keptAmong: jest.fn(async () => []) } as unknown as ShelvesService,
    likes as unknown as LikesService,
    comments as unknown as CommentsService,
  );
  const asked = () => ({ sql: db.query.mock.calls[0][0], args: db.query.mock.calls[0][1]! });
  return { service, db, likes, comments, asked };
}

describe('FeedService.page', () => {
  it('carries who liked it and the end of the conversation, asked once for the page', async () => {
    const { service, likes, comments } = make([post('liked'), post('quiet')]);
    const page = await service.page(ME);
    expect(page.items[0]).toMatchObject({ likedByMe: true, likedBy: [{ id: 'ana' }], commentPreview: [{ id: 'c1' }] });
    expect(page.items[1]).toMatchObject({ likedByMe: false, likedBy: [], commentPreview: [] });
    // Nobody liked the second, so nobody is looked up for it.
    expect(likes.likersAmong).toHaveBeenCalledWith(ME, ['liked']);
    expect(comments.previews).toHaveBeenCalledTimes(1);
    // An app that asked for no place is not told about one.
    expect(page).not.toHaveProperty('near');
  });

  it('asks where to look when nothing says where the viewer is, without reading a post', async () => {
    const { service, db } = make([post('liked')]);
    await expect(service.page(ME, { scope: 'near' })).resolves.toEqual({ items: [], nextCursor: null, near: null });
    expect(db.query).not.toHaveBeenCalled();
  });

  it('says which place "near" was measured from', async () => {
    const { service, asked } = make([], { lat: 10.3, lon: 123.9, place: 'Cebu City, Cebu' });
    await expect(service.page(ME, { scope: 'near' })).resolves.toMatchObject({ near: { place: 'Cebu City, Cebu' } });
    expect(asked().args.slice(4)).toEqual([10.3, 123.9]);
  });

  it('puts what narrows a page in its parameters, after the four every page has', async () => {
    const { service, asked } = make([]);
    await service.page(ME, { makerId: 'maker-1', since: '2026-12-19T00:00:00.000Z', limit: 10 });
    expect(asked().args).toEqual([null, ME, null, 11, 'maker-1', '2026-12-19T00:00:00.000Z']);
    expect(asked().sql).toContain('s.user_id = $5::uuid');
    expect(asked().sql).toContain('> $6::timestamptz');
  });

  it('takes a kind it does not know for no kind at all, and never writes it into the SQL', async () => {
    const plain = make([]);
    await plain.service.page(ME);
    const odd = make([]);
    await odd.service.page(ME, { kind: "x' or true --" as never });
    expect(odd.asked()).toEqual(plain.asked());
  });

  it('moves on past a page whose posts have nothing to draw', async () => {
    const { service } = make([post('empty'), post('next')]);
    const page = await service.page(ME, { limit: 1 });
    expect(page.items).toEqual([]);
    expect(page.nextCursor).not.toBeNull();
  });
});

describe('FeedService.kinds', () => {
  it('names every kind, with a picture only where there is work to show', async () => {
    const { service } = make([post('film', { kind: 'films' }), post('film', { kind: 'products' })]);
    const kinds = await service.kinds(ME);
    expect(kinds.map((k) => k.kind)).toEqual([...FEED_KINDS]);
    expect(kinds.find((k) => k.kind === 'films')!.coverUrl).toBe('cdn:film');
    expect(kinds.find((k) => k.kind === 'products')!.coverUrl).toBe('cdn:film');
    expect(kinds.find((k) => k.kind === 'weddings')!.coverUrl).toBeNull();
  });
});

describe('CirclesService', () => {
  const circles = (rows: unknown[] = []) => {
    const db = { query: jest.fn(async (_sql: string, _args?: unknown[]) => rows) };
    return { db, service: new CirclesService(db as unknown as DatabaseService) };
  };

  it('answers in times a client can hand straight back', async () => {
    const { service } = circles([
      {
        id: 'jun',
        display_name: null,
        handle: null,
        avatar_url: null,
        title: null,
        latest_at: new Date('2026-12-20T01:02:03.456Z'),
        new_since: '2026-12-06 00:00:00+00',
        new_count: '2',
      },
    ]);
    await expect(service.list(ME)).resolves.toEqual([
      {
        id: 'jun',
        displayName: 'Someone',
        handle: null,
        avatarUrl: null,
        title: null,
        latestAt: '2026-12-20T01:02:03.456Z',
        newSince: '2026-12-06T00:00:00.000Z',
        newCount: 2,
      },
    ]);
  });

  it('writes down several people in one statement, and nothing for nobody', async () => {
    const { db, service } = circles();
    await service.seen(ME, []);
    expect(db.query).not.toHaveBeenCalled();
    await service.seen(ME, [
      { id: 'jun', at: '2026-12-20T00:00:00.000Z' },
      { id: 'ana', at: '2026-12-19T00:00:00.000Z' },
    ]);
    expect(db.query).toHaveBeenCalledTimes(1);
    expect(db.query.mock.calls[0][1]).toEqual([
      ME,
      ['jun', 'ana'],
      ['2026-12-20T00:00:00.000Z', '2026-12-19T00:00:00.000Z'],
    ]);
    // Never backwards: two windows can be reading at different places.
    expect(db.query.mock.calls[0][0]).toContain('greatest(feed_looks.seen_at, excluded.seen_at)');
  });
});
