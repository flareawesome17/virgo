import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { DatabaseService } from '../database/database.service';
import type { MailService } from '../mail/mail.service';
import {
  MEDIA_HEALTH_SQL,
  MediaAlertsService,
  type MediaHealth,
  problemsIn,
  type Workers,
  ZIP_HEALTH_SQL,
} from './media-alerts.service';
import { liveWorkersSql } from './worker-duty';

const TWO: Workers = { live: 2, known: 2, expected: 2 };

const FINE: MediaHealth = {
  photos_late: 0,
  films_late: 0,
  photos_too_late: 0,
  films_too_late: 0,
  photos_moving: 0,
  films_moving: 0,
  photos_failed: 0,
  photos_done: 40,
  zips_failed: 0,
  zips_done: 9,
  media: TWO,
  downloads: TWO,
  uploads: TWO,
};

/** The service over a changeable health and an ops_alerts table in memory. */
function harness(start: Partial<MediaHealth> = {}) {
  const now = { ...FINE, ...start };
  const alerts = new Map<string, { last_sent_at: Date | null; due: boolean }>();
  const db = {
    queryOne: jest.fn(async (sql: string) => {
      if (sql === MEDIA_HEALTH_SQL || sql === ZIP_HEALTH_SQL) return now;
      for (const [table, workers] of [
        ['media_workers', now.media],
        ['download_workers', now.downloads],
        ['upload_workers', now.uploads],
      ] as const) {
        if (sql === liveWorkersSql(table)) return { live: workers.live };
        if (sql.includes(table)) return { known: workers.known };
      }
      throw new Error(`Unexpected: ${sql}`);
    }),
    query: jest.fn(async (sql: string, params: unknown[] = []) => {
      const name = String(params[0]);
      if (sql.includes('from admin_users')) return [{ email: 'owner@virgo.test' }];
      if (sql.startsWith('insert into ops_alerts')) alerts.set(name, { last_sent_at: null, due: true });
      if (sql.startsWith('update ops_alerts')) alerts.set(name, { last_sent_at: new Date(), due: false });
      if (sql.startsWith('delete from ops_alerts')) alerts.delete(name);
      if (sql.startsWith('select name')) return [...alerts].map(([key, row]) => ({ name: key, ...row }));
      return [];
    }),
  };
  const send = jest.fn(async (_to: string, _email: { subject: string; text: string }) => true);
  const service = new MediaAlertsService(
    db as unknown as DatabaseService,
    { send } as unknown as MailService,
    {
      get: (name: string) =>
        String(
          { MEDIA_WORKERS: now.media, DOWNLOAD_WORKERS: now.downloads, UPLOAD_WORKERS: now.uploads }[
            name
          ]?.expected,
        ),
    } as unknown as ConfigService,
  );
  const subjects = () => send.mock.calls.map(([, email]) => email.subject);
  return { service, now, alerts, send, subjects };
}

beforeEach(() => {
  for (const level of ['log', 'warn', 'error'] as const) {
    jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
  }
});
afterEach(() => jest.restoreAllMocks());

describe('problemsIn', () => {
  it('finds nothing on an ordinary day', () => {
    expect(problemsIn(FINE).size).toBe(0);
  });

  it('would have found the outage of December 2026, however it showed', () => {
    expect([...problemsIn({ ...FINE, photos_late: 30 }).keys()]).toEqual(['photos-late']);
    expect([...problemsIn({ ...FINE, photos_failed: 12, photos_done: 12 }).keys()]).toEqual([
      'photos-failing',
    ]);
  });

  it('does not take a few unreadable files among many good ones for an outage', () => {
    expect(problemsIn({ ...FINE, photos_failed: 6, photos_done: 300 }).size).toBe(0);
    expect(problemsIn({ ...FINE, photos_failed: 4, photos_done: 4 }).size).toBe(0);
  });

  it('leaves a big upload alone while it is being worked through', () => {
    const wedding = { ...FINE, photos_late: 1800, photos_moving: 90, films_late: 12, films_moving: 4 };
    expect(problemsIn(wedding).size).toBe(0);
    // Unless some of it never gets its turn.
    expect([...problemsIn({ ...wedding, photos_too_late: 1, films_too_late: 1 }).keys()]).toEqual([
      'photos-late',
      'films-late',
    ]);
  });

  it.each([
    ['media', 'workers-down', 'No media worker'],
    ['downloads', 'download-workers-down', 'No download worker'],
    ['uploads', 'upload-workers-down', 'No upload worker'],
  ] as const)('counts the %s workers that should be there', (kind, problem, none) => {
    const found = (workers: Partial<Workers>) =>
      problemsIn({ ...FINE, [kind]: { ...TWO, ...workers } });
    expect([...found({ live: 1 }).keys()]).toEqual([problem]);
    expect(found({ live: 1 }).get(problem)).toContain('Only 1 of 2');
    expect(found({ live: 0 }).get(problem)).toContain(none);
    // A server that never had any is not missing one.
    expect(found({ live: 0, known: 0, expected: null }).size).toBe(0);
    expect(found({ live: 0, known: 1, expected: null }).size).toBe(1);
    // Nor is one whose owner turned them off.
    expect(found({ live: 0, known: 2, expected: 0 }).size).toBe(0);
  });

  it('tells zips that all fail from one album that does', () => {
    const zips = (zips_failed: number, zips_done: number) =>
      problemsIn({ ...FINE, zips_failed, zips_done }).get('zips-failing');
    expect(zips(4, 6)).toContain('4 of the 6');
    expect(zips(1, 1)).toBeUndefined();
    expect(zips(3, 30)).toBeUndefined();
  });
});

describe('MediaAlertsService', () => {
  it('emails once a problem lasts, and not again while it goes on', async () => {
    const { service, subjects } = harness({ photos_late: 12 });
    await service.check();
    expect(subjects()).toEqual([]);
    await service.check();
    await service.check();
    await service.check();
    expect(subjects()).toEqual(['Virgo: Photos are waiting too long for their thumbnails']);
  });

  it('reminds a day later', async () => {
    const { service, alerts, subjects } = harness({ photos_late: 12 });
    await service.check();
    await service.check();
    alerts.set('photos-late', { last_sent_at: new Date(0), due: true });
    await service.check();
    expect(subjects()).toHaveLength(2);
  });

  it('says when it is over, once it has stayed over', async () => {
    const { service, now, alerts, subjects } = harness({ media: { ...TWO, live: 0 } });
    await service.check();
    await service.check();
    now.media = TWO;
    await service.check();
    expect(subjects()).toHaveLength(1);
    await service.check();
    expect(subjects()).toEqual([
      'Virgo: A media worker has stopped',
      'Virgo: Fixed: A media worker has stopped',
    ]);
    expect(alerts.size).toBe(0);
  });

  it('says nothing about a moment', async () => {
    const { service, now, send } = harness({ media: { ...TWO, live: 0 } });
    await service.check();
    now.media = TWO;
    await service.check();
    now.media = { ...TWO, live: 0 };
    await service.check();
    expect(send).not.toHaveBeenCalled();
  });

  it('tries again when the email could not be sent', async () => {
    const { service, send, alerts } = harness({ photos_late: 1 });
    send.mockResolvedValueOnce(false);
    await service.check();
    await service.check();
    expect(alerts.get('photos-late')?.last_sent_at).toBeNull();
    await service.check();
    expect(send).toHaveBeenCalledTimes(2);
    expect(alerts.get('photos-late')?.last_sent_at).toBeInstanceOf(Date);
  });
});
