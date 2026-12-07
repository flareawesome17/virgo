-- Indexes for the foreign keys that a delete has to look through.
--
-- Deleting a row in user_files makes Postgres find every row that points at
-- its key, to cascade or to null it out. Five tables point at user_files(key)
-- and none of them had an index that starts with the key: their primary keys
-- and unique constraints lead with the parent (album, showcase, link, owner),
-- which is right for reading a gallery and useless for this. So every file
-- deleted scanned all five tables in full, and a trash purge or an account
-- deletion does that once per file — thousands of times in one transaction.
--
-- messages.reply_to_id is the same shape inside chat: deleting a message looks
-- for the replies that quote it.
--
-- Partial where the column can be empty. A foreign-key check asks for one key,
-- which is never null, so the rows without one only make the index bigger.
--
-- (messages.recipient_id, listed in the audit, no longer exists: 019 replaced
-- the sender/recipient table with conversations before anything was written.)
--
-- Plain CREATE INDEX, not CONCURRENTLY: the migrator runs each file inside a
-- transaction, where CONCURRENTLY is refused. These tables are small enough
-- that each build takes moments, and while it runs it holds writes to that
-- table, not reads. The timeout is there so that waiting behind some other
-- long lock fails this deploy cleanly instead of queueing every write behind
-- it.
--
-- Additive only. An older image ignores indexes, so a rollback needs nothing.
set local lock_timeout = '10s';

create index if not exists portfolio_items_file_key_idx
  on portfolio_items (file_key)
  where file_key is not null;

create index if not exists album_picks_file_key_idx
  on album_picks (file_key);

create index if not exists showcase_items_file_key_idx
  on showcase_items (file_key)
  where file_key is not null;

create index if not exists album_share_link_files_file_key_idx
  on album_share_link_files (file_key);

create index if not exists albums_cover_key_idx
  on albums (cover_key)
  where cover_key is not null;

create index if not exists messages_reply_to_id_idx
  on messages (reply_to_id)
  where reply_to_id is not null;
