import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';

/** The most one preset's settings may weigh as JSON. A full import is under 8 KB; brush masks can add up to a recipe's 64 KB. */
export const MAX_SETTINGS_BYTES = 81_920;
/** The most its source note may weigh. */
export const MAX_SOURCE_BYTES = 4_096;
/** Presets one person may keep. Lightroom packs run to a few hundred. */
export const MAX_PRESETS_PER_USER = 3_000;
/** Presets one import may bring. */
export const MAX_IMPORT = 500;

export interface PhotoPreset {
  id: string;
  name: string;
  group: string;
  settings: Record<string, unknown>;
  source: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
}

export interface NewPreset {
  name: unknown;
  group: unknown;
  settings: unknown;
  source?: unknown;
}

export interface PresetChanges {
  name?: unknown;
  group?: unknown;
  settings?: unknown;
}

interface PresetRow {
  id: string;
  name: string;
  group_name: string;
  settings: Record<string, unknown>;
  source: Record<string, unknown> | null;
  created_at: Date;
  updated_at: Date;
}

const COLUMNS = 'id, name, group_name, settings, source, created_at, updated_at';

/**
 * A person's presets: their own and the ones they imported.
 *
 * Presets belong to a person, not an album, so only their owner ever sees or
 * changes one; every query is scoped by user_id and a preset of someone else
 * answers as not found.
 */
@Injectable()
export class PhotoPresetsService {
  constructor(private readonly db: DatabaseService) {}

  async list(userId: string): Promise<PhotoPreset[]> {
    const rows = await this.db.query<PresetRow>(
      `select ${COLUMNS} from photo_presets where user_id = $1 order by group_name, name, created_at`,
      [userId],
    );
    return rows.map(toPreset);
  }

  async create(userId: string, preset: NewPreset): Promise<PhotoPreset> {
    const [made] = await this.createMany(userId, [preset]);
    return made;
  }

  /**
   * Several at once, as an import brings them. All or none: a pack that
   * half-arrived would be harder to tidy than one that has to be tried again.
   */
  async createMany(userId: string, presets: readonly NewPreset[]): Promise<PhotoPreset[]> {
    if (presets.length === 0) return [];
    if (presets.length > MAX_IMPORT) {
      throw new BadRequestException(`Import up to ${MAX_IMPORT} presets at a time.`);
    }
    const checked = presets.map((preset) => ({
      name: checkName(preset.name, 'A preset'),
      group: checkName(preset.group, 'A preset group'),
      settings: checkSettings(preset.settings),
      source: checkSource(preset.source),
    }));
    const count = await this.db.queryOne<{ count: string }>(
      'select count(*)::text as count from photo_presets where user_id = $1',
      [userId],
    );
    if (Number(count?.count ?? 0) + checked.length > MAX_PRESETS_PER_USER) {
      throw new BadRequestException(
        `You can keep up to ${MAX_PRESETS_PER_USER.toLocaleString('en-US')} presets. Delete some to make room.`,
      );
    }
    const rows = await this.db.query<PresetRow>(
      `insert into photo_presets (user_id, name, group_name, settings, source)
       select $1, t.name, t.group_name, t.settings::jsonb, t.source::jsonb
         from unnest($2::text[], $3::text[], $4::text[], $5::text[])
           with ordinality as t(name, group_name, settings, source, position)
        order by t.position
       returning ${COLUMNS}`,
      [
        userId,
        checked.map((p) => p.name),
        checked.map((p) => p.group),
        checked.map((p) => JSON.stringify(p.settings)),
        checked.map((p) => (p.source ? JSON.stringify(p.source) : null)),
      ],
    );
    return rows.map(toPreset);
  }

  async update(userId: string, id: string, changes: PresetChanges): Promise<PhotoPreset> {
    const name = changes.name === undefined ? null : checkName(changes.name, 'A preset');
    const group = changes.group === undefined ? null : checkName(changes.group, 'A preset group');
    const settings = changes.settings === undefined ? null : JSON.stringify(checkSettings(changes.settings));
    const row = await this.db.queryOne<PresetRow>(
      `update photo_presets
          set name = coalesce($3, name),
              group_name = coalesce($4, group_name),
              settings = coalesce($5::jsonb, settings),
              updated_at = now()
        where id = $1 and user_id = $2
       returning ${COLUMNS}`,
      [id, userId, name, group, settings],
    );
    if (!row) throw new NotFoundException('That preset is not yours, or it was deleted.');
    return toPreset(row);
  }

  /** Deletes the caller's presets among `ids`; others' are left alone, quietly. */
  async remove(userId: string, ids: readonly string[]): Promise<{ deleted: number }> {
    if (ids.length === 0) return { deleted: 0 };
    const rows = await this.db.query<{ id: string }>(
      'delete from photo_presets where user_id = $1 and id = any($2::uuid[]) returning id',
      [userId, ids],
    );
    return { deleted: rows.length };
  }
}

function toPreset(row: PresetRow): PhotoPreset {
  return {
    id: row.id,
    name: row.name,
    group: row.group_name,
    settings: row.settings,
    source: row.source,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
}

/** A name as shown in the list: trimmed, one line, 1–120 characters. */
export function checkName(value: unknown, what: string): string {
  if (typeof value !== 'string') throw new BadRequestException(`${what} needs a name.`);
  const name = value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!name) throw new BadRequestException(`${what} needs a name.`);
  if (name.length > 120) throw new BadRequestException(`${what}’s name can be up to 120 characters.`);
  return name;
}

/**
 * A preset's settings as stored: a plain, versioned object of a sane size.
 * The shape belongs to the apps, as a recipe's does.
 */
export function checkSettings(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new BadRequestException('A preset’s settings have to be an object.');
  }
  const object = value as Record<string, unknown>;
  if (typeof object.v !== 'number' || !Number.isInteger(object.v) || object.v < 1) {
    throw new BadRequestException('A preset has to say which version it is.');
  }
  if (Buffer.byteLength(JSON.stringify(object), 'utf8') > MAX_SETTINGS_BYTES) {
    throw new BadRequestException('That preset is too large to save.');
  }
  return object;
}

function checkSource(value: unknown): Record<string, unknown> | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new BadRequestException('A preset’s source has to be an object.');
  }
  if (Buffer.byteLength(JSON.stringify(value), 'utf8') > MAX_SOURCE_BYTES) {
    throw new BadRequestException('That preset’s import notes are too long.');
  }
  return value as Record<string, unknown>;
}
