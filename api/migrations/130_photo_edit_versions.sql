-- Photo editor, phase 3: versions.
--
--   photo_edit_versions   Named snapshots of a photo's edit ("Warm, soft",
--                         "Black and white"), so one photo can carry several
--                         looks and the person can go back to any of them.
--                         The photo's current edit stays in photo_edits;
--                         choosing a version copies its recipe there, and
--                         "Update" copies the current edit back into it.
--
--                         Same access as photo_edits: reading needs download,
--                         saving, renaming and deleting need manage. Goes with
--                         the file, as photo_edits does. At most 50 a photo,
--                         checked by the server.
--
-- Rollback: an older image never reads or writes this table.
set local lock_timeout = '5s';

create table if not exists photo_edit_versions (
  id          uuid        primary key default gen_random_uuid(),
  key         text        not null
                          references user_files(key) on update cascade on delete cascade,
  name        text        not null,
  recipe      jsonb       not null,
  created_by  uuid        references users(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint photo_edit_versions_name_length check (char_length(name) between 1 and 80),
  constraint photo_edit_versions_recipe_shape
    check (jsonb_typeof(recipe) = 'object' and pg_column_size(recipe) <= 32768)
);

create index if not exists photo_edit_versions_key_idx on photo_edit_versions (key, created_at);
