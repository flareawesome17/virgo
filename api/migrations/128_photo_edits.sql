-- Photo editor, phase 1: the edit a photo carries.
--
--   photo_edits           One row per edited photo: the settings the editor
--                         applies (exposure, white balance, crop, …) as JSON.
--                         The original object is never touched; the editor
--                         redraws the photo from it with these settings, and
--                         "Save" writes a separate JPEG through the normal
--                         upload path. So a row costs a few hundred bytes and
--                         counts toward nobody's storage.
--
--                         Keyed by the object key, like everything else that
--                         hangs off a file. It goes with the file: deleting
--                         the file (or the album's purge after 30 days)
--                         deletes the edit.
--
--   recipe                Shaped by the apps (web/src/lib/photo-edit/recipe.ts),
--                         versioned by its own `v`. The server stores it and
--                         checks only that it is an object of a sane size.
--
-- Rollback: an older image never reads or writes this table.
set local lock_timeout = '5s';

create table if not exists photo_edits (
  key         text        primary key
                          references user_files(key) on update cascade on delete cascade,
  recipe      jsonb       not null,
  updated_by  uuid        references users(id) on delete set null,
  updated_at  timestamptz not null default now(),
  constraint photo_edits_recipe_shape
    check (jsonb_typeof(recipe) = 'object' and pg_column_size(recipe) <= 32768)
);
