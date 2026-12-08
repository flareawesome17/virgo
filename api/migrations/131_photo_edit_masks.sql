-- Photo editor, phase 4: masks.
--
-- Masks live inside the recipe (recipe.masks), so nothing new is stored, but
-- brush strokes make a recipe far heavier than sliders do: a few hundred
-- bytes a stroke. The server now allows a recipe of 64 KB of JSON
-- (MAX_RECIPE_BYTES) and a preset's settings of 80 KB (MAX_SETTINGS_BYTES);
-- these checks are the database's backstop above those, on the stored size.
-- jsonb is stored compressed when it is large, so 192 KB leaves the server's
-- own check as the one that refuses.
--
-- Rollback: an older image keeps its smaller limits in code and saves only
-- recipes under them, which these checks allow too.
set local lock_timeout = '5s';

alter table photo_edits
  drop constraint if exists photo_edits_recipe_shape,
  add constraint photo_edits_recipe_shape
    check (jsonb_typeof(recipe) = 'object' and pg_column_size(recipe) <= 196608);

alter table photo_edit_versions
  drop constraint if exists photo_edit_versions_recipe_shape,
  add constraint photo_edit_versions_recipe_shape
    check (jsonb_typeof(recipe) = 'object' and pg_column_size(recipe) <= 196608);

alter table photo_presets
  drop constraint if exists photo_presets_settings_shape,
  add constraint photo_presets_settings_shape
    check (jsonb_typeof(settings) = 'object' and pg_column_size(settings) <= 196608);
