import { BadRequestException, ConflictException, ForbiddenException, Logger } from '@nestjs/common';
import type { DatabaseService } from '../database/database.service';
import type { QuotaService } from '../quota/quota.service';
import type { DownloadCacheService } from './download-cache.service';
import type { MediaLinkService } from './media-link.service';
import { PhotoReplaceService } from './photo-replace.service';
import type { StorageConfig } from './storage.config';
import type { StorageService } from './storage.service';
import type { ThumbnailsService } from './thumbnails.service';

const ME = '11111111-1111-1111-1111-111111111111';
const OWNER = '22222222-2222-2222-2222-222222222222';
const KEY = `users/${OWNER}/albums/2026/12/photo.cr3`;
const UPLOAD = `users/${ME}/albums/2026/12/edit.jpg`;

function harness(over: {
  access?: string | null;
  recorded?: boolean;
  reservation?: { user_id: string; size_bytes: string } | null;
  head?: { size: number; contentType: string | null; versionId: string | null } | null;
  row?: Record<string, unknown> | null;
  updated?: number;
  replaceFails?: boolean;
} = {}) {
  const jpeg = Buffer.alloc(1200, 7);
  const storage = {
    headUpload: jest.fn(async () =>
      over.head === undefined ? { size: 1200, contentType: 'image/jpeg', versionId: 'up-v1' } : over.head,
    ),
    readHead: jest.fn(async () => jpeg),
    replaceOriginal: jest.fn(async () => {
      if (over.replaceFails) throw new Error('the stored file is 5 bytes, not the 9000 that were converted');
      return { previousVersionId: 'orig-v1', etag: 'new-etag' };
    }),
    restoreVersion: jest.fn(async () => undefined),
    deleteVersion: jest.fn(async (_key: string, _version: string) => true),
    deleteKeys: jest.fn(async () => new Set<string>()),
  };
  const sql: string[] = [];
  const clientQuery = jest.fn(async (text: string, _params?: unknown[]) => {
    sql.push(text);
    return { rowCount: text.includes('update user_files') ? (over.updated ?? 1) : 0, rows: [] };
  });
  const db = {
    queryOne: jest.fn(async (text: string) => {
      if (text.includes('from upload_reservations')) {
        return over.reservation === undefined ? { user_id: OWNER, size_bytes: '1200' } : over.reservation;
      }
      if (text.includes('select display_widths')) return { display_widths: [1024] };
      if (text.includes('from user_files')) {
        return over.row === undefined
          ? {
              user_id: OWNER,
              album_id: 'album-1',
              size_bytes: '9000',
              content_type: 'image/x-canon-cr3',
              original_name: 'IMG_0001.CR3',
              display_widths: [1024, 2048],
            }
          : over.row;
      }
      return null;
    }),
    query: jest.fn(async () => []),
    transaction: jest.fn(async (fn: (client: { query: typeof clientQuery }) => Promise<unknown>) =>
      fn({ query: clientQuery }),
    ),
  };
  const quota = {
    isRecorded: jest.fn(async () => over.recorded ?? false),
    accessForKey: jest.fn(async () => (over.access === undefined ? 'manage' : over.access)),
    assertCanStore: jest.fn(async () => undefined),
    releaseUpload: jest.fn(async () => undefined),
  };
  const thumbs = { generate: jest.fn(async () => 'thumb') };
  const mediaLink = { removeDisplayCopies: jest.fn(async () => undefined) };
  const cache = { forget: jest.fn(async () => undefined) };
  const config = { isPublicKey: jest.fn(() => false) };
  const service = new PhotoReplaceService(
    storage as unknown as StorageService,
    config as unknown as StorageConfig,
    db as unknown as DatabaseService,
    quota as unknown as QuotaService,
    thumbs as unknown as ThumbnailsService,
    mediaLink as unknown as MediaLinkService,
    cache as unknown as DownloadCacheService,
  );
  return { service, storage, db, quota, thumbs, mediaLink, cache, clientQuery, sql, jpeg };
}

describe('PhotoReplaceService', () => {
  beforeAll(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  });

  it('puts the edited JPEG under the photo’s key and deletes the original and the upload', async () => {
    const h = harness();
    await expect(h.service.replace(ME, KEY, UPLOAD)).resolves.toEqual({
      exists: true,
      size: 1200,
      contentType: 'image/jpeg',
    });
    expect(h.storage.replaceOriginal).toHaveBeenCalledWith(KEY, h.jpeg, 'image/jpeg', 9000);
    // No way back: the original's version and the upload are deleted.
    expect(h.storage.deleteVersion).toHaveBeenCalledWith(KEY, 'orig-v1');
    expect(h.storage.deleteVersion).toHaveBeenCalledWith(UPLOAD, 'up-v1');
    expect(h.quota.releaseUpload).toHaveBeenCalledWith(UPLOAD);
    expect(h.cache.forget).toHaveBeenCalledWith(KEY);
  });

  it('updates the row, bumps the revision and drops the edits now in the pixels', async () => {
    const h = harness();
    await h.service.replace(ME, KEY, UPLOAD);
    const update = h.clientQuery.mock.calls.find(([text]) => text.includes('update user_files'));
    expect(update?.[0]).toContain('revision = revision + 1');
    expect(update?.[0]).toContain('and size_bytes = $6');
    expect(update?.[1]).toEqual([KEY, 1200, 'new-etag', 'photo.cr3', 'IMG_0001.jpg', 9000]);
    expect(h.sql.some((text) => text.includes('delete from photo_edits where'))).toBe(true);
    expect(h.sql.some((text) => text.includes('delete from photo_edit_mattes'))).toBe(true);
    expect(h.sql.some((text) => text.includes('delete from photo_edit_versions'))).toBe(true);
  });

  it('makes the previews again from the JPEG and removes display widths no longer made', async () => {
    const h = harness();
    await h.service.replace(ME, KEY, UPLOAD);
    expect(h.thumbs.generate).toHaveBeenCalledWith(KEY, 'image/jpeg', 1200, {}, { source: h.jpeg });
    expect(h.mediaLink.removeDisplayCopies).toHaveBeenCalledWith(KEY, [2048]);
  });

  it('refuses someone who may not delete the photo, before touching anything', async () => {
    const h = harness({ access: 'upload' });
    await expect(h.service.replace(ME, KEY, UPLOAD)).rejects.toBeInstanceOf(ForbiddenException);
    expect(h.storage.replaceOriginal).not.toHaveBeenCalled();
  });

  it('refuses an upload that is already a photo in an album', async () => {
    const h = harness({ recorded: true });
    await expect(h.service.replace(ME, KEY, UPLOAD)).rejects.toBeInstanceOf(BadRequestException);
    expect(h.storage.replaceOriginal).not.toHaveBeenCalled();
  });

  it('refuses an upload the caller did not ask a ticket for', async () => {
    const h = harness({ reservation: null });
    await expect(h.service.replace(ME, KEY, UPLOAD)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses a ticket asked of a different album owner', async () => {
    const h = harness({ reservation: { user_id: ME, size_bytes: '1200' } });
    await expect(h.service.replace(ME, KEY, UPLOAD)).rejects.toBeInstanceOf(BadRequestException);
    expect(h.storage.replaceOriginal).not.toHaveBeenCalled();
  });

  it('refuses anything but a JPEG, and an upload that arrived short', async () => {
    const png = harness({ head: { size: 1200, contentType: 'image/png', versionId: null } });
    await expect(png.service.replace(ME, KEY, UPLOAD)).rejects.toBeInstanceOf(BadRequestException);
    const short = harness({ head: { size: 900, contentType: 'image/jpeg', versionId: null } });
    await expect(short.service.replace(ME, KEY, UPLOAD)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses a film or a file not in an album', async () => {
    const film = harness({ row: { user_id: OWNER, album_id: 'a', size_bytes: '9000', content_type: 'video/mp4', original_name: null, display_widths: null } });
    await expect(film.service.replace(ME, KEY, UPLOAD)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('asks the owner’s storage for the difference when the edit is larger', async () => {
    const h = harness({
      head: { size: 12000, contentType: 'image/jpeg', versionId: null },
      reservation: { user_id: OWNER, size_bytes: '12000' },
    });
    h.storage.readHead.mockResolvedValueOnce(Buffer.alloc(12000));
    await h.service.replace(ME, KEY, UPLOAD);
    expect(h.quota.assertCanStore).toHaveBeenCalledWith(OWNER, 3000, 'album-owner', UPLOAD);
    // No version id on the upload: deleted by key instead.
    expect(h.storage.deleteKeys).toHaveBeenCalledWith([UPLOAD], expect.any(String));
  });

  it('says the photo changed when the stored file is not the one the row describes', async () => {
    const h = harness({ replaceFails: true });
    await expect(h.service.replace(ME, KEY, UPLOAD)).rejects.toBeInstanceOf(ConflictException);
    expect(h.storage.deleteVersion).not.toHaveBeenCalled();
  });

  it('puts the original back when the row changed while the bytes went over', async () => {
    const h = harness({ updated: 0 });
    await expect(h.service.replace(ME, KEY, UPLOAD)).rejects.toBeInstanceOf(ConflictException);
    expect(h.storage.restoreVersion).toHaveBeenCalledWith(KEY, 'orig-v1');
    expect(h.storage.deleteVersion).not.toHaveBeenCalledWith(KEY, 'orig-v1');
  });

  it('leaves the original’s bytes to the sweep when the bucket will not delete them now', async () => {
    const h = harness();
    h.storage.deleteVersion.mockImplementation(async (key: string) => key !== KEY);
    await h.service.replace(ME, KEY, UPLOAD);
    expect(h.db.query).toHaveBeenCalledWith(expect.stringContaining('insert into replaced_versions'), [KEY, 'orig-v1']);
  });
});
