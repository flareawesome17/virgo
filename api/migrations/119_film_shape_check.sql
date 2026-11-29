-- Every film is measured again, once, and any measured wrong is redone.
--
-- A film's width and height came from ffprobe, and the rotation was read from
-- the first side-data entry only. An iPhone's Dolby Vision film (HDR, the
-- camera's default) lists a "DOVI configuration record" before the display
-- matrix that holds its rotation, so a portrait clip was stored as landscape:
-- 1920x1080 for a picture that is 1080x1920. The playback copy, the streaming
-- ladder and a post's film copy were all scaled to that stored size, and
-- ffmpeg squeezed the upright frames into it. The clip played as a landscape
-- picture stretched sideways, on the phones, the web and client links alike.
--
-- New uploads are measured right (rotationOf in media-processing.service.ts)
-- and every copy now takes its shape from the decoded frame (frame-scale.ts).
-- FilmShapeSweep measures the films already stored, newest first, a few a
-- minute, and only where the shape comes out different does it redo the
-- playback copy, drop and queue the ladder again, and copy the film into any
-- post again. Nothing is marked as processing meanwhile: a film keeps playing
-- from what it has until its new copy is in place.
--
--   shape_checked_at   When this film's shape was measured by the new code.
--                      Set by processing too, so new uploads are never swept.
--   shape_attempts     Tries so far. Given up on at three.
--   shape_next_at      Leased until, or not to be tried again before.
--
-- Additive only. Deploys roll the image back without reversing migrations,
-- and an older image neither reads nor writes these columns.
set local lock_timeout = '5s';

alter table user_files
  add column if not exists shape_checked_at timestamptz,
  add column if not exists shape_attempts smallint not null default 0,
  add column if not exists shape_next_at timestamptz;

-- What is still to measure. Small, and empties as the sweep goes: only films
-- with a copy to play, and only until each is measured.
create index if not exists user_files_shape_unchecked_idx
  on user_files (created_at desc, key)
  where shape_checked_at is null
    and (proxy_key is not null or hls_prefix is not null);
