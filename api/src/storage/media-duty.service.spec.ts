import { Logger } from '@nestjs/common';
import type { DatabaseService } from '../database/database.service';
import { MediaDutyService } from './media-duty.service';
import { beatSql } from './worker-duty';

function duty(live: (number | Error)[], isWorker = false) {
  const db = {
    queryOne: jest.fn(async () => {
      const next = live.length > 1 ? live.shift() : live[0];
      if (next instanceof Error) throw next;
      return { live: next };
    }),
    query: jest.fn(async (_sql: string, _params?: unknown[]) => []),
  };
  return { db, service: new MediaDutyService(db as unknown as DatabaseService, isWorker) };
}

beforeEach(() => {
  jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
  jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
});
afterEach(() => jest.restoreAllMocks());

describe('MediaDutyService', () => {
  it('has the API do the work while there is no worker', async () => {
    const { service } = duty([0]);
    await service.look();
    expect(service.mine).toBe(true);
  });

  it('has the API stand down for a worker, and step in when the last one goes', async () => {
    const { service } = duty([2, 1, 0]);
    await service.look();
    expect(service.mine).toBe(false);
    await service.look();
    expect(service.mine).toBe(false);
    await service.look();
    expect(service.mine).toBe(true);
  });

  it('does the work when it cannot tell, and keeps the last answer it had', async () => {
    const never = duty([new Error('gone')]);
    await never.service.look();
    expect(never.service.mine).toBe(true);

    const before = duty([1, new Error('gone')]);
    await before.service.look();
    await before.service.look();
    expect(before.service.mine).toBe(false);
  });

  it('keeps a worker on duty whatever happens to its beats', async () => {
    const { service, db } = duty([5], true);
    db.query.mockRejectedValueOnce(new Error('gone'));
    await service.look();
    expect(service.mine).toBe(true);
    await service.look();
    expect(db.query.mock.calls.filter(([sql]) => sql === beatSql('media_workers'))).toHaveLength(2);
    expect(db.queryOne).not.toHaveBeenCalled();
  });

  it('says a worker has stopped, and takes nothing more', async () => {
    const { service, db } = duty([0], true);
    await service.look();
    await service.onModuleDestroy();
    expect(service.mine).toBe(false);
    expect(db.query.mock.calls.at(-1)?.[0]).toMatch(/set stopped_at = now\(\)/);
  });

  it('leaves the workers table alone when it is the API that stops', async () => {
    const { service, db } = duty([0]);
    await service.look();
    await service.onModuleDestroy();
    expect(db.query).not.toHaveBeenCalled();
  });
});
