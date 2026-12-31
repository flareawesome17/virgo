-- Upload workers: uploads signed and recorded outside the API process.
--
-- One row per running upload worker, as media_workers is for media workers. A
-- table of its own for the same reason download_workers has one. Everything
-- else they need was in the database already.
--
-- An API from before this ignores it, so it can be rolled back to.
set local lock_timeout = '5s';

create table if not exists upload_workers (
  id          text primary key,
  version     text,
  started_at  timestamptz not null default now(),
  seen_at     timestamptz not null default now(),
  stopped_at  timestamptz
);
