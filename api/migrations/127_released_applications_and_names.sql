-- Re-booking after a cancellation, and names that were never chosen.
--
--   hiring_applications.released_at
--                          Set when the application's booking is cancelled
--                          (BookingsService CANCEL_SQL). A cancelled booking
--                          left its application accepted, and there is one
--                          application per person per role, so the creative
--                          whose booking fell through could never apply for
--                          that role again, nor be accepted for it. A
--                          released application is history: it keeps its
--                          status and its cancelled booking, stops counting
--                          as "applied" in the apps, and no longer takes the
--                          person's one place for the role.
--
--   friends.friend_name, user_blocks.blocked_name
--                          Copies of the other person's name, written when
--                          the row was. For someone with no display name the
--                          copy was the part of their email before the @.
--                          Those copies become the person's chosen name if
--                          they have one now, else the neutral name the app
--                          uses (common/display-name.ts). Copies of a chosen
--                          name, and free-text friends, are left as they are.
--
-- Rollback: an older image ignores released_at and inserts into
-- hiring_applications without ON CONFLICT, so the partial index serves it as
-- the old one did for every application that was not released.
set local lock_timeout = '5s';

alter table hiring_applications
  add column if not exists released_at timestamptz;

update hiring_applications a
   set released_at = jb.cancelled_at
  from job_bookings jb
 where jb.application_id = a.id
   and jb.cancelled_at is not null
   and a.released_at is null;

-- One live application per person per role. The same coalesce as 048, so a
-- null role still counts once.
create unique index if not exists hiring_applications_live_post_user_role_idx
  on hiring_applications (post_id, user_id, coalesce(role, ''))
  where released_at is null;
drop index if exists hiring_applications_post_user_role_idx;

update friends f
   set friend_name = coalesce(nullif(btrim(u.display_name), ''), 'Virgo member')
  from users u
 where u.id = f.friend_user_id
   and f.friend_name = split_part(u.email, '@', 1)
   and f.friend_name is distinct from nullif(btrim(u.display_name), '');

update user_blocks b
   set blocked_name = coalesce(nullif(btrim(u.display_name), ''), 'Virgo member')
  from users u
 where u.id = b.blocked_id
   and b.blocked_name = split_part(u.email, '@', 1)
   and b.blocked_name is distinct from nullif(btrim(u.display_name), '');
