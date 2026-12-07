import type { DatabaseService } from '../database/database.service';
import { QuotaService } from './quota.service';

/**
 * A thumbnail or poster has no row of its own and sits under its uploader's
 * prefix. For a collaborator's upload into someone else's album, that prefix
 * is the collaborator's — and it must stop meaning anything once they are
 * removed from the album.
 */
const COLLAB = 'collab-1';
const OWNER = 'owner-1';
const ORIGINAL = `users/${COLLAB}/albums/2026/12/abc.jpg`;
const THUMB = `users/${COLLAB}/albums/2026/12/abc-thumb.webp`;

function quotaWhere(stillInAlbum: boolean) {
  const queryOne = jest.fn(async (sql: string, params: unknown[]) => {
    if (sql.includes('where key = $1')) {
      return params[0] === ORIGINAL ? { user_id: OWNER, album_id: 'album-1' } : null;
    }
    if (sql.includes('thumb_key = $1 or poster_key = $1')) {
      return params[0] === THUMB ? { user_id: OWNER, album_id: 'album-1' } : null;
    }
    if (sql.includes('from albums a')) {
      if (params[0] === OWNER) return { owner: true, media_access: null };
      return stillInAlbum ? { owner: false, media_access: 'manage' } : null;
    }
    throw new Error(`Unexpected queryOne: ${sql}`);
  });
  return new QuotaService({ queryOne } as unknown as DatabaseService);
}

describe('QuotaService.accessForKey and renditions', () => {
  it('refuses a removed collaborator their upload’s thumbnail', async () => {
    const quota = quotaWhere(false);
    await expect(quota.accessForKey(COLLAB, THUMB)).resolves.toBeNull();
    await expect(quota.accessForKey(COLLAB, ORIGINAL)).resolves.toBeNull();
  });

  it('answers by the album while they are still in it', async () => {
    await expect(quotaWhere(true).accessForKey(COLLAB, THUMB)).resolves.toBe('manage');
  });

  it('lets the album owner at it', async () => {
    await expect(quotaWhere(false).accessForKey(OWNER, THUMB)).resolves.toBe('owner');
  });

  it('still answers an upload in flight by its prefix', async () => {
    const quota = quotaWhere(false);
    await expect(
      quota.accessForKey(COLLAB, `users/${COLLAB}/albums/2026/12/new.jpg`),
    ).resolves.toBe('owner');
    // An orphaned rendition, whose file is gone, is its uploader's to tidy.
    await expect(
      quota.accessForKey(COLLAB, `users/${COLLAB}/albums/2026/12/gone-thumb.webp`),
    ).resolves.toBe('owner');
  });
});
