import { Agent, type AgentOptions } from 'node:https';
import { Socket } from 'node:net';

type CreateConnection = Agent['createConnection'];
type Connection = NonNullable<ReturnType<CreateConnection>>;

/**
 * How long a new connection may take to be ready, secure handshake and all,
 * before another is opened beside it.
 *
 * On 2027-01-01 about one in five of the server's new connections to B2 never
 * opened, however long they were given, while a second one opened at once.
 * The ones that did open were ready within 0.6 s.
 */
const ANOTHER_AFTER_MS = 1_500;

/** The most opened for one request. All of them stuck is about 1 in 1,000. */
const MOST_AT_ONCE = 4;

/**
 * When to stop trying. The request handler's own `connectionTimeout` has
 * failed the request by then; this is so that nothing is left behind it.
 */
const GIVE_UP_AFTER_MS = 20_000;

export interface StorageAgentOptions extends AgentOptions {
  /** Called each time a connection was not ready and another was opened. */
  onSlow?: () => void;
  /** For the tests. */
  anotherAfterMs?: number;
  giveUpAfterMs?: number;
}

/**
 * The pool of connections to storage, for a line on which some never open.
 *
 * A new connection that is not ready soon gets company: another is opened
 * beside it, and the request has whichever is ready first. The first one is
 * not cut off, so a line that is only slow loses nothing by it, and nothing
 * is sent before there is a connection that works, so a stream is as safe as
 * a request that could be repeated.
 *
 * A shorter `connectionTimeout` would not do. It also counts the time a
 * request waits for one of the pool's connections to come free, so it would
 * fail requests whenever storage was busy; and it stops at the TCP
 * connection, so one that hangs in the secure handshake is never noticed.
 */
export class StorageAgent extends Agent {
  private readonly onSlow?: () => void;
  private readonly anotherAfterMs: number;
  private readonly giveUpAfterMs: number;

  constructor({ onSlow, anotherAfterMs, giveUpAfterMs, ...options }: StorageAgentOptions) {
    super(options);
    this.onSlow = onSlow;
    this.anotherAfterMs = anotherAfterMs ?? ANOTHER_AFTER_MS;
    this.giveUpAfterMs = giveUpAfterMs ?? GIVE_UP_AFTER_MS;
  }

  override createConnection(...[options, callback]: Parameters<CreateConnection>): undefined {
    const opening = new Set<Connection>();
    // Node counts a connection from when it is handed over. Without something
    // in its place until then, a burst would open any number of them.
    const place = this.holdPlace(options);
    let opened = 0;
    let done = false;

    const finish = (connection: Connection) => {
      if (done) return;
      done = true;
      clearInterval(another);
      clearTimeout(enough);
      for (const socket of opening) if (socket !== connection) socket.destroy();
      this.givePlaceUp(place, options);
      place.destroy();
      callback?.(null, connection);
    };
    // Not `callback(error)`: Node leaves a request that was waiting in the
    // queue in it then, and would open one connection after another for it.
    // What it expects is a connection that fails after it is handed over: the
    // request hears `error`, or if it has gone, the next one gets a new try.
    const fail = (error: Error) => {
      if (done) return;
      const failed = new Socket();
      failed.on('error', () => undefined); // for when there is nobody to hear it
      finish(failed);
      failed.destroy(error);
    };

    const open = () => {
      opened += 1;
      const socket = super.createConnection(options);
      if (!socket) return fail(new Error('No connection to storage was made'));
      const lost = (error: Error) => {
        opening.delete(socket);
        // Any other still on its way may yet come to something.
        if (opening.size === 0) fail(error);
      };
      const closed = () => lost(new Error('The connection to storage was closed'));
      opening.add(socket);
      socket.on('error', lost);
      socket.once('close', closed);
      socket.once('secureConnect', () => {
        socket.off('error', lost);
        socket.off('close', closed);
        finish(socket);
      });
    };

    const another = setInterval(() => {
      this.onSlow?.();
      open();
      if (opened === MOST_AT_ONCE) clearInterval(another);
    }, this.anotherAfterMs);
    const enough = setTimeout(
      () => fail(Object.assign(new Error('No connection to storage opened'), { code: 'ETIMEDOUT' })),
      this.giveUpAfterMs,
    );
    // The pool is being closed, and this with it.
    place.once('close', () => fail(new Error('The connections to storage were closed')));
    open();
    return undefined;
  }

  private holdPlace(options: Parameters<CreateConnection>[0]): Socket {
    const place = new Socket();
    const name = this.getName(options);
    (this.places[name] ??= []).push(place);
    return place;
  }

  private givePlaceUp(place: Socket, options: Parameters<CreateConnection>[0]): void {
    const places = this.places[this.getName(options)] ?? [];
    const at = places.indexOf(place);
    if (at !== -1) places.splice(at, 1);
  }

  /** Node's own list of connections in use, which its types mark read only. */
  private get places(): Record<string, Socket[] | undefined> {
    return this.sockets as Record<string, Socket[] | undefined>;
  }
}
