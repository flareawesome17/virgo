import type { DatabaseService } from '../database/database.service';
import type { QuotaService } from '../quota/quota.service';
import type { StorageService } from './storage.service';
import { UploadReservationSweepService } from './upload-reservation-sweep.service';

/**
 * Deleting uploads that were signed and never confirmed (migration 124).
 *
 * The one thing it must never do is delete a file somebody did confirm, so a
 * key with a user_files row only loses its reservation.
 */
function setup(
  expired: { key: string; upload_id: string | null }[],
  recorded: ReadonlySet<string> = new Set(),
) {
  const db = { query: jest.fn(async () => expired) };
  const quota = {
    isRecorded: jest.fn(async (key: string) => recorded.has(key)),
    releaseUpload: jest.fn(async () => undefined),
  };
  const storage = { discardHandoff: jest.fn(async () => undefined) };
  const sweep = new UploadReservationSweepService(
    db as unknown as DatabaseService,
    quota as unknown as QuotaService,
    storage as unknown as StorageService,
  );
  return { sweep, db, quota, storage };
}

describe('UploadReservationSweepService', () => {
  it('deletes an expired upload nobody confirmed, aborting its parts, and forgets it', async () => {
    const { sweep, storage, quota } = setup([
      { key: 'users/u/albums/a.jpg', upload_id: null },
      { key: 'users/u/albums/b.mp4', upload_id: 'up-1' },
    ]);

    await expect(sweep.sweep()).resolves.toBe(2);

    expect(storage.discardHandoff).toHaveBeenCalledWith({ key: 'users/u/albums/a.jpg', uploadId: null });
    expect(storage.discardHandoff).toHaveBeenCalledWith({ key: 'users/u/albums/b.mp4', uploadId: 'up-1' });
    expect(quota.releaseUpload).toHaveBeenCalledTimes(2);
  });

  it('keeps a file that was confirmed, late or not, and only drops its reservation', async () => {
    const { sweep, storage, quota } = setup(
      [{ key: 'users/u/albums/kept.jpg', upload_id: null }],
      new Set(['users/u/albums/kept.jpg']),
    );

    await expect(sweep.sweep()).resolves.toBe(0);

    expect(storage.discardHandoff).not.toHaveBeenCalled();
    expect(quota.releaseUpload).toHaveBeenCalledWith('users/u/albums/kept.jpg');
  });

  it('asks only for reservations past their expiry', async () => {
    const { sweep, db } = setup([]);
    await sweep.sweep();
    expect(db.query).toHaveBeenCalledWith(
      expect.stringMatching(/from upload_reservations\s+where expires_at < now\(\)/),
      [expect.any(Number)],
    );
  });

  it('never throws out of the cron job', async () => {
    const { sweep, db } = setup([]);
    db.query.mockRejectedValueOnce(new Error('connection reset'));
    await expect(sweep.sweep()).resolves.toBe(0);
  });
});
