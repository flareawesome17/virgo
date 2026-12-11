-- Masking, phase 4: People and Object masks, found on the computer, for the phone.
--
--   photo_edit_mattes     Now also keeps what the people and object finders
--                         made, one row each (see 132):
--                           person          everyone in the photo
--                           hair, face-skin, body-skin, clothes, accessories
--                                           each area of people
--                           object-<8 hex>  what was found in one box drawn
--                                           round it; the hex names the box
--                                           (web masks.ts objectKey)
--
-- The computer finds people once a photo and saves every area, so a phone
-- can keep a People mask to any of them. Objects are kept for the 16 boxes
-- saved last on a photo (the API trims older ones), so a photo holds at most
-- 24 rows of under 72 KB each, still counted toward nobody's storage.
--
-- Rollback: an older image reads and writes only 'subject' and 'sky', which
-- this still allows; rows it doesn't know are never asked for.
set local lock_timeout = '5s';

alter table photo_edit_mattes
  drop constraint if exists photo_edit_mattes_model;
alter table photo_edit_mattes
  add constraint photo_edit_mattes_model
  check (
    model in ('subject', 'sky', 'person', 'hair', 'face-skin', 'body-skin', 'clothes', 'accessories')
    or model ~ '^object-[0-9a-f]{8}$'
  );
