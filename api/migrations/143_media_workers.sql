-- Media workers: photo previews and films made outside the API process.
--
-- The queue itself needs nothing new: an upload's row already waits as
-- `pending` with the time it is due, and is claimed `for update skip locked`,
-- so any number of processes can take from it without two of them taking the
-- same file. What is new is knowing who is working.
--
-- An API from before this ignores all three, so it can be rolled back to.
set local lock_timeout = '5s';

-- One row per running worker, beaten every few seconds. The API makes the
-- previews itself while nobody here has been seen lately, which is how a
-- release can reach the server before its workers do, and what happens when
-- every worker stops. A stopped worker's row is kept a few days, so "they have
-- all stopped" can be told from "there never were any".
create table if not exists media_workers (
  id          text primary key,
  version     text,
  started_at  timestamptz not null default now(),
  seen_at     timestamptz not null default now(),
  stopped_at  timestamptz
);

-- Problems the owners have been emailed about and that are not over yet, one
-- row each, so a restart does not send the same alert again. Closing one
-- deletes it.
create table if not exists ops_alerts (
  name          text primary key,
  detail        text not null,
  opened_at     timestamptz not null default now(),
  last_sent_at  timestamptz
);

-- The poster backfill's lease. It was the one media job that took its files
-- without claiming them, which only one process at a time could do.
alter table user_files
  add column if not exists poster_next_at timestamptz;
