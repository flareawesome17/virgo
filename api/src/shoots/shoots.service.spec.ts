import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { DatabaseService } from '../database/database.service';
import type { StorageService } from '../storage/storage.service';
import { MAX_SHARES, ShootsService } from './shoots.service';

const ME = '00000000-0000-0000-0000-000000000001';
const SHARE = '11111111-1111-1111-1111-111111111111';
const copy = (n: number) => `users/${ME}/shoots/2026/12/${n}.jpg`;

function setup({
  owns = true,
  shares = 0,
  files = [] as string[],
  existing = [] as { local_id: string; key: string }[],
} = {}) {
  const calls: { sql: string; params: readonly unknown[] }[] = [];
  const txn: { sql: string; params: readonly unknown[] }[] = [];
  const db = {
    queryOne: jest.fn(async (sql: string, params: readonly unknown[] = []) => {
      calls.push({ sql, params });
      if (sql.startsWith('select id from shoot_shares')) return owns ? { id: SHARE } : null;
      if (sql.includes('count(*)::text as n')) return { n: String(shares) };
      if (sql.startsWith('insert into shoot_shares')) {
        return { id: SHARE, name: params[1], computer: params[2], photo_count: '0', created_at: new Date(0), updated_at: new Date(0) };
      }
      if (sql.startsWith('update shoot_share_items')) {
        return owns ? { flag: params[2] ?? 0, rating: params[3] ?? 0, marks_at: new Date('2026-12-13T08:00:00Z') } : null;
      }
      if (sql.startsWith('select now()')) return { now: new Date('2026-12-13T09:00:00Z') };
      return null;
    }),
    query: jest.fn(async (sql: string, params: readonly unknown[] = []) => {
      calls.push({ sql, params });
      if (sql.startsWith('select key from user_files')) return files.filter((key) => (params[0] as string[]).includes(key)).map((key) => ({ key }));
      if (sql.startsWith('select local_id::text, key from shoot_share_items')) return existing;
      if (sql.startsWith('select key from shoot_share_items')) return existing.map(({ key }) => ({ key }));
      return [];
    }),
    transaction: jest.fn(async (fn: (client: { query: (sql: string, params: unknown[]) => Promise<void> }) => Promise<void>) =>
      fn({ query: async (sql, params) => void txn.push({ sql, params }) }),
    ),
  } as unknown as DatabaseService;
  const storage = {
    deleteMany: jest.fn(async (_user: string, keys: readonly string[]) => ({ deleted: keys.length, failed: 0 })),
    mediaUrls: jest.fn(async (keys: (string | null)[]) => keys.map((key) => (key ? `https://media/${key}` : null))),
  } as unknown as StorageService;
  return { service: new ShootsService(db, storage), calls, txn, storage };
}

describe('ShootsService', () => {
  it('names the shoot and the computer it lives on', async () => {
    const { service, calls } = setup();
    await expect(service.create(ME, { name: '  Reyes wedding ', computer: 'STUDIO-PC' })).resolves.toMatchObject({
      name: 'Reyes wedding',
      computer: 'STUDIO-PC',
      photoCount: 0,
    });
    expect(calls.find((c) => c.sql.startsWith('insert'))?.params).toEqual([ME, 'Reyes wedding', 'STUDIO-PC']);
  });

  it('caps how many shoots are on the phone at once', async () => {
    const { service } = setup({ shares: MAX_SHARES });
    await expect(service.create(ME, { name: 'One more' })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses someone else’s shoot', async () => {
    const { service } = setup({ owns: false });
    await expect(service.items(ME, SHARE)).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.remove(ME, SHARE)).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.changes(ME, SHARE, null)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('only takes the person’s own editing copies', async () => {
    const { service } = setup({ files: [copy(1)] });
    const item = { localId: 7, key: `users/someone-else/shoots/x.jpg`, name: 'DSC_7.NEF' };
    await expect(service.putItems(ME, SHARE, [item])).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.putItems(ME, SHARE, [{ ...item, key: `users/${ME}/albums/x.jpg` }])).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.putItems(ME, SHARE, [{ ...item, key: copy(2) }])).rejects.toThrow('not finished uploading');
  });

  it('adds photos, and deletes the copy a new one replaces', async () => {
    const { service, txn, storage } = setup({
      files: [copy(1), copy(3)],
      existing: [{ local_id: '7', key: copy(2) }],
    });
    await expect(
      service.putItems(ME, SHARE, [
        { localId: 7, key: copy(3), name: 'DSC_7.NEF', flag: 1, rating: 9 },
        { localId: 8, key: copy(1), name: 'DSC_8.NEF', width: 2048, height: 1365 },
      ]),
    ).resolves.toEqual({ saved: 2, replaced: 1 });
    const inserted = txn.filter((c) => c.sql.includes('insert into shoot_share_items'));
    expect(inserted).toHaveLength(2);
    // Out-of-range stars are clamped, not refused: the computer's catalog decides.
    expect(inserted[0].params.slice(7)).toEqual([1, 5]);
    expect(storage.deleteMany).toHaveBeenCalledWith(ME, [copy(2)]);
  });

  it('deletes every copy when the shoot stops', async () => {
    const { service, storage, calls } = setup({ existing: [{ local_id: '7', key: copy(1) }, { local_id: '8', key: copy(2) }] });
    await expect(service.remove(ME, SHARE)).resolves.toEqual({ deleted: 2 });
    expect(storage.deleteMany).toHaveBeenCalledWith(ME, [copy(1), copy(2)]);
    expect(calls.some((c) => c.sql.startsWith('delete from shoot_shares'))).toBe(true);
  });

  it('records the phone’s picks and stars with a time the computer can ask after', async () => {
    const { service } = setup();
    await expect(service.setMarks(ME, SHARE, 7, { flag: -1 })).resolves.toEqual({
      localId: 7,
      flag: -1,
      rating: 0,
      marksAt: '2026-12-13T08:00:00.000Z',
    });
  });

  it('gives the server’s clock for the next ask', async () => {
    const { service } = setup();
    await expect(service.changes(ME, SHARE, 'not a date')).resolves.toEqual({ edits: [], marks: [], now: '2026-12-13T09:00:00.000Z' });
  });
});
