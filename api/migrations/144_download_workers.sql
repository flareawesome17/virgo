-- Download workers: client downloads served outside the API process.
--
-- Zips were a list in the API's memory: what is waiting, what is being built,
-- what is on disk. Only one process could have that list, and a restart lost
-- it along with every finished zip. It lives here now, so any process can take
-- the next one to build and any can send one that is ready.
--
-- An API from before this ignores both tables, so it can be rolled back to.
set local lock_timeout = '5s';

-- One row per running download worker, as media_workers is for media workers.
-- A table of its own: an older API counts every row of media_workers as
-- somebody making previews.
create table if not exists download_workers (
  id          text primary key,
  version     text,
  started_at  timestamptz not null default now(),
  seen_at     timestamptz not null default now(),
  stopped_at  timestamptz
);

-- One row per distinct album and set of files, waiting, being built, on disk
-- or lately failed. The zip itself is <id>.zip in the download cache volume.
create table if not exists download_zips (
  id            text primary key,
  -- Whose album it is: whose turn it uses up, and whose zips go first when
  -- the disk share is full. Their account going takes the row, and the next
  -- sweep takes the file.
  owner_id      uuid not null references users(id) on delete cascade,
  zip_name      text not null,
  state         text not null check (state in ('queued', 'building', 'ready', 'failed')),
  -- What goes in it, for whoever builds it. Emptied once there is nothing
  -- left to build.
  files         jsonb,
  file_count    integer not null,
  -- The files' bytes together, when every size is known.
  total_bytes   bigint,
  -- How far a build has got; once ready, `bytes` is the zip's size.
  done          integer not null default 0,
  bytes         bigint not null default 0,
  attempts      integer not null default 0,
  queued_at     timestamptz not null default now(),
  started_at    timestamptz,
  finished_at   timestamptz,
  -- The builder, and until when it may be taken for alive.
  claimed_by    text,
  lease_until   timestamptz,
  -- Last asked about: nobody asking means nobody waiting.
  polled_at     timestamptz not null default now(),
  -- Last asked about or sent, for its lifetime on disk.
  used_at       timestamptz not null default now(),
  -- Not to be removed before this: it is being sent, or about to be.
  held_until    timestamptz not null default now(),
  failure       text
);

create index if not exists download_zips_state_idx on download_zips (state, queued_at);
-- For the cascade above.
create index if not exists download_zips_owner_idx on download_zips (owner_id);
