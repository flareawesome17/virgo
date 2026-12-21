import { ForbiddenException, HttpException } from '@nestjs/common';
import type { DatabaseService } from '../database/database.service';
import type { FriendsService } from '../friends/friends.service';
import type { PushService } from '../notifications/push.service';
import type { PresenceService } from '../realtime/presence.service';
import type { RealtimeGateway } from '../realtime/realtime.gateway';
import type { BlocksService } from '../safety/blocks.service';
import { PAIR_LOCK_SQL } from '../safety/block-sql';
import { DIRECT_CHAT_SQL, MessagesService } from './messages.service';

/**
 * Chat across a block.
 *
 * The database is faked: each statement is answered by matching its SQL, and
 * these tests read what ran and what was sent where. They pin the decisions —
 * who is refused and with which code, which frames are withheld and which are
 * not — and cannot prove the SQL itself; that is what the checks on a real
 * Postgres are for.
 */

const ME = '11111111-1111-4111-8111-111111111111';
const THEM = '22222222-2222-4222-8222-222222222222';
const OTHER = '33333333-3333-4333-8333-333333333333';
const CONVO = '44444444-4444-4444-8444-444444444444';

type Row = Record<string, unknown>;
type Answer = (sql: string, params: unknown[]) => Row[] | undefined;

interface State {
  is_group?: boolean;
  others?: number;
  blocked_others?: number;
  my_block_id?: string | null;
  they_blocked_me?: boolean;
}

function harness(
  options: {
    state?: State | null;
    answer?: Answer;
    friends?: boolean;
    between?: { id: string; byMe: boolean } | null;
    visible?: string[];
    everyone?: string[];
    /** Push tokens per user. */
    tokens?: Record<string, string[]>;
    /** What PushService.badgeCounts answers, per user. */
    badges?: Record<string, number>;
    badgeError?: Error;
  } = {},
) {
  const calls: { sql: string; params: unknown[] }[] = [];

  const answer = (sql: string, params: unknown[]): Row[] => {
    calls.push({ sql, params });
    const custom = options.answer?.(sql, params);
    if (custom) return custom;
    if (/count\(blk\.hit\)/.test(sql)) {
      return options.state === null
        ? []
        : [
            {
              is_group: false,
              others: 1,
              blocked_others: 0,
              my_block_id: null,
              they_blocked_me: false,
              ...options.state,
            },
          ];
    }
    if (/from conversation_participants p\s+where p\.conversation_id = \$1\s+and not exists/.test(sql)) {
      return (options.visible ?? [ME, THEM]).map((user_id) => ({ user_id }));
    }
    if (/^select user_id from conversation_participants where conversation_id = \$1$/.test(sql)) {
      return (options.everyone ?? [ME, THEM]).map((user_id) => ({ user_id }));
    }
    if (/insert into messages/.test(sql)) {
      return [{ id: 'm1' }];
    }
    // The joined read-back: what the response and the live frame carry.
    if (/where m\.id = \$1$/.test(sql.trim())) {
      return [
        {
          id: params[0],
          conversation_id: CONVO,
          sender_id: ME,
          body: 'hello',
          sender_name: 'Me',
          reply_to_body: null,
        },
      ];
    }
    if (/select user_id from conversation_participants\s+where conversation_id = \$1 and user_id = \$2/.test(sql)) {
      return [{ user_id: ME }];
    }
    // Where the caller stands in a group: an admin of an ordinary one.
    if (/me\.is_admin, c\.add_policy/.test(sql)) {
      return [
        {
          is_group: true,
          is_admin: true,
          add_policy: 'everyone',
          workspace_id: null,
          hiring_post_id: null,
          anchor_id: null,
          photo_url: null,
        },
      ];
    }
    return [];
  };

  const query = jest.fn(async (sql: string, params: unknown[] = []) => answer(sql, params));
  const queryOne = jest.fn(
    async (sql: string, params: unknown[] = []) => answer(sql, params)[0] ?? null,
  );
  const client = { query: jest.fn(async () => ({ rows: [{ id: CONVO }] })) };
  const transaction = jest.fn(async (fn: (c: typeof client) => Promise<unknown>) => fn(client));
  const db = { query, queryOne, transaction } as unknown as DatabaseService;

  const friends = { areFriends: jest.fn(async () => options.friends ?? true) };
  const push = {
    tokensFor: jest.fn(async (userId: string) => options.tokens?.[userId] ?? ([] as string[])),
    send: jest.fn(async (_messages: unknown[]) => ({ sent: 0, failed: 0 })),
    badgeCounts: jest.fn(async (ids: readonly string[]) => {
      if (options.badgeError) throw options.badgeError;
      return new Map(
        ids.flatMap((id) => (options.badges?.[id] === undefined ? [] : [[id, options.badges[id]] as const])),
      );
    }),
  };
  const realtime = {
    emitToUsers: jest.fn(),
    onlineAmong: jest.fn((ids: readonly string[]) => new Set(ids)),
  };
  const presence = {
    lastSeen: jest.fn(
      async (ids: readonly string[]) =>
        new Map(ids.map((id) => [id, new Date('2026-09-01T00:00:00Z')])),
    ),
  };
  const blocks = { between: jest.fn(async () => options.between ?? null) };

  const service = new MessagesService(
    db,
    friends as unknown as FriendsService,
    push as unknown as PushService,
    realtime as unknown as RealtimeGateway,
    presence as unknown as PresenceService,
    blocks as unknown as BlocksService,
  );

  const ran = (pattern: RegExp) => calls.filter((c) => pattern.test(c.sql));
  return { service, calls, ran, realtime, presence, friends, blocks, transaction, push };
}

/** The body a refusal carries, which is what the clients read. */
async function refusalOf(promise: Promise<unknown>): Promise<Record<string, unknown>> {
  try {
    await promise;
  } catch (err) {
    expect(err).toBeInstanceOf(HttpException);
    return (err as HttpException).getResponse() as Record<string, unknown>;
  }
  throw new Error('expected a refusal');
}

describe('MessagesService.send across a block', () => {
  it('tells the blocker it was them, and writes nothing', async () => {
    const h = harness({ state: { others: 1, blocked_others: 1, my_block_id: 'b1' } });

    const body = await refusalOf(h.service.send(ME, CONVO, 'hello'));

    expect(body).toEqual({
      statusCode: 403,
      error: 'Forbidden',
      code: 'YOU_BLOCKED',
      message: 'You blocked this person. Unblock them to send messages.',
    });
    expect(h.ran(/insert into messages/)).toHaveLength(0);
    expect(h.realtime.emitToUsers).not.toHaveBeenCalled();
  });

  it('tells the blocked person only that they cannot reply', async () => {
    const h = harness({
      state: { others: 1, blocked_others: 1, my_block_id: null, they_blocked_me: true },
    });

    const body = await refusalOf(h.service.send(ME, CONVO, 'hello'));

    expect(body.code).toBe('CHAT_UNAVAILABLE');
    expect(body.message).toBe("You can't reply to this conversation.");
    expect(JSON.stringify(body)).not.toMatch(/block/i);
    expect(h.ran(/insert into messages/)).toHaveLength(0);
  });

  it('refuses before looking at the text, so the reason never depends on it', async () => {
    const h = harness({ state: { others: 1, blocked_others: 1, my_block_id: 'b1' } });

    const body = await refusalOf(h.service.send(ME, CONVO, '   '));

    expect(body.code).toBe('YOU_BLOCKED');
  });

  it('freezes a group once every other member is blocked with the sender', async () => {
    const h = harness({
      state: { is_group: true, others: 2, blocked_others: 2, my_block_id: 'b1' },
    });

    const body = await refusalOf(h.service.send(ME, CONVO, 'hello'));

    // A group never says whose block it is: there may be more than one.
    expect(body.code).toBe('CHAT_UNAVAILABLE');
  });

  it('lets a group message through, silencing the pair towards each other', async () => {
    const h = harness({
      state: { is_group: true, others: 2, blocked_others: 1 },
      visible: [ME, OTHER],
      answer: (sql) =>
        /p\.user_id = any\(\$2::uuid\[\]\)/.test(sql) ? [{ user_id: OTHER }] : undefined,
    });

    await h.service.send(ME, CONVO, 'hello @both', { mentionIds: [THEM, OTHER] });

    expect(h.ran(/insert into messages/)).toHaveLength(1);

    const [mentions] = h.ran(/p\.user_id = any\(\$2::uuid\[\]\)/);
    expect(mentions.sql).toMatch(/user_blocks/);
    expect(mentions.sql).toMatch(/ub\.blocker_id = \$3 and ub\.blocked_id = p\.user_id/);

    const [recipients] = h.ran(/muted_until is null/);
    expect(recipients.sql).toMatch(/user_blocks/);
    expect(recipients.params).toEqual([CONVO, ME]);

    // The live frame goes to exactly who participantIdsVisibleTo returned.
    const frames = h.realtime.emitToUsers.mock.calls.filter(([, e]) => e.type === 'message');
    expect(frames).toHaveLength(1);
    expect(frames[0][0]).toEqual([ME, OTHER]);
  });

  it('answers a conversation the caller is not in with a 404', async () => {
    const h = harness({ state: null });

    await expect(h.service.send(ME, CONVO, 'hello')).rejects.toThrow('Conversation not found');
  });
});

describe('MessagesService.openDirect across a block', () => {
  it('tells the blocker, who can undo it', async () => {
    const h = harness({ between: { id: 'b1', byMe: true } });

    const body = await refusalOf(h.service.openDirect(ME, THEM));

    expect(body.code).toBe('YOU_BLOCKED');
    expect(body.message).toBe('You blocked this person. Unblock them to start a chat.');
    expect(h.friends.areFriends).not.toHaveBeenCalled();
  });

  it('gives the blocked person exactly the not-friends answer, with no code', async () => {
    // The block deleted the friendship, and areFriends is block-aware anyway.
    const h = harness({ between: { id: 'b1', byMe: false }, friends: false });

    const err = await h.service.openDirect(ME, THEM).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(ForbiddenException);
    const body = (err as ForbiddenException).getResponse() as Record<string, unknown>;
    expect(body.message).toBe('You can only chat with people you are connected with');
    expect(body.code).toBeUndefined();
    expect(h.transaction).not.toHaveBeenCalled();
  });
});

/**
 * Two opens at once both found no chat and both made one. The lookup and the
 * insert now run in one transaction under the pair's lock, taken first.
 */
describe('MessagesService.openDirect for one pair', () => {
  function opening(existing: string | null) {
    const steps: { sql: string; params: unknown[] }[] = [];
    const client = {
      query: jest.fn(async (sql: string, params: unknown[] = []) => {
        steps.push({ sql, params });
        if (sql === DIRECT_CHAT_SQL) return { rows: existing ? [{ id: existing }] : [] };
        if (/insert into conversations/.test(sql)) return { rows: [{ id: 'new-chat' }] };
        return { rows: [] };
      }),
    };
    const db = {
      transaction: jest.fn(async (fn: (c: typeof client) => Promise<unknown>) => fn(client)),
      queryOne: jest.fn(async () => null),
    } as unknown as DatabaseService;
    const service = new MessagesService(
      db,
      { areFriends: jest.fn(async () => true) } as unknown as FriendsService,
      {} as PushService,
      {} as RealtimeGateway,
      {} as PresenceService,
      { between: jest.fn(async () => null) } as unknown as BlocksService,
    );
    return { service, steps, db };
  }

  it('reuses the pair’s chat, found under the lock', async () => {
    const { service, steps, db } = opening(CONVO);
    await expect(service.openDirect(ME, THEM)).resolves.toEqual({ id: CONVO });
    expect(steps.map((s) => s.sql)).toEqual([PAIR_LOCK_SQL, DIRECT_CHAT_SQL]);
    expect(steps[0].params).toEqual([ME, THEM]);
    expect(db.queryOne).not.toHaveBeenCalled();
  });

  it('creates one only after the lock, in the same transaction', async () => {
    const { service, steps } = opening(null);
    await expect(service.openDirect(ME, THEM)).resolves.toEqual({ id: 'new-chat' });
    expect(steps[0].sql).toBe(PAIR_LOCK_SQL);
    expect(steps[1].sql).toBe(DIRECT_CHAT_SQL);
    expect(steps[2].sql).toMatch(/insert into conversations/);
    expect(steps[3].sql).toMatch(/insert into conversation_participants/);
  });
});

describe('MessagesService groups across a block', () => {
  it('will not create a group that puts a blocked pair together', async () => {
    const h = harness({
      answer: (sql) => (/b\.blocker_id = any\(\$1::uuid\[\]\)/.test(sql) ? [{ blocked: true }] : undefined),
    });

    const body = await refusalOf(h.service.createGroup(ME, 'Shoot', [THEM, OTHER]));

    expect(body.code).toBe('GROUP_MEMBER_UNAVAILABLE');
    expect(body.message).toBe("Some of the people you picked can't be in a group together.");
    const [check] = h.ran(/b\.blocker_id = any\(\$1::uuid\[\]\)/);
    expect(check.params).toEqual([[ME, THEM, OTHER]]);
    expect(h.transaction).not.toHaveBeenCalled();
  });

  it('will not add someone blocked with anyone already in the group', async () => {
    const h = harness({
      answer: (sql) => {
        if (/select is_group from conversations/.test(sql)) return [{ is_group: true }];
        if (/join user_blocks b/.test(sql)) return [{ blocked: true }];
        return undefined;
      },
    });

    const body = await refusalOf(h.service.addMember(ME, CONVO, OTHER));

    expect(body.code).toBe('GROUP_MEMBER_UNAVAILABLE');
    expect(body.message).toBe("They can't be added to this group.");
    expect(h.ran(/insert into conversation_participants/)).toHaveLength(0);
  });
});

describe('MessagesService.deleteMessage across a block', () => {
  const mine = (sql: string) =>
    /select sender_id, deleted_at, kind, pinned_at from messages/.test(sql)
      ? [{ sender_id: ME, deleted_at: null, kind: 'text', pinned_at: null }]
      : undefined;

  it('keeps what the blocked person sent: no delete for everyone', async () => {
    const h = harness({
      state: { others: 1, blocked_others: 1, they_blocked_me: true },
      answer: mine,
    });

    const body = await refusalOf(h.service.deleteMessage(ME, CONVO, 'm1', 'everyone'));

    expect(body.code).toBe('CHAT_UNAVAILABLE');
    expect(body.message).toBe(
      "Messages in this conversation can't be deleted for everyone any more.",
    );
    expect(h.ran(/update messages set body = ''/)).toHaveLength(0);
  });

  it('still lets them delete for themselves', async () => {
    const h = harness({
      state: { others: 1, blocked_others: 1, they_blocked_me: true },
      answer: mine,
    });

    await expect(h.service.deleteMessage(ME, CONVO, 'm1', 'me')).resolves.toEqual({
      deleted: true,
      scope: 'me',
    });
  });

  it('sends a retraction to every participant, a blocked one included', async () => {
    // The blocker retracting their own line: the blocked member's open thread
    // must lose the text too, and a retraction reveals nothing.
    const h = harness({
      state: { others: 1, blocked_others: 1, my_block_id: 'b1' },
      everyone: [ME, THEM],
      visible: [ME],
      answer: mine,
    });

    await h.service.deleteMessage(ME, CONVO, 'm1', 'everyone');

    const frames = h.realtime.emitToUsers.mock.calls.filter(
      ([, e]) => e.type === 'message-deleted',
    );
    expect(frames).toHaveLength(1);
    expect(frames[0][0]).toEqual([ME, THEM]);
  });
});

describe('MessagesService reads across a block', () => {
  it('reports a thread the caller froze, with the block to undo', async () => {
    const h = harness({ state: { others: 1, blocked_others: 1, my_block_id: 'b1' } });

    const thread = await h.service.messages(ME, CONVO);

    expect(thread.canSend).toBe(false);
    expect(thread.blockedByMe).toBe(true);
    expect(thread.blockId).toBe('b1');
  });

  it('names no block in a group, and an open thread can send', async () => {
    const h = harness({ state: { is_group: true, others: 2, blocked_others: 1, my_block_id: 'b1' } });

    const thread = await h.service.messages(ME, CONVO);

    expect(thread).toMatchObject({ canSend: true, blockedByMe: false, blockId: null });
  });

  it('sends read frames only to members not blocked with the reader', async () => {
    const h = harness({ visible: [ME, OTHER] });

    await h.service.markRead(ME, CONVO);

    const [frame] = h.realtime.emitToUsers.mock.calls.filter(([, e]) => e.type === 'read');
    expect(frame[0]).toEqual([ME, OTHER]);
  });

  it('hides presence across a block and caps receipts, never sending the flag itself', async () => {
    const seen = new Date('2026-09-20T10:00:00Z');
    const h = harness({
      answer: (sql) =>
        /hide_presence/.test(sql)
          ? [
              {
                id: THEM,
                name: 'Ana',
                avatar_url: null,
                handle: null,
                last_seen_at: seen,
                last_read_at: null,
                last_delivered_at: null,
                blocked_by_me: true,
                block_id: 'b1',
                hide_presence: true,
              },
              {
                id: OTHER,
                name: 'Ben',
                avatar_url: null,
                handle: 'ben',
                last_seen_at: seen,
                last_read_at: seen,
                last_delivered_at: seen,
                blocked_by_me: false,
                block_id: null,
                hide_presence: false,
              },
            ]
          : undefined,
    });

    const rows = await h.service.participants(ME, CONVO);

    expect(rows[0]).toMatchObject({ id: THEM, online: false, last_seen_at: null, block_id: 'b1' });
    expect(rows[0]).not.toHaveProperty('hide_presence');
    expect(rows[1]).toMatchObject({ id: OTHER, online: true, last_seen_at: seen });
    expect(h.realtime.onlineAmong).toHaveBeenCalledWith([OTHER]);

    const [select] = h.ran(/hide_presence/);
    // least() ignores nulls, so the null branch has to come first.
    expect(select.sql.indexOf('when p.last_read_at is null then null')).toBeGreaterThan(-1);
    expect(select.sql.indexOf('when p.last_read_at is null then null')).toBeLessThan(
      select.sql.indexOf('least(p.last_read_at'),
    );
    expect(select.params).toEqual([CONVO, ME]);
  });

  it('darkens a blocked direct chat in the list and never looks up its presence', async () => {
    const base = {
      is_group: false,
      title: null,
      other_name: 'Ana',
      other_avatar: null,
      participant_count: '2',
      last_body: 'hi',
      last_at: new Date(),
      last_sender: 'Ana',
      unread: '0',
      match_body: null,
      muted_until: null,
    };
    const h = harness({
      answer: (sql) =>
        /as other_blocked/.test(sql)
          ? [
              { ...base, id: 'c-blocked', other_id: THEM, other_blocked: true },
              { ...base, id: 'c-open', other_id: OTHER, other_blocked: false },
            ]
          : undefined,
    });

    const list = await h.service.conversations(ME);

    expect(list[0]).toMatchObject({ otherOnline: false, otherLastSeenAt: null });
    expect(list[1].otherOnline).toBe(true);
    expect(h.realtime.onlineAmong).toHaveBeenCalledWith([OTHER]);
    expect(h.presence.lastSeen).toHaveBeenCalledWith([OTHER]);

    const [select] = h.ran(/as other_blocked/);
    expect(select.sql).toMatch(/ub\.blocked_id = m\.sender_id/);
  });

  it('says which inbox rows end on your own line', async () => {
    const base = {
      is_group: false, title: null, other_name: 'Ana', other_avatar: null, other_id: OTHER,
      participant_count: '2', last_body: 'hi', last_at: new Date(), last_sender: 'Mia',
      unread: '0', match_body: null, muted_until: null, other_blocked: false,
    };
    const h = harness({
      answer: (sql) =>
        /as other_blocked/.test(sql)
          ? [
              { ...base, id: 'c-mine', last_from_me: true },
              { ...base, id: 'c-theirs', last_from_me: false },
              { ...base, id: 'c-empty', last_body: null, last_sender: null, last_from_me: null },
            ]
          : undefined,
    });

    const list = await h.service.conversations(ME);

    expect(list.map((c) => c.lastFromMe)).toEqual([true, false, false]);
    const [select] = h.ran(/as other_blocked/);
    expect(select.sql).toMatch(/m\.sender_id = \$1\) as from_me/);
  });

  it('leaves blocked senders out of the tab badge', async () => {
    const h = harness();

    await h.service.unreadCount(ME);

    const [count] = h.ran(/::text as count/);
    expect(count.sql).toMatch(/from messages m/);
    expect(count.sql).toMatch(/user_blocks/);
    expect(count.sql).toMatch(/ub\.blocked_id = m\.sender_id/);
  });
});

describe('MessagesService.send with a client id', () => {
  const CLIENT = '55555555-5555-4555-8555-555555555555';

  it('stores it, and sends the joined row live and in the response', async () => {
    const h = harness();

    const row = await h.service.send(ME, CONVO, 'hello', { clientId: CLIENT });

    const [insert] = h.ran(/insert into messages/);
    expect(insert.sql).toMatch(/on conflict \(sender_id, client_id\) where client_id is not null do nothing/);
    expect(insert.params[5]).toBe(CLIENT);
    expect(row).toMatchObject({ id: 'm1', sender_name: 'Me' });

    const [frame] = h.realtime.emitToUsers.mock.calls.filter(([, e]) => e.type === 'message');
    expect(frame[1].message).toMatchObject({ id: 'm1', sender_name: 'Me' });
  });

  it('answers a retry with the stored message, and neither sends it live nor bumps the list again', async () => {
    const h = harness({
      answer: (sql) => {
        if (/insert into messages/.test(sql)) return [];
        if (/where sender_id = \$1 and client_id = \$2::uuid and conversation_id = \$3/.test(sql)) {
          return [{ id: 'm0' }];
        }
        return undefined;
      },
    });

    const row = await h.service.send(ME, CONVO, 'hello', { clientId: CLIENT });

    expect(row.id).toBe('m0');
    expect(h.realtime.emitToUsers).not.toHaveBeenCalled();
    expect(h.ran(/update conversations set updated_at/)).toHaveLength(0);
    expect(h.ran(/muted_until is null/)).toHaveLength(0);
  });

  it('refuses an id already used in another conversation', async () => {
    const h = harness({
      answer: (sql) => (/insert into messages/.test(sql) ? [] : undefined),
    });

    await expect(h.service.send(ME, CONVO, 'hello', { clientId: CLIENT })).rejects.toThrow(
      'That message id is already in use',
    );
  });

  it('sends a null id for an app that makes none', async () => {
    const h = harness();

    await h.service.send(ME, CONVO, 'hello');

    const [insert] = h.ran(/insert into messages/);
    expect(insert.params[5]).toBeNull();
  });
});

describe('MessagesService group changes are live', () => {
  const frames = (h: ReturnType<typeof harness>) =>
    h.realtime.emitToUsers.mock.calls.filter(([, e]) => e.type === 'conversation');

  it('tells everyone in a new group, the creator included', async () => {
    const h = harness();

    await h.service.createGroup(ME, 'Shoot', [THEM, OTHER]);

    expect(frames(h)).toEqual([[[ME, THEM, OTHER], { type: 'conversation', conversationId: CONVO }]]);
  });

  it('tells the group and the person added', async () => {
    const h = harness({
      everyone: [ME, THEM, OTHER],
      answer: (sql) => {
        if (/select is_group from conversations/.test(sql)) return [{ is_group: true }];
        if (/insert into conversation_participants/.test(sql)) return [{ user_id: OTHER }];
        return undefined;
      },
    });

    await h.service.addMember(ME, CONVO, OTHER);

    expect(frames(h)).toHaveLength(1);
    expect(frames(h)[0][0]).toEqual([ME, THEM, OTHER]);
  });

  it('says nothing when the person was already in it', async () => {
    const h = harness({
      answer: (sql) => (/select is_group from conversations/.test(sql) ? [{ is_group: true }] : undefined),
    });

    await h.service.addMember(ME, CONVO, OTHER);

    expect(frames(h)).toHaveLength(0);
  });

  it('tells the members read before leaving, so the leaver hears it too', async () => {
    const h = harness({ everyone: [ME, THEM] });

    await h.service.leave(ME, CONVO);

    const read = h.calls.findIndex((c) => /^select user_id from conversation_participants where/.test(c.sql));
    const removed = h.calls.findIndex((c) => /delete from conversation_participants/.test(c.sql));
    expect(read).toBeGreaterThan(-1);
    expect(read).toBeLessThan(removed);
    expect(frames(h)[0][0]).toEqual([ME, THEM]);
  });

  it('tells everyone about a rename', async () => {
    const h = harness({
      everyone: [ME, THEM, OTHER],
      answer: (sql) => (/select is_group from conversations/.test(sql) ? [{ is_group: true }] : undefined),
    });

    await h.service.rename(ME, CONVO, 'New name');

    expect(frames(h)[0][0]).toEqual([ME, THEM, OTHER]);
  });

  it('tells only the caller when a direct chat is removed from their list', async () => {
    const h = harness({
      answer: (sql) => (/select is_group from conversations/.test(sql) ? [{ is_group: false }] : undefined),
    });

    await h.service.deleteConversation(ME, CONVO);

    expect(frames(h)[0][0]).toEqual([ME]);
  });
});

describe('MessagesService list and badge', () => {
  it('leaves muted conversations out of the tab badge', async () => {
    const h = harness();

    await h.service.unreadCount(ME);

    const [count] = h.ran(/::text as count/);
    expect(count.sql).toMatch(/from messages m/);
    expect(count.sql).toMatch(/p\.muted_until is null or p\.muted_until <= now\(\)/);
  });

  it('pages the list, newest first with a tie-break, and keeps the old default', async () => {
    const h = harness();

    await h.service.conversations(ME);
    await h.service.conversations(ME, { limit: 50, offset: 50 });

    const [first, second] = h.ran(/as other_blocked/);
    expect(first.sql).toMatch(
      /order by \(me\.pinned_at is not null\) desc,\s+coalesce\(last\.created_at, c\.created_at\) desc, c\.id desc/,
    );
    expect(first.params).toEqual([ME, null, null, 100, 0, false]);
    expect(second.params).toEqual([ME, null, null, 50, 50, false]);
  });

  it('finds one conversation by id, or says it is not there', async () => {
    const h = harness();

    await expect(h.service.conversation(ME, CONVO)).rejects.toThrow('Conversation not found');
    const [select] = h.ran(/as other_blocked/);
    expect(select.params).toEqual([ME, null, CONVO, 1, 0, false]);
  });
});

describe('MessagesService message push badge', () => {
  const recipients: Answer = (sql) =>
    /select p\.user_id from conversation_participants p/.test(sql)
      ? [{ user_id: THEM }, { user_id: OTHER }]
      : /as sender_name/.test(sql)
        ? [{ sender_name: 'Me', is_group: true, title: 'Crew' }]
        : undefined;

  /** The private push step, awaited, rather than the fire-and-forget send. */
  const push = (h: ReturnType<typeof harness>) =>
    (h.service as unknown as { notify: (...a: unknown[]) => Promise<void> }).notify(
      ME,
      CONVO,
      'hello',
    );

  it("sets each recipient's app-icon badge to their own unread total", async () => {
    const h = harness({
      answer: recipients,
      tokens: { [THEM]: ['ExponentPushToken[them]'], [OTHER]: ['ExponentPushToken[o1]', 'ExponentPushToken[o2]'] },
      badges: { [THEM]: 3, [OTHER]: 12 },
    });

    await push(h);

    // One lookup for everyone, not one per recipient.
    expect(h.push.badgeCounts).toHaveBeenCalledTimes(1);
    expect(h.push.badgeCounts).toHaveBeenCalledWith([THEM, OTHER]);
    const sent = h.push.send.mock.calls[0][0] as unknown as { to: string; badge?: number }[];
    expect(sent.map((m) => [m.to, m.badge])).toEqual([
      ['ExponentPushToken[them]', 3],
      ['ExponentPushToken[o1]', 12],
      ['ExponentPushToken[o2]', 12],
    ]);
  });

  it('still sends, without a badge, when the count cannot be read', async () => {
    const h = harness({
      answer: recipients,
      tokens: { [THEM]: ['ExponentPushToken[them]'] },
      badgeError: new Error('db down'),
    });

    await push(h);

    const sent = h.push.send.mock.calls[0][0] as unknown as Record<string, unknown>[];
    expect(sent).toHaveLength(1);
    expect(sent[0]).not.toHaveProperty('badge');
  });

  it('asks for no counts when nobody has a device', async () => {
    const h = harness({ answer: recipients });

    await push(h);

    expect(h.push.badgeCounts).not.toHaveBeenCalled();
    expect(h.push.send).not.toHaveBeenCalled();
  });

  it('carries the reply buttons and the message a reply answers', async () => {
    const h = harness({ answer: recipients, tokens: { [THEM]: ['ExponentPushToken[them]'] } });

    await (h.service as unknown as { notify: (...a: unknown[]) => Promise<void> }).notify(
      ME,
      CONVO,
      'Traffic sa SLEX',
      [],
      'msg-1',
    );

    const [sent] = h.push.send.mock.calls[0][0] as unknown as Record<string, unknown>[];
    expect(sent.categoryId).toBe('chat-message');
    expect(sent.data).toEqual({ type: 'message', conversationId: CONVO, messageId: 'msg-1' });
  });
});
