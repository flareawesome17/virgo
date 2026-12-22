-- Every film gets a poster frame again, and the films already stored are
-- given one.
--
-- Since 2026-10-22 (#208) albums showed the Virgo video icon for a film, a
-- poster was made only when a film was posted, and an hourly sweep deleted
-- every poster no showcase used. The media worker now makes one for each
-- film it processes (FilmPosterService.attach: a frame a tenth of the way in,
-- turned upright, an HDR film tonemapped to SDR, WebP in the private bucket
-- beside the film), the sweep is gone, and FilmPosterService.backfill works
-- through the films that have none, newest first.
--
--   poster_attempts   Frames tried and failed so far, by the worker or the
--                     backfill. The backfill gives up on a film at three, so
--                     one that ffmpeg cannot read is not retried forever.
--
-- Additive only. Rolling the image back is safe but costly: an older image's
-- hourly sweep deletes every poster no showcase uses, and the backfill makes
-- them again once this image is back.
set local lock_timeout = '5s';

alter table user_files
  add column if not exists poster_attempts smallint not null default 0;

-- What is still to give a poster. Empties as the backfill goes, and new
-- uploads pass through it only for the minute before the worker reaches them.
create index if not exists user_files_poster_missing_idx
  on user_files (created_at desc, key)
  where poster_key is null
    and processing_status = 'ready'
    and content_type like 'video/%';
