import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import type { DatabaseService } from '../database/database.service';
import type { FriendsService } from '../friends/friends.service';
import type { MailConfig } from '../mail/mail.config';
import type { NotifyService } from '../notifications/notify.service';
import type { BlocksService } from '../safety/blocks.service';
import type { WorkspacesService } from '../workspaces/workspaces.service';
import { EventAttendeesService } from './event-attendees.service';
import type { ScheduleEventsRepository } from './schedule-events.repository';
import { earliestGuestDate, ScheduleEventsService } from './schedule-events.service';

/*
 * A guest's edit across a block (M15), a guest moving an event into the past
 * so the cleanup deletes it (M17), and who is told about an edit. The SQL is
 * checked on a real Postgres; these read the decisions made in TypeScript.
 */

const ORGANISER = '22222222-2222-4222-8222-222222222222';
const GUEST = '33333333-3333-4333-8333-333333333333';
const EVENT = 'event-1';

function harness(
  opts: { owner?: boolean; blocked?: boolean; date?: string; location?: string; home?: boolean } = {},
) {
  const before = {
    id: EVENT,
    user_id: ORGANISER,
    title: 'Shoot',
    description: null,
    event_date: opts.date ?? '2099-01-10',
    event_time: null,
    event_type: 'event',
    event_type_other: null,
    location: opts.location ?? null,
    workspace_id: null,
    is_owner: opts.owner ?? false,
  };
  const events = {
    findVisible: jest.fn(async () => before),
    blockedWithOrganiser: jest.fn(async () => opts.blocked ?? false),
    updateVisible: jest.fn(async (_u: string, _id: string, data: Record<string, unknown>) => ({
      ...before,
      ...data,
    })),
    update: jest.fn(async (_u: string, _id: string, data: Record<string, unknown>) => ({
      ...before,
      ...data,
    })),
    shiftReminders: jest.fn(async () => []),
    homeTown: jest.fn(async () =>
      opts.home
        ? { address_place: 'Cebu City, Cebu', address_latitude: 10.3157, address_longitude: 123.8854 }
        : null,
    ),
  };
  const attendees = { notifyEventChanged: jest.fn(async () => undefined) };
  const service = new ScheduleEventsService(
    events as unknown as ScheduleEventsRepository,
    { assertOwned: jest.fn(async () => true) } as unknown as WorkspacesService,
    attendees as unknown as EventAttendeesService,
  );
  return { service, events, attendees };
}

describe('a guest editing an event', () => {
  it('may not edit across a block with the organiser, and nobody is told', async () => {
    const { service, events, attendees } = harness({ blocked: true });
    await expect(service.update(GUEST, EVENT, { title: 'Renamed' })).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(events.updateVisible).not.toHaveBeenCalled();
    expect(attendees.notifyEventChanged).not.toHaveBeenCalled();
  });

  it('may still rename one with no block', async () => {
    const { service, attendees } = harness();
    await service.update(GUEST, EVENT, { title: 'Renamed' });
    expect(attendees.notifyEventChanged).toHaveBeenCalledTimes(1);
  });

  it('may not move it into the past, where the cleanup would delete it', async () => {
    const { service, events } = harness();
    await expect(service.update(GUEST, EVENT, { event_date: '2001-01-01' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(events.updateVisible).not.toHaveBeenCalled();
  });

  it('may move it to today or later', async () => {
    const { service, events } = harness();
    const today = new Date().toISOString().slice(0, 10);
    await service.update(GUEST, EVENT, { event_date: today });
    expect(events.updateVisible).toHaveBeenCalled();
  });

  it('may edit the notes of an event already in the past, the date unchanged', async () => {
    const { service, events } = harness({ date: '2001-01-01' });
    await service.update(GUEST, EVENT, { event_date: '2001-01-01', description: 'Wrapped' });
    expect(events.updateVisible).toHaveBeenCalled();
  });

  it('leaves the organiser free to move their own event anywhere', async () => {
    const { service, events } = harness({ owner: true, blocked: true });
    await service.update(ORGANISER, EVENT, { event_date: '2001-01-01' });
    expect(events.update).toHaveBeenCalled();
    expect(events.blockedWithOrganiser).not.toHaveBeenCalled();
  });

  it('counts yesterday by UTC as the earliest a guest may choose', () => {
    expect(earliestGuestDate(new Date('2026-12-08T01:00:00Z'))).toBe('2026-12-07');
  });
});

describe('sunset on an event', () => {
  it('is worked out where the event is', async () => {
    const { service, events } = harness({ date: '2027-01-14', location: 'Taal Vista, Tagaytay City', home: true });
    const sunset = await service.sunset(GUEST, EVENT);
    expect(sunset).toEqual({ time: expect.stringMatching(/^17:4\d$/), place: 'Tagaytay', assumed: false });
    expect(events.homeTown).not.toHaveBeenCalled();
  });

  it('falls back to your own town, and says so', async () => {
    const { service } = harness({ date: '2027-01-14', location: 'The old studio', home: true });
    expect(await service.sunset(GUEST, EVENT)).toEqual({ time: '17:41', place: 'Cebu City', assumed: true });
  });

  it('is null when nothing says where', async () => {
    expect(await harness().service.sunset(GUEST, EVENT)).toBeNull();
  });

  it('is not told to somebody who cannot see the event', async () => {
    const { service, events } = harness({ home: true });
    events.findVisible.mockResolvedValueOnce(null as never);
    await expect(service.sunset(GUEST, EVENT)).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('who is told about an edit', () => {
  function telling(rows: { user_id: string }[]) {
    const query = jest.fn(async () => rows);
    const notify = jest.fn(async () => undefined);
    const service = new EventAttendeesService(
      {
        query,
        queryOne: jest.fn(async () => ({ name: 'Mika' })),
      } as unknown as DatabaseService,
      {} as FriendsService,
      { notify } as unknown as NotifyService,
      { appUrl: 'https://app.virgo.test' } as MailConfig,
      {} as BlocksService,
    );
    return { service, query, notify };
  }

  const event = {
    id: EVENT,
    user_id: ORGANISER,
    title: 'Shoot',
    event_date: '2099-01-10',
    event_time: null,
  };

  it('asks for recipients with every block with the editor left out', async () => {
    const { service, query } = telling([]);
    await service.notifyEventChanged(GUEST, event, event, ['the title']);
    const [sql, params] = (query.mock.calls[0] as unknown as [string, unknown[]]);
    expect(sql).toContain('user_blocks');
    expect(params).toEqual([EVENT, GUEST, ORGANISER]);
  });

  it('tells the organiser only when the database says so', async () => {
    const other = '44444444-4444-4444-8444-444444444444';
    const { service, notify } = telling([{ user_id: other }]);
    await service.notifyEventChanged(GUEST, event, event, ['the title']);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith([other], expect.anything());
  });
});
