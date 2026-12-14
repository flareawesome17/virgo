-- From the computer, Subject, Sky and People on the phone (boards 232–235):
-- the computer finds them for each copy it sends, so the phone can make
-- those masks with no signal.
--
--   shoot_shares.find_mattes   The computer finds subjects, skies and people
--                              for this shoot's copies ("Find subjects, skies
--                              and people for the phone", on by default). The
--                              phone reads it to say "still finding" or "off".
--
-- What it finds goes in photo_edit_mattes under each copy's key, as the
-- editor's own finds do, and goes when the copy does. No storage counted.
--
-- Rollback: an older image never reads the column; shoots it makes get the
-- default, false, so a phone says finding is off for them.
set local lock_timeout = '5s';

alter table shoot_shares add column if not exists find_mattes boolean not null default false;
