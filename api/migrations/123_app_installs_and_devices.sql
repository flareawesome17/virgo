-- Apps in the console: how many copies are installed, which devices are open
-- right now, and which app and version each signed-in device runs.
--
--   app_installs           One row per installed copy of the phone or desktop
--                          app. `install_id` is a random UUID the app makes on
--                          its first launch and keeps on the device, so an
--                          uninstall and reinstall is a second install. It is
--                          not tied to an account and nothing else is stored:
--                          no IP address, no device identifier. Copies
--                          installed before this shipped appear the first time
--                          they open an update that sends it, so the count
--                          starts low and fills in. `runtime_version` is what
--                          tells a Google Play install from the virgo.ph APK:
--                          the two are separate builds with separate runtimes
--                          (see AppsService.PLAY_RUNTIMES).
--
--   app_download_clicks    A click on a download button on virgo.ph: the APK
--                          or a desktop installer. Counted from the page,
--                          because the file itself is cached by Cloudflare and
--                          most downloads never reach the API.
--
--   device_activity        Per signed-in device (refresh_tokens.family_id):
--                          which app and version it last connected with, and
--                          when it was last online. Written when its live
--                          connection opens and closes. Devices that signed in
--                          before their session had a family have no row.
--
-- Additive only. Deploys roll the image back without reversing migrations,
-- and an older image ignores all three.
set local lock_timeout = '5s';

create table if not exists app_installs (
  install_id      uuid primary key,
  platform        text not null
                  check (platform in ('ios', 'android', 'windows', 'macos')),
  app_version     text check (char_length(app_version) <= 40),
  build           text check (char_length(build) <= 40),
  runtime_version text check (char_length(runtime_version) <= 80),
  first_seen_at   timestamptz not null default now(),
  last_seen_at    timestamptz not null default now()
);

create index if not exists app_installs_platform_idx
  on app_installs (platform, first_seen_at);

create table if not exists app_download_clicks (
  id         bigint generated always as identity primary key,
  platform   text not null check (platform in ('android', 'windows', 'macos')),
  filename   text check (char_length(filename) <= 200),
  created_at timestamptz not null default now()
);

create index if not exists app_download_clicks_platform_idx
  on app_download_clicks (platform, created_at);

create table if not exists device_activity (
  family_id      uuid primary key,
  user_id        uuid not null references users (id) on delete cascade,
  client         text check (client is null or client in ('ios', 'android', 'desktop', 'web')),
  platform       text check (char_length(platform) <= 20),
  app_version    text check (char_length(app_version) <= 40),
  build          text check (char_length(build) <= 40),
  last_online_at timestamptz not null default now()
);

create index if not exists device_activity_user_idx
  on device_activity (user_id);
