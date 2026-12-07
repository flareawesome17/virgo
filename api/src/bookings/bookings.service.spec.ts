import type { DatabaseService } from '../database/database.service';
import type { NotifyService } from '../notifications/notify.service';
import { ConflictException } from '@nestjs/common';
import { BookingsService, CANCEL_SQL, CONFIRM_SQL, TERMS_CHANGED } from './bookings.service';

/**
 * The "jobs done" count on a profile.
 *
 * Which bookings count is decided by the SQL alone, so these read the query:
 * agreed as the creative, not cancelled, and dated before today — today in
 * Manila, bound as a parameter, because current_date follows the database
 * session's zone and would lag Manila by eight hours every morning.
 */
function bookingsOver(row: { n: number } | null) {
  const queryOne = jest.fn(async (_sql: string, _params?: unknown[]) => row);
  const service = new BookingsService(
    { queryOne } as unknown as DatabaseService,
    {} as unknown as NotifyService,
  );
  return { service, queryOne };
}

describe('BookingsService.jobsDoneCount', () => {
  it('counts agreed, uncancelled jobs dated before today in Manila', async () => {
    const { service, queryOne } = bookingsOver({ n: 4 });

    await expect(service.jobsDoneCount('creative-1')).resolves.toBe(4);

    const [sql, params] = queryOne.mock.calls[0];
    expect(params).toEqual(['creative-1', 'Asia/Manila']);
    expect(sql).toMatch(/creative_id = \$1/);
    expect(sql).toMatch(/creative_confirmed_at is not null/);
    expect(sql).toMatch(/cancelled_at is null/);
    expect(sql).toContain('event_date < (now() at time zone $2::text)::date');
    expect(sql).not.toMatch(/current_date/);
  });

  it('is 0 when there is nothing to count', async () => {
    const { service } = bookingsOver(null);

    await expect(service.jobsDoneCount('creative-1')).resolves.toBe(0);
  });
});

describe('BookingsService.update', () => {
  function withRow(opts: { cancelledMeanwhile?: boolean } = {}) {
    const query = jest.fn(async () => (opts.cancelledMeanwhile ? [] : [{ id: 'b1' }]));
    const notify = jest.fn(async () => undefined);
    const service = new BookingsService(
      { query } as unknown as DatabaseService,
      { notify } as unknown as NotifyService,
    );
    const row = {
      poster_id: 'poster-1', creative_id: 'creative-1', post_title: 'Wedding',
      role: 'Lead', event_date: '2027-02-14', location: 'Cebu', rate_minor: 1500000,
      notes: null, locked_at: new Date(),
    };
    jest.spyOn(service as never, 'requireOpen').mockResolvedValue(row as never);
    jest.spyOn(service as never, 'byId').mockResolvedValue({ id: 'b1' } as never);
    return { service, query, notify };
  }

  // Saving unchanged used to clear both confirmations and tell the creative
  // the terms had moved.
  it('changes nothing, and tells nobody, when nothing changed', async () => {
    const { service, query, notify } = withRow();
    await service.update('poster-1', 'b1', {
      role: 'Lead', eventDate: '2027-02-14', location: 'Cebu', rateMinor: 1500000, notes: null,
    });
    expect(query).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it('clears the confirmations when something did change', async () => {
    const { service, query, notify } = withRow();
    await service.update('poster-1', 'b1', { rateMinor: 1800000 });
    expect(query).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('refuses an edit that lost a race with a cancel, and tells nobody', async () => {
    const { service, query, notify } = withRow({ cancelledMeanwhile: true });
    await expect(service.update('poster-1', 'b1', { rateMinor: 500000 })).rejects.toThrow(
      'This booking was cancelled',
    );
    expect(String((query.mock.calls[0] as unknown[])[0])).toMatch(/cancelled_at is null/);
    expect(notify).not.toHaveBeenCalled();
  });

  it('refuses moving the date into the past', async () => {
    const { service, query } = withRow();
    await expect(service.update('poster-1', 'b1', { eventDate: '2020-01-01' })).rejects.toThrow(
      'That date has already passed',
    );
    expect(query).not.toHaveBeenCalled();
  });
});

describe('BookingsService.confirm (M16)', () => {
  const UPDATED = '2026-12-08T01:02:03.456Z';

  function confirming(opts: { matches: boolean; confirmedSince?: boolean }) {
    const query = jest.fn(async () => (opts.matches ? [{ id: 'b1' }] : []));
    // The caller, the creative, by name.
    const queryOne = jest.fn(async () => ({ display_name: 'Bea' }));
    const notify = jest.fn(async () => undefined);
    const service = new BookingsService(
      { query, queryOne } as unknown as DatabaseService,
      { notify } as unknown as NotifyService,
    );
    const row = {
      poster_id: 'poster-1',
      creative_id: 'creative-1',
      post_title: 'Wedding',
      creative_confirmed_at: null,
      // Read from the caller's side: the poster's name, to the creative.
      other_name: 'Ana the poster',
    };
    const requireOpen = jest
      .spyOn(service as never, 'requireOpen')
      .mockResolvedValueOnce(row as never)
      .mockResolvedValueOnce({
        ...row,
        creative_confirmed_at: opts.confirmedSince ? new Date() : null,
      } as never);
    jest.spyOn(service as never, 'byId').mockResolvedValue({ id: 'b1' } as never);
    return { service, query, notify, requireOpen };
  }

  it('agrees to the terms the screen showed', async () => {
    const { service, query, notify } = confirming({ matches: true });
    await service.confirm('creative-1', 'b1', UPDATED);
    expect(query).toHaveBeenCalledWith(CONFIRM_SQL, ['b1', 'creative-1', UPDATED]);
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('refuses with a 409 when the terms changed since, and tells nobody', async () => {
    const { service, notify } = confirming({ matches: false });
    const error = await service.confirm('creative-1', 'b1', UPDATED).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as Error).message).toBe(TERMS_CHANGED);
    expect(notify).not.toHaveBeenCalled();
  });

  it('confirms as before for an app that sends no updatedAt', async () => {
    const { service, query } = confirming({ matches: true });
    await service.confirm('creative-1', 'b1');
    expect(query).toHaveBeenCalledWith(CONFIRM_SQL, ['b1', 'creative-1', null]);
  });

  it('tells the poster the creative agreed, by the creative’s name, not their own', async () => {
    const { service, notify } = confirming({ matches: true });
    await service.confirm('creative-1', 'b1', UPDATED);
    expect(notify).toHaveBeenCalledWith(['poster-1'], expect.objectContaining({
      title: 'Booking agreed',
      body: 'Bea confirmed the terms for “Wedding”.',
    }));
  });

  it('treats a second tap that lost the race as done, not as a conflict', async () => {
    const { service, notify } = confirming({ matches: false, confirmedSince: true });
    await expect(service.confirm('creative-1', 'b1', UPDATED)).resolves.toEqual({ id: 'b1' });
    expect(notify).not.toHaveBeenCalled();
  });
});

/**
 * A cancelled booking releases its application, in the same statement, so
 * the creative can apply for the role again and be booked for it again.
 * The statement itself is run on Postgres; this pins that cancel uses it.
 */
describe('BookingsService.cancel', () => {
  it('cancels once and releases the application with it', async () => {
    const query = jest.fn(async () => [{ id: 'b1' }]);
    const notify = jest.fn(async () => undefined);
    const service = new BookingsService(
      { query } as unknown as DatabaseService,
      { notify } as unknown as NotifyService,
    );
    jest.spyOn(service as never, 'requireOpen').mockResolvedValue({
      poster_id: 'poster-1',
      creative_id: 'creative-1',
      post_id: 'post-1',
      post_title: 'Wedding',
    } as never);
    jest.spyOn(service as never, 'byId').mockResolvedValue({ id: 'b1' } as never);

    await service.cancel('poster-1', 'b1', '  rained out ');

    expect(query).toHaveBeenCalledWith(CANCEL_SQL, ['b1', 'poster-1', 'rained out']);
    expect(CANCEL_SQL).toContain('set released_at = now()');
    expect(CANCEL_SQL).toContain('and cancelled_at is null');
    expect(notify).toHaveBeenCalledWith(['creative-1'], expect.anything());
  });
});
