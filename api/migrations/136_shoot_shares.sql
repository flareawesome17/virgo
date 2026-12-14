-- From the computer (phone editor round 2, part 4; boards 222, 227–229): a
-- shoot in the desktop Photo editor's local Library, also edited on the phone.
--
--   shoot_shares        One row a shoot the computer shares with the phone:
--                       its name, and the computer it lives on (its hostname,
--                       as the desktop app reads it), for "from STUDIO-PC".
--
--   shoot_share_items   One row a photo in it. local_id is the photo's id in
--                       the computer's catalog. key is its editing copy: a
--                       2048 px JPEG the computer uploads under scope
--                       'shoots', a user_files row like any upload, so it
--                       counts toward storage and goes when the file does.
--                       Its edit is the copy's photo_edits row, so the phone
--                       edits it with the photo editor's own endpoints.
--                       flag and rating are the computer's culling marks;
--                       marks_at moves when the phone changes them, so the
--                       computer can pick them up.
--
-- The RAW files never leave the computer.
--
-- Rollback: an older image never reads or writes these tables. Copies a
-- rolled-back server still holds are ordinary files of the owner's.
set local lock_timeout = '5s';

create table if not exists shoot_shares (
  id          uuid        primary key default gen_random_uuid(),
  user_id     uuid        not null references users(id) on delete cascade,
  name        text        not null check (char_length(name) between 1 and 200),
  computer    text        check (char_length(computer) <= 100),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists shoot_shares_user on shoot_shares (user_id, updated_at desc);

create table if not exists shoot_share_items (
  share_id    uuid        not null references shoot_shares(id) on delete cascade,
  local_id    bigint      not null,
  key         text        not null unique
                          references user_files(key) on update cascade on delete cascade,
  name        text        not null check (char_length(name) between 1 and 255),
  taken       text        check (char_length(taken) <= 40),
  width       integer,
  height      integer,
  flag        smallint    not null default 0 check (flag between -1 and 1),
  rating      smallint    not null default 0 check (rating between 0 and 5),
  marks_at    timestamptz,
  added_at    timestamptz not null default now(),
  primary key (share_id, local_id)
);
create index if not exists shoot_share_items_marks on shoot_share_items (share_id, marks_at)
  where marks_at is not null;
