import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AdminIdentity } from './admin-auth.service';
import { AdminCustomersController } from './admin-customers.controller';
import type { AdminCustomersService } from './admin-customers.service';
import type { AuditService } from './audit.service';
import { AdminModerationController } from './moderation.controller';
import type { ModerationService } from './moderation.service';
import { AdminSupportController } from './support.controller';
import type { SupportService } from './support.service';

/*
 * What staff do and look at on the console is written down: notes, tag
 * edits, opening a ticket or a case, and a suspension over a post or a job
 * on the suspended person's own timeline.
 */

const ADMIN = { id: 'admin-1', email: 'staff@virgo.test', name: 'Staff', permissions: [] } as unknown as AdminIdentity;
const USER = '11111111-1111-4111-8111-111111111111';
const NOTE = '22222222-2222-4222-8222-222222222222';
const TAG = '33333333-3333-4333-8333-333333333333';

function auditMock() {
  return {
    record: jest.fn(async () => undefined),
    recordView: jest.fn(async () => undefined),
  };
}

describe('customer notes and tags', () => {
  function make() {
    const audit = auditMock();
    const customers = {
      addNote: jest.fn(async () => ({ id: NOTE })),
      updateNote: jest.fn(async () => ({ id: NOTE })),
      removeNote: jest.fn(async () => ({ id: NOTE })),
      updateTag: jest.fn(async () => ({ id: TAG })),
    };
    const controller = new AdminCustomersController(
      customers as unknown as AdminCustomersService,
      audit as unknown as AuditService,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    return { controller, audit };
  }

  it('writes down a note added, changed and deleted, without its words', async () => {
    const { controller, audit } = make();
    await controller.addNote(USER, { body: 'Called them about the refund', pinned: true } as never, ADMIN);
    await controller.updateNote(USER, NOTE, { body: 'Reworded' } as never, ADMIN);
    await controller.removeNote(USER, NOTE, ADMIN);
    expect(audit.record.mock.calls.map((call: unknown[]) => call[1])).toEqual([
      { action: 'note.add', targetType: 'user', targetId: USER, detail: { noteId: NOTE, pinned: true } },
      { action: 'note.edit', targetType: 'user', targetId: USER, detail: { noteId: NOTE, reworded: true } },
      { action: 'note.delete', targetType: 'user', targetId: USER, detail: { noteId: NOTE } },
    ]);
    expect(JSON.stringify(audit.record.mock.calls)).not.toContain('refund');
  });

  it('writes down a tag renamed or recoloured', async () => {
    const { controller, audit } = make();
    await controller.updateTag(TAG, { label: 'VIP' } as never, ADMIN);
    expect(audit.record).toHaveBeenCalledWith(ADMIN, {
      action: 'tag.update',
      targetType: 'tag',
      targetId: TAG,
      detail: { label: 'VIP' },
    });
  });

  it('asks the security permission for a customer’s devices, not users.read', () => {
    const source = readFileSync(join(__dirname, 'admin-customers.controller.ts'), 'utf8');
    expect(source).toMatch(/@RequirePermission\('users\.security'\)\s+@Get\('users\/:id\/devices'\)/);
  });
});

describe('opening a ticket or a case', () => {
  it('records a look at a ticket', async () => {
    const audit = auditMock();
    const support = { thread: jest.fn(async () => ({ id: 't1' })) };
    const controller = new AdminSupportController(
      support as unknown as SupportService,
      audit as unknown as AuditService,
      {} as never,
    );
    await expect(controller.thread('t1', ADMIN)).resolves.toEqual({ id: 't1' });
    expect(audit.recordView).toHaveBeenCalledWith(ADMIN, 'ticket', 't1');
  });

  it('records a look at a case', async () => {
    const audit = auditMock();
    const moderation = { case: jest.fn(async () => ({ kind: 'showcase' })) };
    const controller = new AdminModerationController(
      moderation as unknown as ModerationService,
      audit as unknown as AuditService,
    );
    await controller.case('showcase', USER, ADMIN);
    expect(audit.recordView).toHaveBeenCalledWith(ADMIN, 'showcaseCase', USER);
  });
});

describe('a suspension over a post or a job', () => {
  function make() {
    const audit = auditMock();
    const moderation = {
      resolve: jest.fn(async () => ({ action: 'suspend', closed: 1, ticketId: null, emailed: true, subjectId: USER })),
    };
    const controller = new AdminModerationController(
      moderation as unknown as ModerationService,
      audit as unknown as AuditService,
    );
    const admin = { ...ADMIN, permissions: ['users.disable'] } as unknown as AdminIdentity;
    return { controller, audit, admin };
  }

  it('also goes on the suspended person’s timeline', async () => {
    const { controller, audit, admin } = make();
    await controller.resolve('showcase', NOTE, { action: 'suspend' } as never, admin);
    expect(audit.record).toHaveBeenCalledWith(admin, {
      action: 'moderation.suspend',
      targetType: 'user',
      targetId: USER,
      detail: { over: 'showcase', caseTarget: NOTE },
    });
  });

  it('is written once for a case that is already about the person', async () => {
    const { controller, audit, admin } = make();
    await controller.resolve('user', USER, { action: 'suspend' } as never, admin);
    expect(audit.record).toHaveBeenCalledTimes(1);
  });
});
