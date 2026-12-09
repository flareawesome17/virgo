-- Photo editor, phase 6b: the subject and sky the computer found, for the phone.
--
--   photo_edit_mattes     One row per photo and model: the greyscale picture
--                         (a "matte") the computer's model made of where the
--                         subject or the sky is, white where it is.
--
-- A Subject, Sky or Background mask keeps only which one it is, never its
-- pixels, and each computer finds it again with its own model. The phone has
-- no model, so when the computer finds one it saves its answer here, and the
-- phone draws those masks from it. A PNG of at most 1024 px on its long edge,
-- under 72 KB (the server refuses anything else), so a photo costs at most
-- two small rows and counts toward nobody's storage.
--
-- Keyed by the object key like photo_edits, and goes with the file.
--
-- Rollback: an older image never reads or writes this table.
set local lock_timeout = '5s';

create table if not exists photo_edit_mattes (
  key         text        not null
                          references user_files(key) on update cascade on delete cascade,
  model       text        not null,
  width       integer     not null,
  height      integer     not null,
  png         bytea       not null,
  made_by     uuid        references users(id) on delete set null,
  made_at     timestamptz not null default now(),
  primary key (key, model),
  constraint photo_edit_mattes_model check (model in ('subject', 'sky')),
  constraint photo_edit_mattes_size
    check (width between 8 and 1024 and height between 8 and 1024 and octet_length(png) <= 73728)
);
