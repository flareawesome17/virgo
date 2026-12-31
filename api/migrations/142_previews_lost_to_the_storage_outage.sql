-- Photographs whose previews failed because storage could not be reached are
-- tried again, from their first attempt.
--
-- From 2026-12-27 to 2026-12-31 the API had no connection to storage left to
-- use (each was held by a download whose client had gone; see client-gone.ts).
-- Every try at a thumbnail in those days ended before the photograph was
-- read, each was counted, and at five the photograph was given up on for
-- good: 279 were failed on 2026-12-31, 178 of them past their last try, with
-- nothing wrong with any of them. The same went for HEICs waiting to become
-- JPEGs.
--
-- Tries that never reach storage are no longer counted (storage-outage.ts).
-- This gives back the ones that were:
--
--   photographs   all that are failed, whenever it was. The reason was only
--                 ever logged, so which failed for another one cannot be told
--                 here; such a file fails its five tries again, two files a
--                 minute, and is left alone as before. `processed_at` stays,
--                 so the newest are still tried first.
--   display       those marked done by their upload whose previews were never
--   copies        made (an API restarted while it worked on them), and which
--                 the display backfill then gave up on: 169, none with a
--                 thumbnail or any copy. It makes all of them, ten a minute.
--   HEICs         those whose recorded error is a connection to storage.
--
-- Re-running it only gives tries back again, and no column changes, so an
-- API from before this carries on as it did.
set local lock_timeout = '5s';

update user_files
   set processing_attempts = 0,
       next_processing_at = null
 where processing_status = 'failed'
   and content_type like 'image/%';

-- -1 is DISPLAY_GAVE_UP in display-backfill.service.ts.
update user_files
   set display_version = null,
       display_attempts = 0,
       display_next_at = null
 where display_version = -1
   and thumb_key is null
   and content_type like 'image/%';

update user_files
   set heic_attempts = 0,
       heic_next_at = null,
       heic_error = null
 where content_type in ('image/heic', 'image/heif')
   and converted_at is null
   and (heic_error like '%did not establish a connection%'
        or heic_error like '%ECONNRESET%'
        or heic_error like '%ETIMEDOUT%'
        or heic_error like '%ENOTFOUND%'
        or heic_error like '%EAI_AGAIN%'
        or heic_error like '%socket hang up%'
        or heic_error = 'aborted');
