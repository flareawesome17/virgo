import { EventEmitter } from 'node:events';
import type { Response } from 'express';
import type { DatabaseService } from '../database/database.service';
import {
  DOWNLOADS_PAUSED_MESSAGE,
  DownloadAllowanceService,
  FAIR_USE_MULTIPLE,
  filesReached,
  formatGb,
  isResumedRange,
  monthKey,
  monthStart,
  nextMonthStart,
  rangeStart,
  resetsOn,
} from './download-allowance.service';
import { PLAN_CATALOGUE, PLAN_LIMITS } from './quota.config';

/**
 * The monthly client-download allowance.
 *
 * Two counts: deliveries (each file once a month) against the allowance, and
 * every byte sent against a fair-use ceiling ten times higher. Every client
 * download is gated by this, so the properties that matter most are the
 * failure ones: a counter that cannot be read or written lets the download
 * through, and nothing a client sees names the photographer's plan.
 */

const GB = 1024 ** 3;
const TB = 1024 ** 4;
const OWNER = '11111111-1111-4111-8111-111111111111';
const NOW = new Date('2026-10-17T08:30:00Z');
const FREE = 45 * GB;

interface MonthRow {
  plan?: string | null;
  name?: string | null;
  delivered?: number;
  sent?: number;
  extra?: number;
}

/** A service over one owner's month, which `queryOne` answers the figures of. */
function serviceOver(
  row: MonthRow | null,
) {
  const queryOne = jest.fn(async (_sql: string, _params: unknown[]) =>
    row === null
      ? null
      : {
          plan: row.plan ?? 'free',
          name: row.name ?? 'Andrea Santos',
          delivered: String(row.delivered ?? 0),
          sent: String(row.sent ?? 0),
          extra: String(row.extra ?? 0),
        },
  );
  const query = jest.fn(async (_sql: string, _params: unknown[]) => []);
  const service = new DownloadAllowanceService({ queryOne, query } as unknown as DatabaseService);
  // The warning is the point of failing open; keep it out of the test output.
  jest
    .spyOn((service as unknown as { logger: { warn: () => void } }).logger, 'warn')
    .mockImplementation(() => undefined);
  return { service, query, queryOne };
}

function failingDb() {
  const boom = jest.fn(async () => {
    throw new Error('relation "download_usage" does not exist');
  });
  const service = new DownloadAllowanceService({
    queryOne: boom,
    query: boom,
  } as unknown as DatabaseService);
  jest
    .spyOn((service as unknown as { logger: { warn: () => void } }).logger, 'warn')
    .mockImplementation(() => undefined);
  return service;
}

describe('DownloadAllowanceService.recordSent', () => {
  it('adds what was sent to the month in one atomic upsert', async () => {
    const { service, query } = serviceOver(null);

    await service.recordSent(OWNER, 5_000_000.7, NOW);

    expect(query).toHaveBeenCalledTimes(1);
    const [sql, params] = query.mock.calls[0];
    expect(sql).toMatch(/on conflict \(user_id, month\)/);
    expect(sql).toMatch(/bytes = download_usage\.bytes \+ excluded\.bytes/);
    expect(params).toEqual([OWNER, '2026-10-01', 5_000_000]);
  });

  it('writes nothing for nothing sent', async () => {
    const { service, query } = serviceOver(null);
    for (const bytes of [0, -10, Number.NaN]) await service.recordSent(OWNER, bytes, NOW);
    expect(query).not.toHaveBeenCalled();
  });

  it('never throws, so a counter failure cannot fail a download', async () => {
    await expect(failingDb().recordSent(OWNER, 10, NOW)).resolves.toBeUndefined();
  });
});

describe('DownloadAllowanceService.recordDelivered', () => {
  it('counts the files in one statement that skips any already delivered this month', async () => {
    const { service, query } = serviceOver(null);

    await service.recordDelivered(
      OWNER,
      [
        { key: 'users/u/a.jpg', bytes: 12_000_000.4 },
        { key: 'users/u/b.jpg', bytes: 9_000_000 },
        // The same file twice in one batch counts once.
        { key: 'users/u/a.jpg', bytes: 12_000_000 },
      ],
      NOW,
    );

    expect(query).toHaveBeenCalledTimes(1);
    const [sql, params] = query.mock.calls[0];
    expect(sql).toMatch(/insert into download_deliveries/);
    expect(sql).toMatch(/on conflict \(user_id, month, file_key\) do nothing/);
    expect(sql).toMatch(/delivered_bytes = download_usage\.delivered_bytes \+ excluded\.delivered_bytes/);
    expect(params).toEqual([
      OWNER,
      '2026-10-01',
      ['users/u/a.jpg', 'users/u/b.jpg'],
      [12_000_000, 9_000_000],
    ]);
  });

  it('writes nothing for no files, and never throws', async () => {
    const { service, query } = serviceOver(null);
    await service.recordDelivered(OWNER, [], NOW);
    expect(query).not.toHaveBeenCalled();
    await expect(failingDb().recordDelivered(OWNER, [{ key: 'k', bytes: 1 }], NOW)).resolves.toBeUndefined();
  });
});

describe('DownloadAllowanceService.setExtra', () => {
  it("replaces this month's extra, clears the alert stamps, and answers the new standing", async () => {
    const m = serviceOver({ delivered: FREE, extra: 30 * GB });

    const usage = await m.service.setExtra(OWNER, 30 * GB + 0.5, 'admin-1', NOW);

    const [sql, params] = m.query.mock.calls[0];
    expect(sql).toMatch(/extra_bytes = excluded\.extra_bytes/);
    expect(sql).toMatch(/warned_at = null,\s+paused_at = null/);
    expect(params).toEqual([OWNER, '2026-10-01', 30 * GB, 'admin-1']);
    expect(usage).toMatchObject({ limitBytes: 75 * GB, paused: false, extraBytes: 30 * GB });
  });
});

describe('which files a zip download reached', () => {
  // Three files in zip order, about 128 bytes of entry overhead before each.
  const FILES = [
    { key: 'a', size: 1_000 },
    { key: 'b', size: 1_000 },
    { key: 'c', size: 1_000 },
  ];

  it('counts the files whose bytes went out, and none after', () => {
    expect(filesReached(FILES, 0, 500).map((f) => f.key)).toEqual(['a']);
    // Into b's entry, not yet to c.
    expect(filesReached(FILES, 0, 1_300).map((f) => f.key)).toEqual(['a', 'b']);
    expect(filesReached(FILES, 0, 10_000).map((f) => f.key)).toEqual(['a', 'b', 'c']);
  });

  it('counts a resume from where it starts', () => {
    // From the middle of b's bytes to the end.
    expect(filesReached(FILES, 1_700, 2_000).map((f) => f.key)).toEqual(['b', 'c']);
  });

  it('gives each file its own size, and nothing for nothing sent', () => {
    expect(filesReached(FILES, 0, 10_000)).toEqual([
      { key: 'a', bytes: 1_000 },
      { key: 'b', bytes: 1_000 },
      { key: 'c', bytes: 1_000 },
    ]);
    expect(filesReached(FILES, 0, 0)).toEqual([]);
  });
});

describe('rangeStart', () => {
  it('reads where a Range request starts', () => {
    expect(rangeStart('bytes=500-', 2_000)).toBe(500);
    expect(rangeStart('bytes=500-999', 2_000)).toBe(500);
    expect(rangeStart('bytes=-500', 2_000)).toBe(1_500);
    for (const range of [undefined, '', 'items=5-']) expect(rangeStart(range, 2_000)).toBe(0);
  });
});

describe('sizes and the reset day', () => {
  it('writes them the way the apps do', () => {
    expect(formatGb(30 * GB)).toBe('30 GB');
    expect(formatGb(24.4 * GB)).toBe('24 GB');
    expect(formatGb(7.46 * GB)).toBe('7.5 GB');
    // 04:00 on November 1 in Manila: November has begun there, so the next
    // reset is December 1. Counted in UTC it was still October.
    expect(resetsOn(new Date('2026-10-31T20:00:00Z'))).toBe('December 1');
    expect(resetsOn(new Date('2026-12-15T00:00:00Z'))).toBe('January 1');
  });
});

describe('DownloadAllowanceService.meter', () => {
  /** A response whose socket has sent `bytesWritten` so far. */
  function response(bytesWritten: number) {
    const socket = { bytesWritten };
    const res = Object.assign(new EventEmitter(), { socket });
    return { res: res as unknown as Response, socket, emit: () => res.emit('close') };
  }

  afterEach(() => jest.useRealTimers());

  it('charges what this response sent, not what the connection sent before it', async () => {
    const { service } = serviceOver(null);
    const recordSent = jest.spyOn(service, 'recordSent').mockResolvedValue();
    const { res, socket, emit } = response(10_000);

    service.meter(OWNER, res);
    socket.bytesWritten += 7_000_000;
    emit();

    expect(recordSent).toHaveBeenCalledTimes(1);
    expect(recordSent).toHaveBeenCalledWith(OWNER, 7_000_000);
  });

  it('reports a long download as it goes, without counting a byte or a file twice', () => {
    jest.useFakeTimers();
    const { service } = serviceOver(null);
    const recordSent = jest.spyOn(service, 'recordSent').mockResolvedValue();
    const recordDelivered = jest.spyOn(service, 'recordDelivered').mockResolvedValue();
    const files = [
      { key: 'a', size: 100 },
      { key: 'b', size: 100 },
    ];
    const { res, socket, emit } = response(0);

    service.meter(OWNER, res, (n) => filesReached(files, 0, n));
    socket.bytesWritten = 100;
    jest.advanceTimersByTime(30_000);
    socket.bytesWritten = 250;
    jest.advanceTimersByTime(30_000);
    // Nothing new since the last report: no write.
    jest.advanceTimersByTime(30_000);
    socket.bytesWritten = 300;
    emit();
    // And nothing after the response has closed.
    socket.bytesWritten = 10_000;
    jest.advanceTimersByTime(60_000);

    expect(recordSent.mock.calls.map((c) => c[1])).toEqual([100, 150, 50]);
    expect(recordDelivered.mock.calls.map((c) => c[1].map((f) => f.key))).toEqual([['a'], ['b']]);
  });

  it('says when all of it is written down, for a process about to exit', async () => {
    const { service } = serviceOver(null);
    let written = () => {};
    jest.spyOn(service, 'recordSent').mockReturnValue(new Promise((resolve) => (written = resolve)));
    const { res, socket, emit } = response(0);
    service.meter(OWNER, res);
    socket.bytesWritten = 5;
    let settled = false;
    const settling = service.settled().then(() => (settled = true));

    emit();
    await new Promise(setImmediate);
    expect(settled).toBe(false);
    written();
    await settling;
    await service.settled();
  });

  it('does nothing for a response with no socket', () => {
    const { service } = serviceOver(null);
    const recordSent = jest.spyOn(service, 'recordSent');
    const res = Object.assign(new EventEmitter(), { socket: null }) as unknown as Response;

    service.meter(OWNER, res);
    res.emit('close');

    expect(recordSent).not.toHaveBeenCalled();
  });
});

describe('isResumedRange', () => {
  it('recognises a browser picking a download back up', () => {
    expect(isResumedRange('bytes=1048576-')).toBe(true);
    expect(isResumedRange('bytes=500-999')).toBe(true);
  });

  it('does not let a fresh download through as a resume', () => {
    for (const range of [undefined, '', 'bytes=0-', 'bytes=0-1023', 'bytes=-500', 'items=5-']) {
      expect(isResumedRange(range)).toBe(false);
    }
  });
});

describe('what a paused client is told', () => {
  it('names no plan, allowance or account', () => {
    expect(DOWNLOADS_PAUSED_MESSAGE).toBe(
      'Downloads for this gallery are paused. Ask the photographer to send it again later.',
    );
    expect(DOWNLOADS_PAUSED_MESSAGE).not.toMatch(/plan|limit|allowance|quota|GB|account/i);
  });
});
