import type { IncomingMessage } from 'node:http';
import type { ConfigService } from '@nestjs/config';
import type { JwtService } from '@nestjs/jwt';
import type { WebSocket } from 'ws';
import type { DeviceActivityService } from './device-activity.service';
import type { PresenceService } from './presence.service';
import { RealtimeGateway } from './realtime.gateway';

/**
 * Admitting a socket, and ending a suspended account's live sessions.
 *
 * Sockets are faked: each records what was sent and how it was closed, and
 * authenticates the way a client does, with an `auth` frame as its first
 * message.
 */

function fakeSocket() {
  const handlers = new Map<string, (...args: unknown[]) => void>();
  const socket = {
    readyState: 1,
    on: jest.fn((event: string, fn: (...args: unknown[]) => void) => {
      handlers.set(event, fn);
    }),
    send: jest.fn(),
    close: jest.fn(),
    ping: jest.fn(),
  };
  const emit = (event: string, ...args: unknown[]) => handlers.get(event)?.(...args);
  return { socket, emit };
}

/** Lets the auth frame's account lookup, and whatever follows it, settle. */
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

function gatewayOver(
  mayConnect: (userId: string, familyId?: string) => Promise<boolean> = async () => true,
) {
  const jwt = {
    // The token is the account id, which is all these tests need of it.
    // A token may name its session after a colon: 'user-1:<family uuid>'.
    verify: jest.fn((token: string) => {
      const [sub, sid] = token.split(':');
      return sid ? { sub, sid } : { sub };
    }),
  };
  const config = { getOrThrow: jest.fn(() => 'secret') };
  const devices = {
    connected: jest.fn(async () => undefined),
    disconnected: jest.fn(async () => undefined),
  };
  const presence = {
    touch: jest.fn(async () => undefined),
    audienceFor: jest.fn(async () => [] as string[]),
    mayConnect: jest.fn(mayConnect),
    stillSignedIn: jest.fn(
      async (sockets: { userId: string; familyId?: string }[]) =>
        new Set(sockets.map((s) => (s.familyId ? `${s.userId}:${s.familyId}` : s.userId))),
    ),
  };
  const gateway = new RealtimeGateway(
    jwt as unknown as JwtService,
    config as unknown as ConfigService,
    presence as unknown as PresenceService,
    devices as unknown as DeviceActivityService,
  );

  const open = (
    userId: string,
    extra: { client?: unknown; headers?: Record<string, string> } = {},
  ) => {
    const s = fakeSocket();
    gateway.handleConnection(
      s.socket as unknown as WebSocket,
      { headers: extra.headers ?? {} } as unknown as IncomingMessage,
    );
    s.emit('message', JSON.stringify({ type: 'auth', token: userId, client: extra.client }));
    return s;
  };
  const connect = async (userId: string) => {
    const { socket } = open(userId);
    await settle();
    return socket;
  };
  const sent = (socket: { send: jest.Mock }) =>
    socket.send.mock.calls.map(([frame]) => JSON.parse(String(frame)) as { type: string });

  return { gateway, presence, devices, open, connect, sent };
}

describe('RealtimeGateway and sign-ins that end', () => {
  let gateway: RealtimeGateway | undefined;
  afterEach(() => gateway?.onModuleDestroy());
  const DEVICE = '6f1c1a0e-1d4b-4c8a-9a52-2f0d8c1b7e11';
  const OTHER = '0b8f3c55-8a1e-4d3e-b7a4-6c0d2e9f1a22';

  it('asks about the device, not only the account, when a socket opens', async () => {
    const h = gatewayOver();
    gateway = h.gateway;
    await h.connect(`user-1:${DEVICE}`);
    expect(h.presence.mayConnect).toHaveBeenCalledWith('user-1', DEVICE);
  });

  it('closes the sockets of a device that signed out, and keeps the rest', async () => {
    const h = gatewayOver();
    gateway = h.gateway;
    const signedOut = await h.connect(`user-1:${DEVICE}`);
    const stillIn = await h.connect(`user-1:${OTHER}`);
    h.presence.stillSignedIn.mockResolvedValueOnce(new Set([`user-1:${OTHER}`]));

    await expect(h.gateway.closeSignedOut()).resolves.toBe(1);
    expect(signedOut.close).toHaveBeenCalledWith(4001, 'Session ended');
    expect(stillIn.close).not.toHaveBeenCalled();
  });

  it('closes nothing when the database cannot answer', async () => {
    const h = gatewayOver();
    gateway = h.gateway;
    const socket = await h.connect(`user-1:${DEVICE}`);
    h.presence.stillSignedIn.mockRejectedValueOnce(new Error('connection reset'));

    await expect(h.gateway.closeSignedOut()).resolves.toBe(0);
    expect(socket.close).not.toHaveBeenCalled();
  });
});

describe('RealtimeGateway auth', () => {
  let gateway: RealtimeGateway | undefined;

  // The first connection starts the heartbeat interval; stop it.
  afterEach(() => gateway?.onModuleDestroy());

  it('admits an active account: ready, online, and announced', async () => {
    const h = gatewayOver();
    gateway = h.gateway;

    const socket = await h.connect('user-1');

    expect(h.presence.mayConnect).toHaveBeenCalledWith('user-1', undefined);
    expect(h.sent(socket)).toEqual([{ type: 'ready', userId: 'user-1' }]);
    expect(socket.close).not.toHaveBeenCalled();
    expect(h.gateway.isOnline('user-1')).toBe(true);
    expect(h.presence.touch).toHaveBeenCalledWith('user-1');
  });

  it('refuses a suspended account with 4001 even though its token is valid, and tells nobody', async () => {
    const h = gatewayOver(async (id) => id !== 'suspended');
    gateway = h.gateway;

    const socket = await h.connect('suspended');

    // 4001 is the code the clients treat as "stop", so it does not loop.
    expect(socket.close).toHaveBeenCalledWith(4001, 'Session ended');
    expect(h.sent(socket)).toEqual([]);
    expect(h.gateway.isOnline('suspended')).toBe(false);
    expect(h.presence.touch).not.toHaveBeenCalled();
    expect(h.presence.audienceFor).not.toHaveBeenCalled();
  });

  it('ignores typing from a socket still waiting on the account check', async () => {
    let answer: (allowed: boolean) => void = () => undefined;
    const h = gatewayOver(
      () =>
        new Promise<boolean>((resolve) => {
          answer = resolve;
        }),
    );
    gateway = h.gateway;
    const othersInConversation = jest.fn();
    Object.assign(h.presence, { othersInConversation });

    const { socket, emit } = h.open('suspended');
    emit('message', JSON.stringify({ type: 'typing', conversationId: 'convo-1' }));
    answer(false);
    await settle();

    expect(othersInConversation).not.toHaveBeenCalled();
    expect(socket.close).toHaveBeenCalledWith(4001, 'Session ended');
  });

  it('closes with a retryable code, not 4001, when the account cannot be checked', async () => {
    const h = gatewayOver(async () => {
      throw new Error('connection reset');
    });
    gateway = h.gateway;

    const socket = await h.connect('user-1');

    expect(socket.close).toHaveBeenCalledWith(1011, 'Try again');
    expect(h.gateway.isOnline('user-1')).toBe(false);
  });

  it('never registers a socket that closed while the check was in flight', async () => {
    let answer: (allowed: boolean) => void = () => undefined;
    const h = gatewayOver(
      () =>
        new Promise<boolean>((resolve) => {
          answer = resolve;
        }),
    );
    gateway = h.gateway;

    const { socket, emit } = h.open('user-1');
    socket.readyState = 3;
    emit('close');
    answer(true);
    await settle();

    expect(h.gateway.isOnline('user-1')).toBe(false);
    expect(h.presence.touch).not.toHaveBeenCalled();
  });

  it('ignores frames that parse to something other than an object, before or after auth', async () => {
    const h = gatewayOver();
    gateway = h.gateway;
    const anonymous = fakeSocket();
    h.gateway.handleConnection(
      anonymous.socket as unknown as WebSocket,
      { headers: {} } as unknown as IncomingMessage,
    );

    // `null` used to reach `payload.type` and throw out of the ws listener,
    // which ends the process.
    for (const frame of ['null', '42', '"auth"', '[]', 'true']) {
      expect(() => anonymous.emit('message', frame)).not.toThrow();
    }
    const { socket, emit } = h.open('user-1');
    await settle();
    expect(() => emit('message', 'null')).not.toThrow();

    expect(h.sent(socket)).toEqual([{ type: 'ready', userId: 'user-1' }]);
    expect(socket.close).not.toHaveBeenCalled();
  });

  it('keeps a socket on its first account: a second auth frame is ignored', async () => {
    const h = gatewayOver();
    gateway = h.gateway;

    const { emit } = h.open('user-1');
    await settle();
    emit('message', JSON.stringify({ type: 'auth', token: 'user-2' }));
    await settle();

    expect(h.presence.mayConnect).toHaveBeenCalledTimes(1);
    expect(h.gateway.isOnline('user-1')).toBe(true);
    expect(h.gateway.isOnline('user-2')).toBe(false);
  });

  it('caps frame size well below the ws default of 100 MiB', () => {
    const options = Reflect.getMetadata('websockets:gateway_options', RealtimeGateway) as {
      maxPayload?: number;
    };
    expect(options.maxPayload).toBeLessThanOrEqual(64 * 1024);
  });
});

describe('RealtimeGateway.closeUser', () => {
  let gateway: RealtimeGateway | undefined;

  afterEach(() => gateway?.onModuleDestroy());

  it("closes every one of that account's sessions with 4001, and nobody else's", async () => {
    const h = gatewayOver();
    gateway = h.gateway;
    const phone = await h.connect('user-1');
    const browser = await h.connect('user-1');
    const someoneElse = await h.connect('user-2');

    h.gateway.closeUser('user-1');

    // 4001 is the code the clients treat as "stop, do not retry".
    expect(phone.close).toHaveBeenCalledWith(4001, 'Session ended');
    expect(browser.close).toHaveBeenCalledWith(4001, 'Session ended');
    expect(someoneElse.close).not.toHaveBeenCalled();
    expect(h.gateway.isOnline('user-2')).toBe(true);
  });

  it('passes a given reason through', async () => {
    const h = gatewayOver();
    gateway = h.gateway;
    const socket = await h.connect('user-1');

    h.gateway.closeUser('user-1', 'Account suspended');

    expect(socket.close).toHaveBeenCalledWith(4001, 'Account suspended');
  });

  it('does nothing for an account with no sessions', async () => {
    const h = gatewayOver();
    gateway = h.gateway;
    const socket = await h.connect('user-2');

    expect(() => h.gateway.closeUser('user-1')).not.toThrow();
    expect(socket.close).not.toHaveBeenCalled();
  });

  it('refuses the reconnect a suspended client makes with its stored token', async () => {
    let suspended = false;
    const h = gatewayOver(async () => !suspended);
    gateway = h.gateway;
    await h.connect('user-1');

    suspended = true;
    h.gateway.closeUser('user-1', 'Account suspended');
    const again = await h.connect('user-1');

    expect(again.close).toHaveBeenCalledWith(4001, 'Session ended');
    expect(h.sent(again)).toEqual([]);
  });
});

describe('RealtimeGateway devices', () => {
  let gateway: RealtimeGateway | undefined;
  afterEach(() => gateway?.onModuleDestroy());

  const FAMILY = '11111111-2222-4333-8444-555555555555';

  it('records the app and version an auth frame reports, per signed-in device', async () => {
    const h = gatewayOver();
    gateway = h.gateway;

    h.open(`user-1:${FAMILY}`, { client: { platform: 'windows', version: '1.20.63' } });
    await settle();

    expect(h.devices.connected).toHaveBeenCalledWith({
      familyId: FAMILY,
      userId: 'user-1',
      client: 'desktop',
      platform: 'windows',
      appVersion: '1.20.63',
      build: null,
    });
    expect(h.gateway.onlineDevices()).toEqual([
      expect.objectContaining({ userId: 'user-1', familyId: FAMILY, client: 'desktop', appVersion: '1.20.63' }),
    ]);
  });

  it('falls back to the handshake for an app that reports nothing', async () => {
    const h = gatewayOver();
    gateway = h.gateway;

    h.open(`user-1:${FAMILY}`, {
      headers: { 'user-agent': 'Virgo/17 CFNetwork/3826.500.111 Darwin/24.4.0' },
    });
    await settle();

    expect(h.devices.connected).toHaveBeenCalledWith(
      expect.objectContaining({ client: 'ios', platform: 'ios', appVersion: null, build: '17' }),
    );
  });

  it('drops a reported value that is not plain text', async () => {
    const h = gatewayOver();
    gateway = h.gateway;

    h.open(`user-1:${FAMILY}`, { client: { platform: 'tv', version: '<b>1</b>' } });
    await settle();

    expect(h.devices.connected).toHaveBeenCalledWith(
      expect.objectContaining({ platform: null, appVersion: null }),
    );
  });

  it('counts two tabs on one sign-in as one device, and notes it leaving only when both close', async () => {
    const h = gatewayOver();
    gateway = h.gateway;

    const a = h.open(`user-1:${FAMILY}`, { client: { platform: 'web' } });
    const b = h.open(`user-1:${FAMILY}`, { client: { platform: 'web' } });
    await settle();
    expect(h.gateway.onlineDevices()).toHaveLength(1);

    a.emit('close');
    expect(h.devices.disconnected).not.toHaveBeenCalled();
    b.emit('close');
    expect(h.devices.disconnected).toHaveBeenCalledWith(FAMILY);
    expect(h.gateway.onlineDevices()).toEqual([]);
  });

  it('lists a token with no session as its own device and writes nothing for it', async () => {
    const h = gatewayOver();
    gateway = h.gateway;

    await h.connect('user-1');
    await h.connect('user-2');

    expect(h.gateway.onlineDevices()).toHaveLength(2);
    expect(h.devices.connected).not.toHaveBeenCalled();
  });
});

/**
 * A socket sending frames in a loop: typing frames reach the database, so the
 * excess is dropped, and a socket that keeps going is closed.
 */
describe('RealtimeGateway frame limit', () => {
  let gateway: RealtimeGateway | undefined;
  afterEach(() => gateway?.onModuleDestroy());

  it('drops frames past the limit, then closes the socket', async () => {
    const h = gatewayOver();
    gateway = h.gateway;
    const { socket, emit } = h.open('user-1');
    await settle();

    // The auth frame was the first of the window's 50, and answered with
    // a ready of its own: 49 pings got through.
    for (let i = 0; i < 60; i++) emit('message', JSON.stringify({ type: 'ping' }));
    const replies = h.sent(socket).filter((f) => f.type === 'ready').length;
    expect(replies).toBe(50);
    expect(socket.close).not.toHaveBeenCalled();

    for (let i = 0; i < 200; i++) emit('message', JSON.stringify({ type: 'ping' }));
    expect(socket.close).toHaveBeenCalledTimes(1);
    expect(socket.close).toHaveBeenCalledWith(1008, 'Too many messages');
  });

  it('lets a new window through', async () => {
    jest.useFakeTimers({ doNotFake: ['setImmediate'] });
    try {
      const h = gatewayOver();
      gateway = h.gateway;
      const { socket, emit } = h.open('user-1');
      await settle();
      for (let i = 0; i < 60; i++) emit('message', JSON.stringify({ type: 'ping' }));
      jest.advanceTimersByTime(10_000);
      socket.send.mockClear();
      emit('message', JSON.stringify({ type: 'ping' }));
      expect(h.sent(socket).map((f) => f.type)).toContain('ready');
    } finally {
      jest.useRealTimers();
    }
  });
});
