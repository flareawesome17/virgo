-- Uploads the server has signed but nobody has confirmed yet.
--
-- Storage is counted from user_files, and a row is only written when the
-- client confirms. Before this table an upload that was never confirmed was
-- counted nowhere and cleaned up by nothing: a free account could ask for
-- upload URL after upload URL, each checked against the same unchanged usage,
-- send the bytes, never confirm, and keep them in B2 for good.
--
-- A row per signed single PUT or multipart start (background-upload batches
-- keep their own rows in upload_handoffs). It counts toward the storage of the
-- account it will be billed to until `counts_until`, is dropped when the file
-- is confirmed or abandoned, and past `expires_at` a sweep deletes the object
-- if it was never confirmed — only keys listed here, so nothing the server
-- derives from a file (thumbnails, posters) is ever at risk.
--
-- Additive. An older API image never reads it.
set local lock_timeout = '5s';

create table if not exists upload_reservations (
  -- The object key the server minted.
  key           text        primary key,
  -- Whose storage it will count toward: the album's owner for an upload into
  -- somebody else's album, as statObject bills it.
  user_id       uuid        not null references users(id) on delete cascade,
  -- Who asked for the URL; only they may sign its parts.
  uploader_id   uuid        not null references users(id) on delete cascade,
  size_bytes    bigint      not null check (size_bytes > 0),
  -- Set for a file sent in parts: its upload and how many parts it declared.
  upload_id     text,
  part_count    integer     check (part_count is null or part_count > 0),
  created_at    timestamptz not null default now(),
  -- Held against the storage until then. Short for a single PUT, whose URL
  -- lasts fifteen minutes; renewed by every part URL of a multipart upload.
  counts_until  timestamptz not null,
  -- Past this, an unconfirmed object is deleted.
  expires_at    timestamptz not null
);

-- assertCanStore's sum, per billed account.
create index if not exists upload_reservations_user
  on upload_reservations (user_id, counts_until);

-- The sweep's queue.
create index if not exists upload_reservations_expires
  on upload_reservations (expires_at);
