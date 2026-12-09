-- Photo editor, phase 2: presets.
--
--   photo_presets         A person's saved looks: the ones they made in the
--                         editor and the ones they imported from Lightroom
--                         (.xmp, .lrtemplate). Kept on the account, not on a
--                         computer, so they follow the person to every app.
--
--   settings              Shaped by the apps (web/src/lib/photo-edit/presets.ts):
--                         which parts of an edit the preset sets, and to what.
--                         The server checks only that it is an object of a
--                         sane size, as it does for photo_edits.recipe.
--
--   source                Where an imported preset came from (file name,
--                         format, what could not be carried over), for the
--                         editor to show. Null for presets made in Virgo.
--
-- Rollback: an older image never reads or writes this table.
set local lock_timeout = '5s';

create table if not exists photo_presets (
  id          uuid        primary key default gen_random_uuid(),
  user_id     uuid        not null references users(id) on delete cascade,
  name        text        not null,
  group_name  text        not null,
  settings    jsonb       not null,
  source      jsonb,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint photo_presets_name_length check (char_length(name) between 1 and 120),
  constraint photo_presets_group_length check (char_length(group_name) between 1 and 120),
  constraint photo_presets_settings_shape
    check (jsonb_typeof(settings) = 'object' and pg_column_size(settings) <= 32768),
  constraint photo_presets_source_shape
    check (source is null or (jsonb_typeof(source) = 'object' and pg_column_size(source) <= 8192))
);

create index if not exists photo_presets_user_idx on photo_presets (user_id, group_name, name);
