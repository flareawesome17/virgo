import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import type { IncomingMessage } from 'node:http';
import type { Server, WebSocket } from 'ws';
import type { JwtPayload } from '../auth/auth.service';
import { sessionClient, type SessionClient } from '../auth/device-label';
import {
  clientOfPlatform,
  DeviceActivityService,
  iosBuildFromUserAgent,
  readReportedClient,
  type ClientPlatform,
} from './device-activity.service';
import { PresenceService, sessionKey } from './presence.service';

/**
 * What a notification is about.
 *
 * The client switches on this to decide which cached queries went stale, so
 * adding a topic here means adding a case there — a topic nothing handles is
 * still delivered, it just refreshes nothing.
 */
export type NotificationTopic =
  | 'friend-request'
  | 'friend-accepted'
  | 'collaborator-invite'
  | 'collaborator-response'
  | 'event-invite'
  | 'event-response'
  /**
   * Somebody changed an event you are on — moved it, renamed it, or edited
   * anything else about it. Sent to everyone who accepted plus the organiser,
   * minus whoever made the change.
   */
  | 'event-updated'
  /** Someone wants to hire you, and said what for. */
  | 'hire-enquiry'
  | 'hire-response'
  /** Someone applied to a job you posted, or answered your application. */
  | 'job-application'
  | 'job-response'
  | 'reminder'
  /** A plan started, lapsed, or failed to renew. */
  | 'billing'
  /** Delivered files removed by an album's retention setting. */
  | 'retention'
  /** A client finished choosing from a delivery and sent their picks. */
  | 'client-picks'
  /** Support answered a ticket this account opened. */
  | 'support'
  /** A booking was created, changed, agreed or cancelled. */
  | 'booking'
  /**
   * A payment a client owes is due tomorrow, or overdue. Under the
   * bookings switch in settings, beside the "Got paid?" question.
   */
  | 'money'
  /** A reward is being offered to this account, and is waiting to be claimed. */
  | 'promo'
  /**
   * A new version of the app this client is running. Never sent over the
   * socket — it is targeted at a platform and version, and a socket frame goes
   * to every session an account has open, phone and browser alike. It reaches
   * the list through the feed, which asks each client what it is.
   */
  | 'app-update'
  /**
   * News from Virgo, sent from the console to a segment of accounts. In the
   * 'updates' category, so whoever switched those off is not pushed.
   */
  | 'announcement';

/** What the server pushes. Discriminated on `type`. */
export type ServerEvent =
  | { type: 'ready'; userId: string }
  | { type: 'message'; conversationId: string; message: unknown }
  | { type: 'message-deleted'; conversationId: string; messageId: string; scope: 'me' | 'everyone' }
  /** The sender changed a message's words. Carries the message as readers get it. */
  | { type: 'message-edited'; conversationId: string; message: unknown }
  /**
   * Somebody reacted to a message, changed their reaction, or took it back
   * (`reaction: null`). One reaction per person, so this replaces theirs.
   */
  | {
      type: 'reaction';
      conversationId: string;
      messageId: string;
      userId: string;
      reaction: string | null;
    }
  | { type: 'read'; conversationId: string; userId: string; at: string }
  | { type: 'delivered'; conversationId: string; userId: string; at: string }
  | { type: 'conversation'; conversationId: string }
  /**
   * A chat's pinned messages changed. Only the id: each app asks for the pins
   * it may see. Apps from before pins ignore it.
   */
  | { type: 'pins'; conversationId: string }
  /**
   * Everything that is not chat: friend requests, invitations, reminders.
   *
   * One envelope rather than an event type per feature. Each of these needs
   * the same three things on the client — refresh the affected list, show
   * something, buzz — and a shared shape means a new notification is a new
   * `topic`, not a new branch in every client.
   */
  /**
   * A job was posted, to everyone connected except whoever posted it.
   *
   * Deliberately not a `notification`: those are addressed to a person and
   * ring their phone. This is ambient — the board changed — so it carries no
   * text and exists only so an open client can bump its badge and refetch
   * without waiting for a poll.
   */
  | { type: 'job-posted'; slug: string; at: string }
  /**
   * A workspace was deleted, to the owner's devices and everyone who was a
   * member. Without it, a phone went on showing a workspace deleted from the
   * desktop until something happened to refetch, and that looked like the
   * desktop had lost it.
   *
   * Not a notification either: it is how open clients let go of the
   * workspace's cached screens, and the owner's own devices would otherwise be
   * told about something they just did.
   */
  | { type: 'workspace-deleted'; workspaceId: string; at: string }
  /** The owner brought a deleted workspace back: the same people, told the same way. */
  | { type: 'workspace-restored'; workspaceId: string; at: string }
  | {
      type: 'notification';
      /**
       * The stored row this frame corresponds to, so a client can mark it read
       * straight from the toast rather than refetching the list to find it.
       *
       * Optional because storing is non-fatal: if the insert failed the
       * notification is still worth delivering, it just cannot be pointed at.
       */
      id?: string;
      topic: NotificationTopic;
      title: string;
      body: string;
      /** Whatever the tap handler needs to route; mirrors the push payload. */
      data: Record<string, unknown>;
      at: string;
    }
  /**
   * Somebody came online or went offline.
   *
   * Sent only to their direct-chat partners and friends, never across a
   * block — see PresenceService. `lastSeenAt` is what to show once `online`
   * is false.
   */
  | { type: 'presence'; userId: string; online: boolean; lastSeenAt: string | null }
  /**
   * Somebody started or stopped typing in a conversation.
   *
   * Carries the name so the client can render "Ana is typing" without a
   * lookup — the typist may not be in any list the reader has loaded.
   */
  | {
      type: 'typing';
      conversationId: string;
      userId: string;
      name: string;
      typing: boolean;
    };

interface Session {
  socket: WebSocket;
  userId: string;
  /** Cleared once the socket authenticates. */
  authTimer?: NodeJS.Timeout;
  /** An auth frame has been accepted; the socket takes no other. */
  authenticating?: boolean;
  alive: boolean;
  /**
   * The signed-in device (refresh_tokens.family_id), from the token's `sid`.
   * Absent for a token issued before sessions had one.
   */
  familyId?: string;
  /** Which app: from the auth frame, else worked out from the handshake. */
  client: SessionClient | null;
  platform: ClientPlatform | null;
  appVersion: string | null;
  build: string | null;
  /** The handshake's User-Agent, kept only until the socket authenticates. */
  userAgent?: string;
  connectedAt: number;
  /** Frames in the current FRAME_WINDOW_MS, and when that window began. */
  frames: number;
  framesSince: number;
}

/** One open app, as the console's Apps page lists it. */
export interface OnlineDevice {
  userId: string;
  familyId: string | null;
  client: SessionClient | null;
  platform: ClientPlatform | null;
  appVersion: string | null;
  build: string | null;
  connectedAt: Date;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function header(request: IncomingMessage | undefined, name: string): string | null {
  const value = request?.headers?.[name];
  return typeof value === 'string' ? value : null;
}

/**
 * Live delivery for chat.
 *
 * A plain WebSocket rather than socket.io or SSE. React Native has no native
 * EventSource, and socket.io's protocol would mean a client library on both
 * platforms; `WebSocket` is built into the browser and into React Native, so
 * one transport covers everything with no dependency on either client.
 *
 * Authentication is a first *message*, not a query parameter. A browser cannot
 * set headers on a WebSocket handshake, and the usual workaround —
 * `?token=…` — writes the access token into URLs, which land in proxy logs and
 * browser history. Sending it in the opening frame keeps it out of both.
 */
/**
 * ws defaults to 100 MiB, and every frame — before anyone has authenticated —
 * is turned into a string and parsed on the main thread. The largest real frame
 * is the auth one (a token and a few version strings), so 16 KiB leaves plenty
 * of room; ws closes the socket with 1009 on anything bigger.
 */
const MAX_FRAME_BYTES = 16 * 1024;

@Injectable()
@WebSocketGateway({ path: '/ws', maxPayload: MAX_FRAME_BYTES })
export class RealtimeGateway implements OnModuleDestroy {
  private readonly logger = new Logger(RealtimeGateway.name);

  @WebSocketServer()
  private server?: Server;

  /** userId -> their open sockets. Somebody may have the app and the web open. */
  private readonly sessions = new Map<string, Set<Session>>();
  private readonly bySocket = new WeakMap<WebSocket, Session>();
  private heartbeat?: NodeJS.Timeout;
  private signInCheck?: NodeJS.Timeout;

  /** An unauthenticated socket gets this long before it is dropped. */
  private static readonly AUTH_GRACE_MS = 10_000;
  /** Ping interval. Cloudflare closes idle tunnelled sockets around 100s. */
  private static readonly PING_MS = 30_000;
  /**
   * How often open sockets are checked against their sign-in. A socket only
   * proves who it is once, on open, so without this one stayed connected —
   * receiving messages and showing the person online — after a sign-out,
   * a password reset or a pause, for as long as the connection held.
   */
  private static readonly SIGN_IN_CHECK_MS = 60_000;
  /** Frames a socket may send per window before the rest are dropped… */
  private static readonly FRAME_WINDOW_MS = 10_000;
  private static readonly FRAME_LIMIT = 50;
  /** …and how many in one window before it is closed. */
  private static readonly FRAME_CLOSE_AT = 200;

  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly presence: PresenceService,
    private readonly devices: DeviceActivityService,
  ) {}

  /**
   * Called by Nest for each new connection.
   *
   * Named `handleConnection` by convention; the adapter wires it up.
   */
  handleConnection(socket: WebSocket, request?: IncomingMessage): void {
    this.startHeartbeat();

    // Which app this is, from what the handshake already carries: the desktop
    // app's loopback Origin, the phones' native User-Agents. The same rule as
    // sign-in (device-label.ts), so a socket and its session agree.
    const userAgent = header(request, 'user-agent');
    const session: Session = {
      socket,
      userId: '',
      alive: true,
      client: sessionClient(userAgent, header(request, 'origin')),
      platform: null,
      appVersion: null,
      build: null,
      userAgent: userAgent ?? undefined,
      connectedAt: Date.now(),
      frames: 0,
      framesSince: Date.now(),
      authTimer: setTimeout(() => {
        // Never authenticated. 4001 rather than a plain close so the client
        // can tell this apart from a network drop and not retry blindly.
        this.close(socket, 4001, 'Authentication timed out');
      }, RealtimeGateway.AUTH_GRACE_MS),
    };
    this.bySocket.set(socket, session);

    // A listener that throws is an uncaught exception, which ends the process:
    // every user's API, not just this socket. Nothing a client sends should be
    // able to do that, so the whole handler is fenced.
    socket.on('message', (raw: Buffer | string) => {
      if (!this.admitFrame(session)) return;
      try {
        this.onMessage(session, raw);
      } catch (err) {
        this.logger.warn(`Dropped a socket frame that failed: ${String(err)}`);
      }
    });
    socket.on('pong', () => {
      session.alive = true;
    });
    socket.on('close', () => this.forget(session));
    socket.on('error', () => this.forget(session));
  }

  /**
   * A socket's frames are counted in short windows. Typing frames reach the
   * database, so a client sending them in a loop could keep it busy for
   * everyone; past FRAME_LIMIT a window's frames are dropped, and a socket
   * that keeps going is closed (1008, which sends a client round its backoff).
   * The apps send a typing frame every few seconds and a ping now and then,
   * nowhere near either line.
   */
  private admitFrame(session: Session): boolean {
    const now = Date.now();
    if (now - session.framesSince >= RealtimeGateway.FRAME_WINDOW_MS) {
      session.framesSince = now;
      session.frames = 0;
    }
    session.frames += 1;
    if (session.frames > RealtimeGateway.FRAME_CLOSE_AT) {
      if (session.frames === RealtimeGateway.FRAME_CLOSE_AT + 1) {
        this.close(session.socket, 1008, 'Too many messages');
      }
      return false;
    }
    return session.frames <= RealtimeGateway.FRAME_LIMIT;
  }

  private onMessage(session: Session, raw: Buffer | string): void {
    let payload: {
      type?: string;
      token?: string;
      conversationId?: string;
      typing?: boolean;
      client?: unknown;
    };
    try {
      payload = JSON.parse(raw.toString()) as typeof payload;
    } catch {
      return; // Not ours; ignore rather than dropping the connection.
    }
    // `null`, a number, a string and an array all parse fine and are not ours.
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return;

    if (payload.type === 'ping') {
      this.send(session.socket, { type: 'ready', userId: session.userId });
      return;
    }

    if (payload.type === 'typing') {
      // Ignored before authentication: an unauthenticated socket has no
      // identity to attribute typing to.
      if (!session.userId || !payload.conversationId) return;
      void this.relayTyping(
        session.userId,
        payload.conversationId,
        payload.typing !== false,
      );
      return;
    }

    if (payload.type !== 'auth' || typeof payload.token !== 'string' || !payload.token) return;
    // One identity per socket. The apps authenticate once, on open. A second
    // auth frame (another account's token, or the same one in a loop) would
    // re-register the socket under a new user without leaving the old one's
    // set, and cost a database round trip each time.
    if (session.userId || session.authenticating) return;
    session.authenticating = true;

    let claims: JwtPayload;
    try {
      claims = this.jwt.verify<JwtPayload>(payload.token, {
        secret: this.config.getOrThrow<string>('JWT_ACCESS_SECRET'),
      });
    } catch {
      this.close(session.socket, 4001, 'Invalid token');
      return;
    }

    // What the app says it is. Older apps send nothing here, and keep what
    // the handshake told us.
    const reported = readReportedClient(payload.client);
    session.client = clientOfPlatform(reported.platform) ?? session.client;
    session.platform =
      reported.platform ??
      (session.client === 'ios' || session.client === 'android' ? session.client : null);
    session.appVersion = reported.version;
    session.build =
      reported.build ??
      (session.client === 'ios' ? iosBuildFromUserAgent(session.userAgent) : null);
    session.userAgent = undefined;
    if (claims.sid && UUID.test(claims.sid)) session.familyId = claims.sid;

    void this.register(session, claims.sub);
  }

  /**
   * Admits a socket whose token checked out, unless the account has since
   * been suspended or deleted.
   *
   * A valid token is not enough on its own: one issued just before a
   * suspension lives on for up to fifteen minutes, and closeUser only ends the
   * sockets open at that moment. This is what refuses the reconnect.
   *
   * Nothing is recorded until the answer is back — no user id on the session,
   * so typing frames are still ignored, and the auth timer still running, so a
   * lookup that hangs ends in a close rather than a socket left half-open.
   */
  private async register(session: Session, userId: string): Promise<void> {
    let allowed: boolean;
    try {
      allowed = await this.presence.mayConnect(userId, session.familyId);
    } catch (err) {
      // Not a refusal. 1011 sends the client round its usual backoff; 4001
      // would stop it until the app next came to the foreground.
      this.logger.warn(`Could not check account for a socket: ${String(err)}`);
      clearTimeout(session.authTimer);
      this.close(session.socket, 1011, 'Try again');
      return;
    }
    if (!allowed) {
      clearTimeout(session.authTimer);
      this.close(session.socket, 4001, 'Session ended');
      return;
    }
    // It closed, or the auth timer ran out, while the lookup was in flight.
    // Registering it now would leave a dead socket in the map for good.
    if (session.socket.readyState !== 1) return;

    clearTimeout(session.authTimer);
    session.authTimer = undefined;
    session.userId = userId;

    const set = this.sessions.get(userId) ?? new Set<Session>();
    // Somebody with the app and the web open has two sockets. Only the first
    // is a transition from offline — announcing on every socket would flicker
    // them "online" repeatedly for anyone watching.
    const wasOffline = set.size === 0;
    set.add(session);
    this.sessions.set(userId, set);

    this.send(session.socket, { type: 'ready', userId });
    if (wasOffline) void this.announcePresence(userId, true);
    if (session.familyId) {
      void this.devices.connected({
        familyId: session.familyId,
        userId,
        client: session.client,
        platform: session.platform,
        appVersion: session.appVersion,
        build: session.build,
      });
    }
  }

  /**
   * Tells the people entitled to know — PresenceService decides who.
   *
   * Fire-and-forget: presence is decoration, and a failure here must not
   * affect the socket that triggered it.
   */
  private async announcePresence(userId: string, online: boolean): Promise<void> {
    try {
      await this.presence.touch(userId);
      const audience = await this.presence.audienceFor(userId);
      if (audience.length === 0) return;

      this.emitToUsers(audience, {
        type: 'presence',
        userId,
        online,
        // Only meaningful when they have gone; while online the client shows
        // "online" and ignores this.
        lastSeenAt: online ? null : new Date().toISOString(),
      });
    } catch (err) {
      this.logger.debug(`Presence announce failed: ${String(err)}`);
    }
  }

  /**
   * Passes a typing signal to the rest of the conversation.
   *
   * Nothing is stored. A typing indicator is only true for the couple of
   * seconds it is on screen, and a row recording that somebody was typing at
   * 11:04 is a record nobody asked to keep.
   */
  private async relayTyping(
    userId: string,
    conversationId: string,
    typing: boolean,
  ): Promise<void> {
    try {
      const { allowed, others, name } =
        await this.presence.othersInConversation(userId, conversationId);
      if (!allowed || others.length === 0) return;

      this.emitToUsers(others, {
        type: 'typing',
        conversationId,
        userId,
        name,
        typing,
      });
    } catch (err) {
      this.logger.debug(`Typing relay failed: ${String(err)}`);
    }
  }

  /**
   * Every app open right now, one entry per signed-in device.
   *
   * A device with two sockets — two browser tabs sharing one sign-in — is one
   * entry, the earlier connection. A socket from a token with no session id
   * cannot be matched to a device and is an entry of its own.
   */
  onlineDevices(): OnlineDevice[] {
    const byDevice = new Map<string, OnlineDevice>();
    let anonymous = 0;
    for (const [userId, set] of this.sessions) {
      for (const s of set) {
        const key = s.familyId ?? `socket:${anonymous++}`;
        const existing = byDevice.get(key);
        if (existing && existing.connectedAt.getTime() <= s.connectedAt) continue;
        byDevice.set(key, {
          userId,
          familyId: s.familyId ?? null,
          client: s.client,
          platform: s.platform,
          appVersion: s.appVersion,
          build: s.build,
          connectedAt: new Date(s.connectedAt),
        });
      }
    }
    return [...byDevice.values()];
  }

  /** Whether this account has a socket open right now. */
  isOnline(userId: string): boolean {
    return (this.sessions.get(userId)?.size ?? 0) > 0;
  }

  /** Of these accounts, the ones currently connected. */
  onlineAmong(userIds: readonly string[]): Set<string> {
    return new Set(userIds.filter((id) => this.isOnline(id)));
  }

  /**
   * Pushes an event to every socket these users have open.
   *
   * Best-effort and never throws: realtime is an accelerator on top of the
   * REST API, and a dead socket must not fail the request that triggered it.
   * A client that misses an event still catches up on its next poll.
   */
  emitToUsers(userIds: readonly string[], event: ServerEvent): void {
    for (const userId of new Set(userIds)) {
      const set = this.sessions.get(userId);
      if (!set) continue;
      for (const session of set) this.send(session.socket, event);
    }
  }

  /**
   * Sends to every connected session except one.
   *
   * For board-level changes, where the audience is "anyone looking" rather
   * than a named list. `except` keeps a poster from being told about their
   * own post, which would show them a badge for something they just wrote.
   */
  broadcast(event: ServerEvent, except?: string): void {
    for (const [userId, set] of this.sessions) {
      if (userId === except) continue;
      for (const session of set) this.send(session.socket, event);
    }
  }

  /** Whether anyone is listening — lets callers skip work when nobody is. */
  hasListeners(userId: string): boolean {
    return (this.sessions.get(userId)?.size ?? 0) > 0;
  }

  /**
   * Ends every session this account has open, for a console suspension.
   *
   * 4001, the code for a refused token, because the clients treat it as "stop"
   * and do not retry on a timer. They do reconnect when the app returns to the
   * foreground or the tab becomes visible, with the access token they stored,
   * which can still be valid; the suspension check in `register` is what
   * refuses those. Walks a copy, because `forget` edits the set as each socket
   * closes.
   */
  closeUser(userId: string, reason = 'Session ended'): void {
    for (const session of [...(this.sessions.get(userId) ?? [])]) {
      this.close(session.socket, 4001, reason);
    }
  }

  private send(socket: WebSocket, event: ServerEvent): void {
    // 1 === OPEN. Comparing the numeric constant avoids importing the enum.
    if (socket.readyState !== 1) return;
    try {
      socket.send(JSON.stringify(event));
    } catch (err) {
      this.logger.debug(`Dropped a frame: ${String(err)}`);
    }
  }

  private close(socket: WebSocket, code: number, reason: string): void {
    try {
      socket.close(code, reason);
    } catch {
      // Already gone.
    }
  }

  private forget(session: Session): void {
    clearTimeout(session.authTimer);
    const set = this.sessions.get(session.userId);
    if (!set) return;
    if (!set.delete(session)) return;

    // The device's last socket: note when it was last online. Another tab on
    // the same sign-in still open means the device has not left.
    const familyId = session.familyId;
    if (familyId && ![...set].some((other) => other.familyId === familyId)) {
      void this.devices.disconnected(familyId);
    }
    if (set.size > 0) return;

    // Their last socket. Closing the app on the phone while the web is still
    // open is not going offline, which is why this only fires once the set
    // empties.
    this.sessions.delete(session.userId);
    if (session.userId) void this.announcePresence(session.userId, false);
  }

  /**
   * Drops sockets that have stopped answering.
   *
   * A TCP connection through a tunnel can be silently dead for a long time; a
   * half-open socket that is never cleaned up leaks memory and makes
   * `hasListeners` lie.
   */
  private startHeartbeat(): void {
    if (this.heartbeat) return;
    this.signInCheck = setInterval(() => {
      void this.closeSignedOut();
    }, RealtimeGateway.SIGN_IN_CHECK_MS);
    this.heartbeat = setInterval(() => {
      for (const set of this.sessions.values()) {
        for (const session of set) {
          if (!session.alive) {
            this.close(session.socket, 4002, 'No pong');
            this.forget(session);
            continue;
          }
          session.alive = false;
          try {
            session.socket.ping();
          } catch {
            this.forget(session);
          }
        }
      }
    }, RealtimeGateway.PING_MS);
  }

  /**
   * Closes every socket whose sign-in has ended since it connected, by any
   * path: see PresenceService.stillSignedIn. 4001, like closeUser, so the
   * client stops rather than retrying on a timer; its next reconnect is
   * refused in register for the same reason.
   */
  async closeSignedOut(): Promise<number> {
    const open: Session[] = [];
    for (const set of this.sessions.values()) open.push(...set);
    if (open.length === 0) return 0;
    let live: Set<string>;
    try {
      live = await this.presence.stillSignedIn(
        open.map((s) => ({ userId: s.userId, familyId: s.familyId })),
      );
    } catch (err) {
      // A database blip is not a sign-out. The next round tries again.
      this.logger.warn(`Could not check open sockets' sign-ins: ${String(err)}`);
      return 0;
    }
    let closed = 0;
    for (const session of open) {
      if (live.has(sessionKey(session.userId, session.familyId))) continue;
      this.close(session.socket, 4001, 'Session ended');
      closed += 1;
    }
    return closed;
  }

  onModuleDestroy(): void {
    if (this.heartbeat) clearInterval(this.heartbeat);
    if (this.signInCheck) clearInterval(this.signInCheck);
    for (const set of this.sessions.values()) {
      for (const session of set) this.close(session.socket, 1001, 'Server shutting down');
    }
    this.sessions.clear();
  }
}
