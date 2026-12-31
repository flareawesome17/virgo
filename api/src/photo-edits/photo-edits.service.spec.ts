import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Readable } from 'node:stream';
import type { DatabaseService } from '../database/database.service';
import type { QuotaService, ResolvedAccess } from '../quota/quota.service';
import type { StorageService } from '../storage/storage.service';
import { deflateSync } from 'node:zlib';
import { checkMatteModel, checkMattePng, checkRecipe, MAX_OBJECT_MATTES, MAX_RECIPE_BYTES, PhotoEditsService } from './photo-edits.service';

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
    const gone = new AbortController().signal;
    const source = await service.source('owner', KEY, gone);
    expect(source.contentType).toBe('image/jpeg');
    expect(source.size).toBe(4);
    // With the signal that stops it when the editor moves on to another photo.
    expect(storage.readStreamWithSize).toHaveBeenCalledWith(KEY, 0, { forDownload: true, signal: gone });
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

describe('PhotoEditsService versions', () => {
  const ID = '0b6f1c1e-4f53-4c55-9a43-4a3f0e6d2b11';
  const AT = new Date('2026-12-09T08:00:00Z');

  function versions({ access = 'owner' as ResolvedAccess, full = false, version = { key: KEY } as { key: string } | null } = {}) {
    const queries: { sql: string; params: readonly unknown[] }[] = [];
    const row = (params: readonly unknown[]) => ({
      id: ID,
      key: KEY,
      name: params[1] ?? 'Warm, soft',
      recipe: params[2] ? JSON.parse(String(params[2])) : { v: 1 },
      created_at: AT,
      updated_at: AT,
    });
    const db = {
      queryOne: jest.fn(async (sql: string, params: readonly unknown[]) => {
        queries.push({ sql, params });
        if (sql.includes('from user_files')) return { content_type: 'image/jpeg', size_bytes: '10' };
        if (sql.includes('insert into photo_edit_versions')) return full ? null : row(params);
        if (sql.includes('select key from photo_edit_versions')) return version;
        if (sql.includes('update photo_edit_versions')) return row(params);
        return null;
      }),
      query: jest.fn(async (sql: string, params: readonly unknown[]) => {
        queries.push({ sql, params });
        return sql.includes('from photo_edit_versions') ? [row([])] : [];
      }),
    } as unknown as DatabaseService;
    const quota = { accessForKey: jest.fn(async () => access) } as unknown as QuotaService;
    return { service: new PhotoEditsService(db, quota, {} as StorageService), queries };
  }

  it('lists a photo’s versions for anyone who may download it', async () => {
    const { service } = versions({ access: 'download' });
    await expect(service.versions('collab', KEY)).resolves.toEqual([
      { id: ID, key: KEY, name: 'Warm, soft', recipe: { v: 1 }, createdAt: AT.toISOString(), updatedAt: AT.toISOString() },
    ]);
  });

  it('saves a version with a tidied name, and only for a manager', async () => {
    const { service, queries } = versions({ access: 'manage' });
    const saved = await service.addVersion('manager', KEY, '  Black   and white ', { v: 1, mono: true });
    expect(saved).toMatchObject({ name: 'Black and white', recipe: { v: 1, mono: true } });
    const insert = queries.find((q) => q.sql.includes('insert into photo_edit_versions'));
    expect(insert?.params).toEqual([KEY, 'Black and white', JSON.stringify({ v: 1, mono: true }), 'manager', 50]);
    const { service: reader } = versions({ access: 'download' });
    await expect(reader.addVersion('collab', KEY, 'Mine', { v: 1 })).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('refuses a 51st version, an empty name and a long one', async () => {
    const { service } = versions({ full: true });
    await expect(service.addVersion('owner', KEY, 'One more', { v: 1 })).rejects.toThrow(/up to 50 versions/);
    await expect(service.addVersion('owner', KEY, '   ', { v: 1 })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.addVersion('owner', KEY, 'x'.repeat(81), { v: 1 })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('renames or updates a version after checking its photo', async () => {
    const { service, queries } = versions();
    await expect(service.updateVersion('owner', ID, { name: 'Cooler' })).resolves.toMatchObject({ name: 'Cooler' });
    const update = queries.find((q) => q.sql.includes('update photo_edit_versions'));
    expect(update?.params).toEqual([ID, 'Cooler', null]);
    await expect(service.updateVersion('owner', ID, {})).rejects.toBeInstanceOf(BadRequestException);
  });

  it('answers not found for a version that is gone, and refuses someone who cannot manage', async () => {
    const { service } = versions({ version: null });
    await expect(service.deleteVersion('owner', ID)).rejects.toBeInstanceOf(NotFoundException);
    const { service: reader, queries } = versions({ access: 'download' });
    await expect(reader.deleteVersion('collab', ID)).rejects.toBeInstanceOf(ForbiddenException);
    expect(queries.some((q) => q.sql.startsWith('delete'))).toBe(false);
  });
});

/** A PNG's bytes, made the way the editor makes a matte: one chunk of each kind. */
function png(width: number, height: number, { colour = 0, depth = 8, fill = 0 } = {}): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    return Buffer.concat([length, Buffer.from(type, 'latin1'), data, Buffer.alloc(4)]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = depth;
  header[9] = colour;
  const rows = Buffer.alloc((width + 1) * height, fill);
  for (let y = 0; y < height; y++) rows[y * (width + 1)] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

describe('photo mattes (Phase 6b)', () => {
  it('reads the size from a greyscale PNG', () => {
    const { width, height } = checkMattePng(png(1024, 683).toString('base64'));
    expect([width, height]).toEqual([1024, 683]);
  });

  it('refuses anything but a small 8-bit greyscale PNG', () => {
    expect(() => checkMattePng(png(64, 64, { colour: 2 }).toString('base64'))).toThrow(BadRequestException);
    expect(() => checkMattePng(png(64, 64, { depth: 16 }).toString('base64'))).toThrow(BadRequestException);
    expect(() => checkMattePng(png(1025, 64).toString('base64'))).toThrow(BadRequestException);
    expect(() => checkMattePng(Buffer.from('not a png at all, just some words').toString('base64'))).toThrow(BadRequestException);
    expect(() => checkMattePng('%%%')).toThrow(BadRequestException);
    expect(() => checkMattePng(42)).toThrow(BadRequestException);
    // Noise does not compress: well past 72 KB.
    const noisy = Buffer.alloc(120_000);
    for (let i = 0; i < noisy.length; i++) noisy[i] = (i * 7919) % 251;
    expect(() => checkMattePng(noisy.toString('base64'))).toThrow(BadRequestException);
  });

  it('keeps a matte from someone who may edit the photo', async () => {
    const { service, queries } = setup({ access: 'manage' });
    const bytes = png(512, 341, { fill: 255 });
    await expect(service.saveMatte('manager', KEY, 'subject', bytes.toString('base64'))).resolves.toMatchObject({ key: KEY, model: 'subject' });
    const insert = queries.find((q) => q.sql.includes('insert into photo_edit_mattes'));
    expect(insert?.params.slice(0, 4)).toEqual([KEY, 'subject', 512, 341]);
    expect(Buffer.isBuffer(insert?.params[4])).toBe(true);
    expect(insert?.params[5]).toBe('manager');
  });

  it('refuses a matte from someone who may only download, and an unknown model', async () => {
    const { service } = setup({ access: 'download' });
    const body = png(64, 64).toString('base64');
    await expect(service.saveMatte('collab', KEY, 'subject', body)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.saveMatte('collab', KEY, 'face', body)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('knows the people areas and object boxes the editor finds, and nothing else', () => {
    for (const model of ['subject', 'sky', 'person', 'hair', 'face-skin', 'body-skin', 'clothes', 'accessories', 'object-0a1b2c3d']) {
      expect(checkMatteModel(model)).toBe(model);
    }
    for (const model of ['background', 'people', 'eyes', 'object-', 'object-0A1B2C3D', 'object-0a1b2c3d4', 'object-xyz12345', '', 7]) {
      expect(() => checkMatteModel(model)).toThrow(BadRequestException);
    }
  });

  it('keeps an object matte, and trims the photo to the last few objects', async () => {
    const { service, queries } = setup({ access: 'manage' });
    const body = png(64, 64).toString('base64');
    await expect(service.saveMatte('manager', KEY, 'object-0a1b2c3d', body)).resolves.toMatchObject({ model: 'object-0a1b2c3d' });
    const trim = queries.find((q) => q.sql.includes('delete from photo_edit_mattes'));
    expect(trim?.params).toEqual([KEY, MAX_OBJECT_MATTES]);

    const people = setup({ access: 'manage' });
    await people.service.saveMatte('manager', KEY, 'hair', body);
    expect(people.queries.some((q) => q.sql.includes('delete from photo_edit_mattes'))).toBe(false);
  });

  it('answers null before a computer has found it, and the PNG after', async () => {
    const empty = setup({ access: 'download' });
    await expect(empty.service.matte('collab', KEY, 'sky')).resolves.toBeNull();

    const bytes = png(64, 48);
    const { service } = setup({ access: 'download' });
    const db = (service as unknown as { db: { queryOne: jest.Mock } }).db;
    db.queryOne.mockImplementation(async (sql: string) => {
      if (sql.includes('from user_files')) return { content_type: 'image/jpeg', size_bytes: '1' };
      if (sql.includes('from photo_edit_mattes')) return { width: 64, height: 48, png: bytes, made_at: new Date('2026-12-09T01:00:00Z') };
      return null;
    });
    await expect(service.matte('collab', KEY, 'sky')).resolves.toEqual({
      key: KEY,
      model: 'sky',
      width: 64,
      height: 48,
      png: bytes.toString('base64'),
      madeAt: '2026-12-09T01:00:00.000Z',
    });
  });

  it('refuses a view-only client the matte', async () => {
    const { service } = setup({ access: 'view' });
    await expect(service.matte('client', KEY, 'subject')).rejects.toBeInstanceOf(ForbiddenException);
  });
});

describe('lens choices (Phase 7)', () => {
  it('lists the person’s own choices, focal lengths as numbers', async () => {
    const { service } = setup();
    const db = (service as unknown as { db: { query: jest.Mock } }).db;
    db.query.mockResolvedValueOnce([
      { camera: 'sony|ilce-7m3', lens: 'Sony|FE 85mm f/1.8', focal: null },
      { camera: 'canon|canon eos r6', lens: 'Canon|Canon RF 24-105mm f/4L IS USM', focal: '35' },
    ]);
    await expect(service.lensChoices('owner')).resolves.toEqual([
      { camera: 'sony|ilce-7m3', lens: 'Sony|FE 85mm f/1.8', focal: null },
      { camera: 'canon|canon eos r6', lens: 'Canon|Canon RF 24-105mm f/4L IS USM', focal: 35 },
    ]);
    expect(db.query.mock.calls[0][1]).toEqual(['owner', 200]);
  });

  it('keeps a choice for the camera, keyed to the person', async () => {
    const { service, queries } = setup();
    await expect(service.saveLensChoice('owner', 'sony|ilce-7m3', 'Helios|Helios 44-2 58mm f/2', 58)).resolves.toEqual({
      camera: 'sony|ilce-7m3',
      lens: 'Helios|Helios 44-2 58mm f/2',
      focal: 58,
    });
    const insert = queries.find((q) => q.sql.includes('insert into photo_edit_lens_choices'));
    expect(insert?.params).toEqual(['owner', 'sony|ilce-7m3', 'Helios|Helios 44-2 58mm f/2', 58]);
  });

  it('forgets a camera’s choice when the lens is null', async () => {
    const { service, queries } = setup();
    await expect(service.saveLensChoice('owner', 'sony|ilce-7m3', null, null)).resolves.toBeNull();
    expect(queries.some((q) => q.sql.startsWith('delete from photo_edit_lens_choices'))).toBe(true);
  });

  it('refuses names that are not a camera or lens, and odd focal lengths', async () => {
    const { service } = setup();
    await expect(service.saveLensChoice('owner', 'x', 'Sony|FE', null)).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.saveLensChoice('owner', 'sony|a7', 'no bar here', null)).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.saveLensChoice('owner', 'sony|a7', 'Sony|FE 85mm', -5)).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.saveLensChoice('owner', 'sony|a7', 'Sony|FE 85mm', 'fifty')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('keeps to 200 cameras a person', async () => {
    const { service } = setup();
    (service as unknown as { db: { queryOne: jest.Mock } }).db.queryOne.mockResolvedValueOnce({ count: '200' });
    await expect(service.saveLensChoice('owner', 'sony|ilce-7m3', 'Sony|FE 85mm f/1.8', null)).rejects.toThrow('up to 200 cameras');
  });
});
