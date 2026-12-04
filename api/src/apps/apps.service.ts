import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { describeDevice, type SessionClient } from '../auth/device-label';
import { DownloadsService } from '../downloads/downloads.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';

export type InstallPlatform = 'ios' | 'android' | 'windows' | 'macos';
export type DownloadPlatform = 'android' | 'windows' | 'macos';

/** Where an installed copy came from. */
export type InstallChannel = 'app_store' | 'play' | 'apk' | 'desktop';

/** The console's filter: an app type rather than a platform. */
export type AppKind = 'phone' | 'desktop' | 'web';

const KIND_CLIENTS: Record<AppKind, SessionClient[]> = {
  phone: ['ios', 'android'],
  desktop: ['desktop'],
  web: ['web'],
};

/**
 * Android build numbers (versionCode) that went to Google Play as an AAB.
 *
 * Every other Android build is the APK virgo.ph serves. The two are built from
 * the same commit with the same runtime, and nothing a running app can read
 * from JavaScript says which store installed it, so the build number is the
 * only tell: EAS numbers builds from one remote counter, so an APK and an AAB
 * never share one. Add each AAB's versionCode here when it is built.
 */
export const PLAY_ANDROID_BUILDS: readonly string[] = ['3', '8', '10'];

export interface InstallPing {
  installId: string;
  platform: InstallPlatform;
  version?: string | null;
  build?: string | null;
  runtimeVersion?: string | null;
}

export interface DeviceListQuery {
  kind?: AppKind;
  onlineOnly?: boolean;
  limit?: number;
  offset?: number;
}

/**
 * The console's Apps page: installs, what is open now, and every signed-in
 * device with the app it runs.
 *
 * Installs and download clicks are written by public endpoints the apps and
 * virgo.ph call (AppsController); devices come from the sessions the API
 * already keeps and from the realtime gateway, which knows what is connected.
 */
@Injectable()
export class AppsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly realtime: RealtimeGateway,
    private readonly downloads: DownloadsService,
  ) {}

  // ---------------------------------------------------------------- writes

  /**
   * An installed copy saying it exists. The first ping is the install; later
   * ones only move `last_seen_at` and the version on, so "active in the last
   * 30 days" needs no second table.
   */
  async recordInstall(ping: InstallPing): Promise<void> {
    await this.db.query(
      `insert into app_installs (install_id, platform, app_version, build, runtime_version)
       values ($1, $2, $3, $4, $5)
       on conflict (install_id) do update
          set last_seen_at    = now(),
              app_version     = coalesce(excluded.app_version, app_installs.app_version),
              build           = coalesce(excluded.build, app_installs.build),
              runtime_version = coalesce(excluded.runtime_version, app_installs.runtime_version)
        where app_installs.platform = excluded.platform`,
      [
        ping.installId,
        ping.platform,
        ping.version ?? null,
        ping.build ?? null,
        ping.runtimeVersion ?? null,
      ],
    );
  }

  async recordDownloadClick(platform: DownloadPlatform, filename?: string | null): Promise<void> {
    await this.db.query(
      `insert into app_download_clicks (platform, filename) values ($1, $2)`,
      [platform, filename ?? null],
    );
  }

  // ----------------------------------------------------------------- reads

  /** Everything on the page that is not the device list. */
  async summary() {
    const [installs, clicks, devices, github] = await Promise.all([
      this.db.query<{
        platform: InstallPlatform;
        channel: InstallChannel;
        total: number;
        new_30d: number;
        active_30d: number;
      }>(
        `select platform,
                case
                  when platform = 'ios' then 'app_store'
                  when platform = 'android' and build = any($1::text[]) then 'play'
                  when platform = 'android' then 'apk'
                  else 'desktop'
                end as channel,
                count(*)::int as total,
                count(*) filter (where first_seen_at > now() - interval '30 days')::int as new_30d,
                count(*) filter (where last_seen_at  > now() - interval '30 days')::int as active_30d
           from app_installs
          group by 1, 2
          order by 1, 2`,
        [PLAY_ANDROID_BUILDS],
      ),
      this.db.query<{ platform: DownloadPlatform; total: number; last_30d: number }>(
        `select platform,
                count(*)::int as total,
                count(*) filter (where created_at > now() - interval '30 days')::int as last_30d
           from app_download_clicks
          group by 1
          order by 1`,
      ),
      this.db.query<{ client: SessionClient | 'unknown'; devices: number; accounts: number }>(
        `${LIVE_DEVICES}
         select coalesce(${CLIENT}, 'unknown') as client,
                count(*)::int as devices,
                count(distinct l.user_id)::int as accounts
           from live l
           left join device_activity d on d.family_id = l.family_id
          group by 1
          order by 1`,
      ),
      this.downloads.releaseDownloadCounts().catch(() => null),
    ]);

    return {
      installs,
      downloadClicks: clicks,
      signedIn: devices,
      github,
      online: this.online(),
    };
  }

  /**
   * What is open right now. Read from the gateway's memory, so it is free to
   * ask often: the console polls this every few seconds.
   */
  online() {
    const devices = this.realtime.onlineDevices();
    const byClient: Record<SessionClient | 'unknown', number> = {
      ios: 0,
      android: 0,
      desktop: 0,
      web: 0,
      unknown: 0,
    };
    const versions = new Map<string, { client: SessionClient | 'unknown'; version: string; devices: number }>();
    for (const d of devices) {
      const client = d.client ?? 'unknown';
      byClient[client]++;
      const version = d.appVersion ?? (d.build ? `build ${d.build}` : 'unknown');
      const key = `${client}|${version}`;
      const entry = versions.get(key) ?? { client, version, devices: 0 };
      entry.devices++;
      versions.set(key, entry);
    }
    return {
      at: new Date().toISOString(),
      devices: devices.length,
      accounts: new Set(devices.map((d) => d.userId)).size,
      byClient,
      versions: [...versions.values()].sort((a, b) => b.devices - a.devices),
    };
  }

  /**
   * Every signed-in device, online ones first. A device is a session that can
   * still refresh, as in the customer's own Devices list; its app and version
   * are what it last connected with.
   */
  async devices(query: DeviceListQuery) {
    const limit = Math.min(Math.max(query.limit ?? 50, 1), 200);
    const offset = Math.max(query.offset ?? 0, 0);
    const live = this.realtime.onlineDevices();
    const connected = new Map(
      live.filter((d) => d.familyId).map((d) => [d.familyId as string, d]),
    );
    const onlineIds = [...connected.keys()];
    const clients = query.kind ? KIND_CLIENTS[query.kind] : null;

    const rows = await this.db.query<{
      family_id: string;
      user_id: string;
      display_name: string | null;
      email: string;
      client: SessionClient | null;
      platform: string | null;
      app_version: string | null;
      build: string | null;
      user_agent: string | null;
      signed_in_at: Date;
      last_active_at: Date;
      last_online_at: Date | null;
      total: number;
    }>(
      `${LIVE_DEVICES}
       select l.family_id, l.user_id, u.display_name, u.email,
              ${CLIENT} as client,
              d.platform, d.app_version, d.build, l.user_agent,
              first.signed_in_at, l.last_active_at, d.last_online_at,
              count(*) over ()::int as total
         from live l
         join users u on u.id = l.user_id
         left join device_activity d on d.family_id = l.family_id
         cross join lateral (
           select min(t.created_at) as signed_in_at
             from refresh_tokens t
            where t.family_id = l.family_id or t.id = l.family_id
         ) first
        where ($1::text[] is null or ${CLIENT} = any($1::text[]))
          and (not $2 or l.family_id = any($3::uuid[]))
        order by (l.family_id = any($3::uuid[])) desc,
                 greatest(d.last_online_at, l.last_active_at) desc nulls last
        limit $4 offset $5`,
      [clients, query.onlineOnly ?? false, onlineIds, limit, offset],
    );

    // The console's paged shape, as every other list there.
    return {
      total: rows[0]?.total ?? 0,
      data: rows.map((r) => {
        const now = connected.get(r.family_id);
        const label = describeDevice(r.user_agent, r.client);
        return {
          familyId: r.family_id,
          user: { id: r.user_id, name: r.display_name, email: r.email },
          client: now?.client ?? r.client,
          platform: now?.platform ?? r.platform,
          appVersion: now?.appVersion ?? r.app_version,
          build: now?.build ?? r.build,
          device: label.device,
          app: label.app,
          signedInAt: r.signed_in_at,
          lastActiveAt: r.last_active_at,
          lastOnlineAt: r.last_online_at,
          online: Boolean(now),
          connectedAt: now?.connectedAt ?? null,
        };
      }),
    };
  }
}

/**
 * Which app a device is: what it last reported on its live connection, else
 * what its session recorded at sign-in, else the rule device-label.ts applies
 * to the User-Agent, for sessions from before either was kept. The desktop
 * app cannot be told from a browser by User-Agent, so an old desktop session
 * reads as the web until it next connects.
 */
const CLIENT = `coalesce(
  d.client,
  l.client,
  case
    when l.user_agent like 'Mozilla%' then 'web'
    when l.user_agent ~ 'CFNetwork|Darwin' then 'ios'
    when l.user_agent ~* 'okhttp' then 'android'
  end)`;

/**
 * The signed-in devices: refresh-token families with a token that can still
 * refresh. Only those tokens are read, so this stays small however long the
 * table's history of rotated tokens grows. A rotation copies the client and
 * the User-Agent forward, so the newest live token carries both.
 */
const LIVE_DEVICES = `
  with live as (
    select coalesce(t.family_id, t.id) as family_id,
           t.user_id,
           max(t.created_at) as last_active_at,
           (array_agg(t.client order by t.created_at desc)
              filter (where t.client is not null))[1] as client,
           (array_agg(t.user_agent order by t.created_at desc)
              filter (where t.user_agent is not null))[1] as user_agent
      from refresh_tokens t
     where t.revoked_at is null and t.expires_at > now()
     group by 1, 2
  )`;
