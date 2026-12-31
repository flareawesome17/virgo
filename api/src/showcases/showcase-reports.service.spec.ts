import type { DatabaseService } from '../database/database.service';
import { ShowcaseReportsService } from './showcase-reports.service';
import type { ShowcasesService } from './showcases.service';

/**
 * Reporting a comment, as far as TypeScript decides it. Whose comments can be
 * reported is SQL, and was checked against a real PostgreSQL 18 with every
 * migration applied.
 */

const ME = 'me-1';
const POST = 'post-1';
const COMMENT = 'comment-1';

function make(filed: { id: string }[], showcase: { userId?: string; allowComments?: boolean } = {}) {
  const db = { query: jest.fn(async (_sql: string, _args?: unknown[]) => filed) };
  const showcases = { one: jest.fn(async () => ({ id: POST, userId: 'maker', allowComments: true, ...showcase })) };
  const service = new ShowcaseReportsService(db as unknown as DatabaseService, showcases as unknown as ShowcasesService);
  return { service, db };
}

describe('ShowcaseReportsService.reportComment', () => {
  it('copies the words, and sends a note only when there is one', async () => {
    const { service, db } = make([{ id: 'r1' }]);
    await expect(service.reportComment(ME, POST, COMMENT, 'harassment', '  ')).resolves.toEqual({ reported: true });
    const [sql, args] = db.query.mock.calls[0];
    expect(sql).toContain('c.body');
    expect(sql).toContain("on conflict (reporter_id, comment_id) where status = 'open'");
    expect(args).toEqual([COMMENT, ME, POST, 'harassment', null]);
  });

  it('answers one that cannot be reported as one that is not there', async () => {
    const { service } = make([]);
    await expect(service.reportComment(ME, POST, COMMENT, 'spam')).rejects.toMatchObject({ status: 404 });
  });

  it('with comments off, only whoever owns the post still can', async () => {
    const off = make([{ id: 'r1' }], { allowComments: false });
    await expect(off.service.reportComment(ME, POST, COMMENT, 'spam')).rejects.toMatchObject({ status: 404 });
    expect(off.db.query).not.toHaveBeenCalled();
    const mine = make([{ id: 'r1' }], { allowComments: false, userId: ME });
    await expect(mine.service.reportComment(ME, POST, COMMENT, 'spam')).resolves.toEqual({ reported: true });
  });
});
