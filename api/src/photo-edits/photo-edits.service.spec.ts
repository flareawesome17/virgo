import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Readable } from 'node:stream';
import type { DatabaseService } from '../database/database.service';
import type { QuotaService, ResolvedAccess } from '../quota/quota.service';
import type { StorageService } from '../storage/storage.service';
import { checkRecipe, MAX_RECIPE_BYTES, PhotoEditsService } from './photo-edits.service';

const KEY = 'users/owner/albums/photo.jpg';

function setup({
  file = { content_type: 'image/jpeg', size_bytes: '1200' } as { content_type: string | null; size_bytes: string } | null,
  access = 'owner' as ResolvedAccess,
  saved = null as { recipe: Record<string, unknown>; updated_at: Date } | null,
} = {}) {
  const queries: { sql: string; params: readonly unknown[] }[] = [];
  const db = {
    queryOne: jest.fn(async (sql: string, params: readonly unknown[]) => {
      queries.push({ sql, params });
      if (sql.includes('from user_files')) return file;
      if (sql.includes('from photo_edits')) return saved;
      if (sql.includes('insert into photo_edits')) return { updated_at: new Date('2026-12-08T10:00:00Z') };
      return null;
    }),
    query: jest.fn(async (sql: string, params: readonly unknown[]) => {
      queries.push({ sql, params });
      return [];
    }),
  } as unknown as DatabaseService;
  const quota = { accessForKey: jest.fn(async () => access) } as unknown as QuotaService;
  const storage = {
    readStreamWithSize: jest.fn(async () => ({ stream: Readable.from([Buffer.from('jpeg')]), size: 4 })),
  } as unknown as StorageService;
  return { service: new PhotoEditsService(db, quota, storage), queries, storage };
}

describe('PhotoEditsService', () => {
  it('returns no recipe for a photo that was never edited', async () => {
    const { service } = setup();
    await expect(service.get('owner', KEY)).resolves.toEqual({ key: KEY, recipe: null, updatedAt: null });
  });

  it('returns the saved recipe', async () => {
    const { service } = setup({ saved: { recipe: { v: 1, exposure: 0.3 }, updated_at: new Date('2026-12-08T09:00:00Z') } });
    await expect(service.get('owner', KEY)).resolves.toEqual({
      key: KEY,
      recipe: { v: 1, exposure: 0.3 },
      updatedAt: '2026-12-08T09:00:00.000Z',
    });
  });

  it('lets someone with download access read an edit, but not change it', async () => {
    const { service } = setup({ access: 'download' });
    await expect(service.get('collab', KEY)).resolves.toMatchObject({ key: KEY });
    await expect(service.save('collab', KEY, { v: 1 })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.reset('collab', KEY)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('refuses a view-only client the edit and the original', async () => {
    const { service } = setup({ access: 'view' });
    await expect(service.get('client', KEY)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.source('client', KEY)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('lets a manager save, and stores who did', async () => {
    const { service, queries } = setup({ access: 'manage' });
    const result = await service.save('manager', KEY, { v: 1, exposure: 0.5 });
    expect(result).toEqual({ key: KEY, recipe: { v: 1, exposure: 0.5 }, updatedAt: '2026-12-08T10:00:00.000Z' });
    const insert = queries.find((q) => q.sql.includes('insert into photo_edits'));
    expect(insert?.params).toEqual([KEY, JSON.stringify({ v: 1, exposure: 0.5 }), 'manager']);
  });

  it('answers not found for a key with no recorded file', async () => {
    const { service } = setup({ file: null });
    await expect(service.get('owner', KEY)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('only edits photographs', async () => {
    const { service } = setup({ file: { content_type: 'video/mp4', size_bytes: '10' } });
    await expect(service.save('owner', KEY, { v: 1 })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses keys that try to leave the prefix', async () => {
    const { service } = setup();
    await expect(service.get('owner', 'users/owner/../other/x.jpg')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('streams the original with its type and size', async () => {
    const { service, storage } = setup();
    const source = await service.source('owner', KEY);
    expect(source.contentType).toBe('image/jpeg');
    expect(source.size).toBe(4);
    expect(storage.readStreamWithSize).toHaveBeenCalledWith(KEY);
  });

  it('resets by deleting the row', async () => {
    const { service, queries } = setup();
    await service.reset('owner', KEY);
    expect(queries.some((q) => q.sql.startsWith('delete from photo_edits'))).toBe(true);
  });
});

describe('checkRecipe', () => {
  it('takes a versioned object', () => {
    expect(checkRecipe({ v: 1, exposure: 1 })).toEqual({ v: 1, exposure: 1 });
  });

  it.each([null, 3, 'x', [], {}, { v: 0 }, { v: 1.5 }, { v: '1' }])('refuses %p', (value) => {
    expect(() => checkRecipe(value)).toThrow(BadRequestException);
  });

  it('refuses one too large to store', () => {
    expect(() => checkRecipe({ v: 1, note: 'x'.repeat(MAX_RECIPE_BYTES) })).toThrow(BadRequestException);
  });
});

describe('PhotoEditsService, many photos', () => {
  const mine = 'users/me/albums/a.jpg';
  const shared = 'users/owner/albums/b.jpg';
  const film = 'users/me/albums/c.mp4';

  function many(albumAccess: ResolvedAccess) {
    const queries: { sql: string; params: readonly unknown[] }[] = [];
    const listed = [
      { key: mine, user_id: 'me', album_id: 'a1', content_type: 'image/jpeg', recipe: { v: 1, exposure: 1 }, updated_at: new Date('2026-12-08T09:00:00Z') },
      { key: shared, user_id: 'owner', album_id: 'a2', content_type: 'image/jpeg', recipe: null, updated_at: null },
      { key: film, user_id: 'me', album_id: 'a1', content_type: 'video/mp4', recipe: null, updated_at: null },
    ];
    const db = {
      query: jest.fn(async (sql: string, params: readonly unknown[]) => {
        queries.push({ sql, params });
        if (sql.includes('from user_files f')) return listed.filter((row) => (params[0] as string[]).includes(row.key));
        return [];
      }),
      queryOne: jest.fn(async (sql: string, params: readonly unknown[]) => {
        queries.push({ sql, params });
        if (sql.includes('insert into photo_edits')) return { updated_at: new Date('2026-12-09T10:00:00Z') };
        return null;
      }),
    } as unknown as DatabaseService;
    const quota = { accessForAlbum: jest.fn(async () => albumAccess) } as unknown as QuotaService;
    const service = new PhotoEditsService(db, quota, {} as StorageService);
    return { service, queries, quota };
  }

  it('looks up the edits of the photos the caller may read, and skips the rest', async () => {
    const { service } = many(null);
    const edits = await service.lookup('me', [mine, shared, film, mine]);
    expect(edits).toEqual([{ key: mine, recipe: { v: 1, exposure: 1 }, updatedAt: '2026-12-08T09:00:00.000Z' }]);
  });

  it('asks about each album once', async () => {
    const { service, quota } = many('download');
    await service.lookup('me', [mine, shared]);
    expect(quota.accessForAlbum).toHaveBeenCalledTimes(1);
    expect(quota.accessForAlbum).toHaveBeenCalledWith('me', 'a2');
  });

  it('pastes onto the photos it may, and says why it skipped the others', async () => {
    const { service, queries } = many('download');
    const result = await service.saveMany('me', [
      { key: mine, recipe: { v: 1, contrast: 20 } },
      { key: shared, recipe: { v: 1, contrast: 20 } },
      { key: film, recipe: { v: 1, contrast: 20 } },
      { key: 'users/me/albums/gone.jpg', recipe: { v: 1 } },
    ]);
    expect(result.saved).toEqual([{ key: mine, recipe: { v: 1, contrast: 20 }, updatedAt: '2026-12-09T10:00:00.000Z' }]);
    expect(result.refused.map((r) => r.key)).toEqual([shared, film, 'users/me/albums/gone.jpg']);
    expect(queries.filter((q) => q.sql.includes('insert into photo_edits'))).toHaveLength(1);
  });

  it('lets a manager paste, and a null recipe puts a photo back', async () => {
    const { service, queries } = many('manage');
    const result = await service.saveMany('me', [{ key: shared, recipe: null }]);
    expect(result).toEqual({ saved: [{ key: shared, recipe: null, updatedAt: null }], refused: [] });
    expect(queries.some((q) => q.sql.startsWith('delete from photo_edits'))).toBe(true);
  });

  it('refuses the whole paste when a recipe is malformed', async () => {
    const { service, queries } = many('manage');
    await expect(service.saveMany('me', [{ key: mine, recipe: { v: 1 } }, { key: shared, recipe: [] }])).rejects.toBeInstanceOf(BadRequestException);
    expect(queries).toHaveLength(0);
  });

  it('refuses a key that tries to leave the prefix', async () => {
    const { service } = many('manage');
    await expect(service.saveMany('me', [{ key: '../x.jpg', recipe: { v: 1 } }])).rejects.toBeInstanceOf(BadRequestException);
  });
});
