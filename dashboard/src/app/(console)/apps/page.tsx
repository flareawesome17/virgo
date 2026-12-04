'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { AppClient, AppDevice, AppKind, AppsOnline, AppsSummary } from '@/api/console';
import { DataTable, type Column } from '@/components/console/data-table';
import {
  Panel,
  PageHeader,
  StatStrip,
  StatusDot,
  num,
  when,
} from '@/components/console/primitives';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { ONLINE_POLL_MS, useAppDevices, useApps, useAppsOnline, useMe } from '@/hooks/useConsole';
import { cn } from '@/lib/utils';

const CLIENT_LABEL: Record<AppClient | 'unknown', string> = {
  ios: 'iPhone app',
  android: 'Android app',
  desktop: 'Desktop app',
  web: 'Web',
  unknown: 'Not known yet',
};

const PLATFORM_LABEL: Record<string, string> = {
  ios: 'iOS',
  android: 'Android',
  windows: 'Windows',
  macos: 'macOS',
  web: 'Browser',
};

const KINDS: { value: AppKind | 'all'; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'phone', label: 'Phone' },
  { value: 'desktop', label: 'Desktop' },
  { value: 'web', label: 'Web' },
];

export default function AppsPage() {
  const summary = useApps();
  const online = useAppsOnline();

  return (
    <>
      <PageHeader
        title="Apps"
        description="Installed copies of the phone and desktop apps, what is open right now, and every signed-in device with the app and version it runs."
      />

      <div className="space-y-4">
        <OnlineNow data={online.data ?? summary.data?.online} isError={online.isError} />
        <Installs data={summary.data} isLoading={summary.isLoading} isError={summary.isError} />
        <Devices />
      </div>
    </>
  );
}

/** Seconds since `at`, ticking, so a stalled poll is visible rather than hidden. */
function useAge(at: string | undefined) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(id);
  }, []);
  return at ? Math.max(0, Math.round((now - new Date(at).getTime()) / 1_000)) : null;
}

function OnlineNow({ data, isError }: { data: AppsOnline | undefined; isError: boolean }) {
  const age = useAge(data?.at);
  // Two missed polls in a row: say so, rather than show an old number as live.
  const stale = isError || (age !== null && age * 1_000 > ONLINE_POLL_MS * 3);

  const phone = (data?.byClient.ios ?? 0) + (data?.byClient.android ?? 0);

  return (
    <Panel
      title="Online now"
      action={
        <StatusDot tone={!data ? 'muted' : stale ? 'warn' : 'ok'}>
          {!data
            ? 'Connecting…'
            : stale
              ? `Not updating · last ${age}s ago`
              : `Live · updated ${age}s ago`}
        </StatusDot>
      }
    >
      {!data ? (
        <Skeleton className="h-20 w-full" />
      ) : (
        <div className="grid gap-6 lg:grid-cols-[auto_1fr_1fr]">
          <div>
            <p className="text-4xl font-semibold tabular-nums tracking-tight">{num(data.devices)}</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {data.devices === 1 ? 'device' : 'devices'} with the app open ·{' '}
              {num(data.accounts)} {data.accounts === 1 ? 'account' : 'accounts'}
            </p>
          </div>

          <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:grid-cols-3">
            <Count label="Phone" value={phone} hint={`${num(data.byClient.ios)} iPhone · ${num(data.byClient.android)} Android`} />
            <Count label="Desktop" value={data.byClient.desktop} />
            <Count label="Web" value={data.byClient.web} />
            {data.byClient.unknown > 0 && <Count label="Not known yet" value={data.byClient.unknown} />}
          </dl>

          <div className="min-w-0">
            <p className="caption mb-1">Versions open now</p>
            {data.versions.length === 0 ? (
              <p className="text-xs text-muted-foreground">Nobody has an app open.</p>
            ) : (
              <ul className="space-y-0.5 text-xs">
                {data.versions.slice(0, 6).map((v) => (
                  <li key={`${v.client}-${v.version}`} className="flex justify-between gap-3">
                    <span className="truncate text-muted-foreground">
                      {CLIENT_LABEL[v.client]} <span className="font-mono text-foreground">{v.version}</span>
                    </span>
                    <span className="tabular-nums">{num(v.devices)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
      <p className="mt-3 text-xs text-muted-foreground">
        A device is online while its app holds a live connection: a phone only with the app on
        screen, a browser or the desktop app while it is open.
      </p>
    </Panel>
  );
}

function Count({ label, value, hint }: { label: string; value: number; hint?: string }) {
  return (
    <div className="min-w-0">
      <dt className="caption">{label}</dt>
      <dd className="text-xl font-semibold tabular-nums">{num(value)}</dd>
      {hint && <dd className="truncate text-xs text-muted-foreground">{hint}</dd>}
    </div>
  );
}

const INSTALL_ROWS: {
  key: string;
  label: string;
  match: (r: AppsSummary['installs'][number]) => boolean;
  download?: 'android' | 'windows' | 'macos';
}[] = [
  { key: 'ios', label: 'iPhone · App Store', match: (r) => r.platform === 'ios' },
  { key: 'play', label: 'Android · Google Play', match: (r) => r.channel === 'play' },
  { key: 'apk', label: 'Android · virgo.ph APK', match: (r) => r.channel === 'apk', download: 'android' },
  { key: 'windows', label: 'Desktop · Windows', match: (r) => r.platform === 'windows', download: 'windows' },
  { key: 'macos', label: 'Desktop · Mac', match: (r) => r.platform === 'macos', download: 'macos' },
];

function Installs({
  data,
  isLoading,
  isError,
}: {
  data: AppsSummary | undefined;
  isLoading: boolean;
  isError: boolean;
}) {
  if (isLoading) return <Skeleton className="h-40 w-full" />;
  if (isError || !data) {
    return (
      <Panel title="Installs">
        <p className="text-sm text-muted-foreground">Could not load the install counts.</p>
      </Panel>
    );
  }

  const sum = (pick: (r: AppsSummary['installs'][number]) => boolean, field: 'total' | 'new_30d' | 'active_30d') =>
    data.installs.filter(pick).reduce((n, r) => n + r[field], 0);
  const clicks = (p: string) => data.downloadClicks.find((c) => c.platform === p);
  const signedIn = (c: AppClient | 'unknown') => data.signedIn.find((s) => s.client === c);

  return (
    <div className="grid gap-4 xl:grid-cols-[2fr_1fr]">
      <Panel title="Installs" bodyClassName="space-y-3">
        {/* Phones and desktop as two strips: five in one leaves an empty cell. */}
        {[INSTALL_ROWS.slice(0, 3), INSTALL_ROWS.slice(3)].map((rows) => (
          <StatStrip
            key={rows[0].key}
            items={rows.map((row) => ({
              label: row.label,
              value: num(sum(row.match, 'total')),
              hint: `${num(sum(row.match, 'new_30d'))} new · ${num(sum(row.match, 'active_30d'))} used in 30 days`,
            }))}
          />
        ))}
        <table className="w-full text-xs">
          <thead className="text-muted-foreground">
            <tr className="text-left">
              <th className="py-1 font-medium">Downloads from virgo.ph</th>
              <th className="py-1 text-right font-medium">Button clicks</th>
              <th className="py-1 text-right font-medium">Last 30 days</th>
              <th className="py-1 text-right font-medium">GitHub file count</th>
            </tr>
          </thead>
          <tbody>
            {INSTALL_ROWS.filter((r) => r.download).map((row) => {
              const c = clicks(row.download!);
              return (
                <tr key={row.key} className="border-t">
                  <td className="py-1.5">{row.label}</td>
                  <td className="py-1.5 text-right tabular-nums">{num(c?.total ?? 0)}</td>
                  <td className="py-1.5 text-right tabular-nums">{num(c?.last_30d ?? 0)}</td>
                  <td className="py-1.5 text-right tabular-nums">
                    {data.github ? num(data.github[row.download!]) : '—'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="text-xs text-muted-foreground">
          An install is counted the first time an app opens with this version or later, so copies
          installed before it only appear once they update. App Store and Google Play download
          totals live in App Store Connect and the Play Console. GitHub&apos;s count misses
          downloads Cloudflare served from its cache, and on Windows it includes auto-updates.
        </p>
      </Panel>

      <Panel title="Signed-in devices">
        <dl className="space-y-1">
          {(['ios', 'android', 'desktop', 'web', 'unknown'] as const).map((c) => {
            const row = signedIn(c);
            if (c === 'unknown' && !row) return null;
            return (
              <div key={c} className="flex items-baseline justify-between gap-3 text-sm">
                <dt className="text-muted-foreground">{CLIENT_LABEL[c]}</dt>
                <dd className="tabular-nums">
                  <span className="font-medium">{num(row?.devices ?? 0)}</span>
                  <span className="ml-1 text-xs text-muted-foreground">
                    · {num(row?.accounts ?? 0)} accounts
                  </span>
                </dd>
              </div>
            );
          })}
        </dl>
        <p className="mt-3 text-xs text-muted-foreground">
          Sessions that can still refresh, from every account. One device is one sign-in.
        </p>
      </Panel>
    </div>
  );
}

function Devices() {
  const { can } = useMe();
  const [kind, setKind] = useState<AppKind | 'all'>('all');
  const [onlineOnly, setOnlineOnly] = useState(false);
  const [offset, setOffset] = useState(0);
  const [limit, setLimit] = useState(50);
  const { data, isLoading, isError, isFetching, refetch } = useAppDevices({
    kind: kind === 'all' ? undefined : kind,
    online: onlineOnly ? 1 : undefined,
    limit,
    offset,
  });
  const linkUsers = can('users.read');

  const columns: Column<AppDevice>[] = [
    {
      id: 'status',
      header: 'Status',
      cell: (d) =>
        d.online ? (
          <StatusDot tone="ok">Online</StatusDot>
        ) : (
          <StatusDot tone="muted">{d.lastOnlineAt ? `Seen ${when(d.lastOnlineAt)}` : 'Offline'}</StatusDot>
        ),
      csv: (d) => (d.online ? 'online' : (d.lastOnlineAt ?? '')),
    },
    {
      id: 'account',
      header: 'Account',
      cell: (d) => {
        const body = (
          <span className="block min-w-0 max-w-64">
            <span className="block truncate font-medium">{d.user.name || d.user.email}</span>
            {d.user.name && (
              <span className="block truncate text-xs text-muted-foreground">{d.user.email}</span>
            )}
          </span>
        );
        return linkUsers ? (
          <Link href={`/virgo-users/${d.user.id}`} className="hover:underline">
            {body}
          </Link>
        ) : (
          body
        );
      },
      csv: (d) => d.user.email,
    },
    {
      id: 'app',
      header: 'App',
      cell: (d) => (
        <span className="whitespace-nowrap">
          {d.client ? CLIENT_LABEL[d.client] : 'Not known yet'}
          {d.client === 'desktop' && d.platform && (
            <span className="text-muted-foreground"> · {PLATFORM_LABEL[d.platform] ?? d.platform}</span>
          )}
          {/* "Safari, on the web" → Safari: the browser is what tells two web sessions apart. */}
          {d.client === 'web' && (
            <span className="text-muted-foreground"> · {d.app.split(',')[0]}</span>
          )}
        </span>
      ),
      csv: (d) => `${d.client ?? ''} ${d.platform ?? ''}`.trim(),
    },
    {
      id: 'version',
      header: 'Version',
      cell: (d) =>
        d.appVersion || d.build ? (
          <span className="whitespace-nowrap font-mono text-xs">
            {d.appVersion ?? `build ${d.build}`}
            {d.appVersion && d.build && <span className="text-muted-foreground"> ({d.build})</span>}
          </span>
        ) : (
          <span className="text-xs text-muted-foreground">Not reported</span>
        ),
      csv: (d) => d.appVersion ?? d.build ?? '',
    },
    {
      id: 'device',
      header: 'Device',
      cell: (d) => (
<span className="whitespace-nowrap text-muted-foreground">{d.device}</span>
      ),
      csv: (d) => `${d.device} ${d.app}`,
      hideable: true,
    },
    {
      id: 'signedIn',
      header: 'Signed in',
      cell: (d) => <span className="whitespace-nowrap text-muted-foreground">{when(d.signedInAt)}</span>,
      csv: (d) => d.signedInAt,
      hideable: true,
    },
    {
      id: 'lastActive',
      header: 'Last active',
      cell: (d) => (
        <span className="whitespace-nowrap text-muted-foreground">
          {d.online ? 'now' : when(d.lastOnlineAt && d.lastOnlineAt > d.lastActiveAt ? d.lastOnlineAt : d.lastActiveAt)}
        </span>
      ),
      csv: (d) => d.lastActiveAt,
    },
  ];

  return (
    <DataTable<AppDevice>
      id="app-devices"
      columns={columns}
      rows={data?.data}
      rowKey={(d) => d.familyId}
      isLoading={isLoading}
      isError={isError}
      isFetching={isFetching}
      onRetry={() => void refetch()}
      empty={onlineOnly ? 'No device of this kind is online right now' : 'No signed-in devices of this kind'}
      filters={
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1" role="group" aria-label="App type">
            {KINDS.map((k) => (
              <Button
                key={k.value}
                size="sm"
                variant={kind === k.value ? 'secondary' : 'ghost'}
                aria-pressed={kind === k.value}
                className={cn(kind === k.value && 'font-semibold')}
                onClick={() => {
                  setKind(k.value);
                  setOffset(0);
                }}
              >
                {k.label}
              </Button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <Switch
              id="apps-online-only"
              checked={onlineOnly}
              onCheckedChange={(v) => {
                setOnlineOnly(v);
                setOffset(0);
              }}
            />
            <Label htmlFor="apps-online-only" className="text-xs">
              Online only
            </Label>
          </div>
        </div>
      }
      pagination={{
        offset,
        limit,
        total: data?.total ?? 0,
        onOffsetChange: setOffset,
        onLimitChange: (n) => {
          setLimit(n);
          setOffset(0);
        },
      }}
      exportName="devices"
      columnPicker
    />
  );
}
