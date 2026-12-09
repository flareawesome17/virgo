-- Photo editor, phase 7: the lens a person chose for a camera whose photos
-- do not say which lens took them.
--
--   photo_edit_lens_choices   One row per person and camera: the lens (as the
--                             editor's lens table names it, "maker|model")
--                             and, for a zoom, the focal length it was set to.
--
-- Old manual lenses and lenses on an adapter write no lens into a photo, so
-- lens corrections cannot find their profile. The person chooses the lens
-- once on the computer; every photo from that camera that names no lens uses
-- it, on the computer and on the phone. A photo that names its lens always
-- uses its own.
--
-- Small and personal: at most 200 cameras a person (the server keeps to
-- that), gone with the account.
--
-- Rollback: an older image never reads or writes this table.
set local lock_timeout = '5s';

create table if not exists photo_edit_lens_choices (
  user_id     uuid        not null references users(id) on delete cascade,
  camera      text        not null,
  lens        text        not null,
  focal       real,
  updated_at  timestamptz not null default now(),
  primary key (user_id, camera),
  constraint photo_edit_lens_choices_size
    check (char_length(camera) between 3 and 200 and char_length(lens) between 3 and 200),
  constraint photo_edit_lens_choices_focal
    check (focal is null or (focal > 0 and focal <= 2000))
);
