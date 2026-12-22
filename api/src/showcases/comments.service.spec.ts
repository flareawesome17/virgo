import { NotFoundException } from '@nestjs/common';
import type { DatabaseService } from '../database/database.service';
import { CommentsService } from './comments.service';
import type { ShowcasesService } from './showcases.service';

/**
 * Threads, as far as TypeScript decides them: what is asked for, how answers
 * are put under what they answer, and what is said when something is gone.
 *
 * Who may read what is SQL, and was checked against a real PostgreSQL 18 with
 * every migration applied.
 */

const ME = 'me-1';
const POST = 'post-1';

const row = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  parent_id: null,
  showcase_id: POST,
  body: `body of ${id}`,
  created_at: new Date('2026-12-20T00:00:00Z'),
  cursor_at: '2026-12-20 00:00:00+00',
  like_count: 0,
  liked_by_me: false,
  author_id: 'someone',
  display_name: 'Ana Reyes',
  handle: 'ana',
  avatar_url: null,
  ...over,
});

function make(answers: unknown[][], showcase: Record<string, unknown> | null = {}) {
  const queue = [...answers];
  const db = {
    query: jest.fn(async (_sql: string, _args?: unknown[]) => queue.shift() ?? []),
    queryOne: jest.fn(async (_sql: string, _args?: unknown[]): Promise<unknown> => null),
  };
  const showcases = {
    one: jest.fn(async () => {
      if (!showcase) throw new NotFoundException('Showcase not found');
      return { id: POST, userId: 'maker', allowComments: true, commentCount: 9, ...showcase };
    }),
  };
  const service = new CommentsService(
    db as unknown as DatabaseService,
    showcases as unknown as ShowcasesService,
  );
  const sql = (call: number) => db.query.mock.calls[call][0];
  return { service, db, sql };
}

describe('CommentsService.list', () => {
  it('answers an older app with every comment in the order it was written', async () => {
    const { service, db, sql } = make([[row('answer', { parent_id: 'first' }), row('first')]]);
    const page = await service.list(ME, POST);
    expect(page.data.map((c) => c.id)).toEqual(['first', 'answer']);
    expect(sql(0)).not.toContain('c.parent_id is null');
    expect(db.query).toHaveBeenCalledTimes(1);
  });

  it('puts each answer under its comment when asked for threads', async () => {
    const { service, sql } = make([
      [row('second'), row('first')],
      [row('to-second', { parent_id: 'second' }), row('to-first', { parent_id: 'first' })],
    ]);
    const page = await service.list(ME, POST, { threads: true });
    expect(page.data.map((c) => c.id)).toEqual(['first', 'to-first', 'second', 'to-second']);
    expect(sql(0)).toContain('c.parent_id is null');
    expect(page.total).toBe(9);
  });

  it('counts a page in comments, so answers never push one off it', async () => {
    const { service } = make([
      [row('third'), row('second'), row('first')],
      [row('to-second', { parent_id: 'second' })],
    ]);
    const page = await service.list(ME, POST, { threads: true, limit: 2 });
    expect(page.data.map((c) => c.id)).toEqual(['second', 'to-second', 'third']);
    expect(page.earlier).not.toBeNull();
  });

  it('shows nothing of a thread that is switched off, except to whose post it is', async () => {
    const off = make([[row('first')]], { allowComments: false });
    await expect(off.service.list(ME, POST)).resolves.toEqual({ data: [], allowed: false, earlier: null });
    expect(off.db.query).not.toHaveBeenCalled();

    const mine = make([[row('first')]], { allowComments: false, userId: ME });
    const page = await mine.service.list(ME, POST);
    expect(page.allowed).toBe(false);
    expect(page.data[0].canRemove).toBe(true);
  });
});

describe('CommentsService.add', () => {
  it('hangs an answer to an answer off the comment both are under', async () => {
    const { service, db, sql } = make([[{ id: 'new' }], [row('first')], [row('new', { parent_id: 'first' })]]);
    const page = await service.add(ME, POST, '  Thanks!  ', { parentId: 'answer', threads: true });
    expect(sql(0)).toContain('coalesce(c.parent_id, c.id)');
    expect(db.query.mock.calls[0][1]).toEqual([POST, ME, 'Thanks!', 'answer']);
    expect(page.added).toMatchObject({ id: 'new', parentId: 'first' });
  });

  it('says the comment is gone when there is nothing left to answer', async () => {
    const { service } = make([[]]);
    await expect(service.add(ME, POST, 'Hello', { parentId: 'gone' })).rejects.toMatchObject({
      status: 404,
      response: { code: 'COMMENT_GONE' },
    });
  });

  it('hands back an answer to a comment that is further back than the page', async () => {
    const { service, db } = make([[{ id: 'new' }], [row('recent')], []]);
    db.queryOne.mockResolvedValueOnce(row('new', { parent_id: 'old' }));
    const page = await service.add(ME, POST, 'Late to this', { parentId: 'old', threads: true });
    expect(page.data.map((c) => c.id)).toEqual(['recent']);
    expect(page.added).toMatchObject({ id: 'new', parentId: 'old' });
  });

  it('refuses when comments are off, and when there is nothing in it', async () => {
    const off = make([], { allowComments: false });
    await expect(off.service.add(ME, POST, 'Hi')).rejects.toMatchObject({
      status: 403,
      response: { code: 'COMMENTS_OFF' },
    });
    const { service, db } = make([]);
    await expect(service.add(ME, POST, '   ')).rejects.toMatchObject({ status: 400 });
    expect(db.query).not.toHaveBeenCalled();
  });
});

describe('CommentsService likes', () => {
  it('answers with the new count', async () => {
    const { service, db } = make([[{ id: 'c1' }]]);
    db.queryOne.mockResolvedValueOnce({ like_count: 3, liked: true });
    await expect(service.like(ME, POST, 'c1')).resolves.toEqual({ likeCount: 3, liked: true });
  });

  it('cannot like a comment the viewer is not shown', async () => {
    const hidden = make([[]]);
    await expect(hidden.service.like(ME, POST, 'c1')).rejects.toMatchObject({ response: { code: 'COMMENT_GONE' } });
    const off = make([[{ id: 'c1' }]], { allowComments: false });
    await expect(off.service.like(ME, POST, 'c1')).rejects.toMatchObject({ response: { code: 'COMMENT_GONE' } });
    expect(off.db.query).not.toHaveBeenCalled();
  });

  it('takes a like back from a post that has gone out of view, and tells nothing about it', async () => {
    const { service, db, sql } = make([[]], null);
    await expect(service.unlike(ME, POST, 'c1')).resolves.toEqual({ likeCount: 0, liked: false });
    expect(sql(0)).toContain('delete from showcase_comment_likes');
    expect(db.queryOne).not.toHaveBeenCalled();
  });
});

describe('CommentsService.previews', () => {
  const post = (id: string, over: Record<string, unknown> = {}) => ({
    id,
    userId: 'maker',
    allowComments: true,
    commentCount: 2,
    ...over,
  });

  it('asks nothing when no post on the page has been spoken on', async () => {
    const { service, db } = make([]);
    const previews = await service.previews(ME, [post('a', { commentCount: 0 }), post('b', { allowComments: false })]);
    expect(previews.size).toBe(0);
    expect(db.query).not.toHaveBeenCalled();
  });

  it('takes two queries for the whole page, and keeps each post to its own', async () => {
    const { service, db } = make([
      [row('a1', { showcase_id: 'a' }), row('b1', { showcase_id: 'b' })],
      [row('a2', { showcase_id: 'a', parent_id: 'a1' })],
    ]);
    const previews = await service.previews(ME, [post('a'), post('b', { userId: ME })]);
    expect(db.query).toHaveBeenCalledTimes(2);
    expect(previews.get('a')!.map((c) => c.id)).toEqual(['a1', 'a2']);
    expect(previews.get('b')!.map((c) => c.id)).toEqual(['b1']);
    expect(previews.get('a')![0].canRemove).toBe(false);
    expect(previews.get('b')![0].canRemove).toBe(true);
  });
});
