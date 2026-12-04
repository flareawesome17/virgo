import { Injectable, Logger } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import type { SessionClient } from '../auth/device-label';

/** What an app says about itself in its socket's `auth` frame. */
export interface ReportedClient {
  /** ios | android | windows | macos | web. */
  platform: ClientPlatform | null;
  /** The app's own version: 1.3.7 on a phone, 1.20.63 on the web. */
  version: string | null;
  /** The native build number, where there is one. */
  build: string | null;
}

export type ClientPlatform = 'ios' | 'android' | 'windows' | 'macos' | 'web';

const PLATFORMS = new Set<ClientPlatform>(['ios', 'android', 'windows', 'macos', 'web']);

/** Versions and builds are short and plain; anything else is dropped, not stored. */
const VERSION = /^[0-9A-Za-z][0-9A-Za-z.+_-]{0,39}$/;

/**
 * Reads the optional `client` field of an auth frame.
 *
 * Apps from before this send no such field, and a client is free to send
 * anything, so every part is checked and a bad part becomes null rather than
 * refusing the socket: this is a label for the console, not an identity.
 */
export function readReportedClient(raw: unknown): ReportedClient {
  const value = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const text = (v: unknown) => (typeof v === 'string' && VERSION.test(v) ? v : null);
  const platform =
    typeof value.platform === 'string' && PLATFORMS.has(value.platform as ClientPlatform)
      ? (value.platform as ClientPlatform)
      : null;
  return { platform, version: text(value.version), build: text(value.build) };
}

/** The app a platform belongs to: windows and macos are the desktop app. */
export function clientOfPlatform(platform: ClientPlatform | null): SessionClient | null {
  if (platform === 'windows' || platform === 'macos') return 'desktop';
  return platform;
}

/**
 * The iPhone app's build number, from the User-Agent iOS puts on its requests:
 * `Virgo/17 CFNetwork/3826.500.111 Darwin/24.4.0`. It is how a phone from
 * before the auth frame carried a version can still be told apart; Android's
 * `okhttp/4.12.0` says nothing about the app.
 */
export function iosBuildFromUserAgent(userAgent: string | null | undefined): string | null {
  const match = /^[^/\s]+\/(\d+(?:\.\d+)*)\s+CFNetwork\//.exec(userAgent ?? '');
  return match ? match[1] : null;
}

export interface DeviceConnection {
  familyId: string;
  userId: string;
  client: SessionClient | null;
  platform: ClientPlatform | null;
  appVersion: string | null;
  build: string | null;
}

/**
 * Remembers which app each signed-in device last connected with, and when.
 *
 * Written by the realtime gateway as a device's socket opens and closes, so
 * the console can show "desktop app 1.20.63, online 3 minutes ago" for a
 * device that is not connected now. Fire-and-forget: a failed write costs the
 * console a stale label, never the socket.
 */
@Injectable()
export class DeviceActivityService {
  private readonly logger = new Logger(DeviceActivityService.name);

  constructor(private readonly db: DatabaseService) {}

  async connected(device: DeviceConnection): Promise<void> {
    try {
      // A value the app did not send keeps the one it sent before: a web tab
      // reconnecting from a build without the field must not blank the version.
      await this.db.query(
        `insert into device_activity
                (family_id, user_id, client, platform, app_version, build, last_online_at)
         values ($1, $2, $3, $4, $5, $6, now())
         on conflict (family_id) do update
            set user_id        = excluded.user_id,
                client         = coalesce(excluded.client, device_activity.client),
                platform       = coalesce(excluded.platform, device_activity.platform),
                app_version    = coalesce(excluded.app_version, device_activity.app_version),
                build          = coalesce(excluded.build, device_activity.build),
                last_online_at = now()`,
        [
          device.familyId,
          device.userId,
          device.client,
          device.platform,
          device.appVersion,
          device.build,
        ],
      );
    } catch (err) {
      this.logger.debug(`Could not record a device connecting: ${String(err)}`);
    }
  }

  async disconnected(familyId: string): Promise<void> {
    try {
      await this.db.query(
        `update device_activity set last_online_at = now() where family_id = $1`,
        [familyId],
      );
    } catch (err) {
      this.logger.debug(`Could not record a device leaving: ${String(err)}`);
    }
  }
}
