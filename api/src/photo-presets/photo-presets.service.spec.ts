import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { DatabaseService } from '../database/database.service';
import {
  MAX_IMPORT,
  MAX_PRESETS_PER_USER,
  MAX_SETTINGS_BYTES,
  PhotoPresetsService,
  checkName,
  checkSettings,
} from './photo-presets.service';

const NOW = new Date('2026-12-09T10:00:00Z');
const ID = '5b0f2c1e-8a8e-4d55-9b7e-3a7b0b0f8c11';

function setup({ count = 0, updated = true } = {}) {
  const queries: { sql: string; params: readonly unknown[] }[] = [];
  const db = {
    query: jest.fn(async (sql: string, params: readonly unknown[]) => {
      queries.push({ sql, params });
      if (sql.startsWith('insert into photo_presets')) {
        const [, names, groups, settings, sources] = params as [string, string[], string[], string[], (string | null)[]];
        return names.map((name, i) => ({
          id: `id-${i}`,
          name,
          group_name: groups[i],
          settings: JSON.parse(settings[i]),
          source: sources[i] ? JSON.parse(sources[i] as string) : null,
          created_at: NOW,
          updated_at: NOW,
        }));
      }
      if (sql.startsWith('delete from photo_presets')) return [{ id: ID }];
      return [];
    }),
    queryOne: jest.fn(async (sql: string, params: readonly unknown[]) => {
      queries.push({ sql, params });
      if (sql.includes('count(*)')) return { count: String(count) };
      if (sql.startsWith('update photo_presets') && updated) {
        return { id: ID, name: 'Renamed', group_name: 'Yours', settings: { v: 1 }, source: null, created_at: NOW, updated_at: NOW };
      }
      return null;
    }),
  } as unknown as DatabaseService;
  return { service: new PhotoPresetsService(db), queries };
}

describe('PhotoPresetsService', () => {
  it('saves a preset of the caller’s, tidying its name', async () => {
    const { service, queries } = setup();
    const made = await service.create('me', { name: '  Warm,\n soft ', group: 'Yours', settings: { v: 1, groups: ['light'] } });
    expect(made).toEqual({
      id: 'id-0',
      name: 'Warm, soft',
      group: 'Yours',
      settings: { v: 1, groups: ['light'] },
      source: null,
      createdAt: NOW.toISOString(),
      updatedAt: NOW.toISOString(),
    });
    expect(queries.find((q) => q.sql.startsWith('insert'))?.params[0]).toBe('me');
  });

  it('imports a pack in one statement, in order, with its notes', async () => {
    const { service, queries } = setup();
    const made = await service.createMany('me', [
      { name: 'Golden 01', group: 'Imported · Wedding Pack', settings: { v: 1 }, source: { file: 'Golden 01.xmp' } },
      { name: 'Golden 02', group: 'Imported · Wedding Pack', settings: { v: 1 } },
    ]);
    expect(made.map((p) => p.name)).toEqual(['Golden 01', 'Golden 02']);
    expect(made[0].source).toEqual({ file: 'Golden 01.xmp' });
    expect(queries.filter((q) => q.sql.startsWith('insert'))).toHaveLength(1);
  });

  it('refuses an import that would pass the limit, and saves none of it', async () => {
    const { service, queries } = setup({ count: MAX_PRESETS_PER_USER - 1 });
    await expect(
      service.createMany('me', [
        { name: 'a', group: 'g', settings: { v: 1 } },
        { name: 'b', group: 'g', settings: { v: 1 } },
      ]),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(queries.some((q) => q.sql.startsWith('insert'))).toBe(false);
  });

  it('refuses an import that is too big for one request', async () => {
    const { service } = setup();
    const many = Array.from({ length: MAX_IMPORT + 1 }, () => ({ name: 'a', group: 'g', settings: { v: 1 } }));
    await expect(service.createMany('me', many)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses the whole import when one preset is malformed', async () => {
    const { service, queries } = setup();
    await expect(
      service.createMany('me', [
        { name: 'a', group: 'g', settings: { v: 1 } },
        { name: 'b', group: 'g', settings: [] },
      ]),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(queries).toHaveLength(0);
  });

  it('updates only the caller’s own preset', async () => {
    const { service, queries } = setup();
    await expect(service.update('me', ID, { name: 'Renamed' })).resolves.toMatchObject({ name: 'Renamed' });
    const update = queries.find((q) => q.sql.startsWith('update'));
    expect(update?.params).toEqual([ID, 'me', 'Renamed', null, null]);
    const { service: other } = setup({ updated: false });
    await expect(other.update('someone', ID, { name: 'x' })).rejects.toBeInstanceOf(NotFoundException);
  });

  it('deletes only among the caller’s presets', async () => {
    const { service, queries } = setup();
    await expect(service.remove('me', [ID])).resolves.toEqual({ deleted: 1 });
    expect(queries[0].params).toEqual(['me', [ID]]);
    await expect(service.remove('me', [])).resolves.toEqual({ deleted: 0 });
  });
});

describe('checkName', () => {
  it.each([undefined, 3, '', '   ', '\n\t'])('refuses %p', (value) => {
    expect(() => checkName(value, 'A preset')).toThrow(BadRequestException);
  });

  it('refuses a name past 120 characters', () => {
    expect(() => checkName('x'.repeat(121), 'A preset')).toThrow(BadRequestException);
    expect(checkName('x'.repeat(120), 'A preset')).toHaveLength(120);
  });
});

describe('checkSettings', () => {
  it.each([null, 'x', [], {}, { v: 0 }, { v: '1' }])('refuses %p', (value) => {
    expect(() => checkSettings(value)).toThrow(BadRequestException);
  });

  it('refuses settings too large to store', () => {
    expect(() => checkSettings({ v: 1, crs: 'x'.repeat(MAX_SETTINGS_BYTES) })).toThrow(BadRequestException);
  });
});
