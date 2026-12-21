-- A password for Apple and Google accounts (Round 7, board 315): two-step
-- sign-in and Change email ask for the Virgo password, and an account Apple
-- or Google made has one nobody was ever told. The apps offer to email a link
-- to make one, but only where the account has never set one.
--
--   users.password_set_at   When the owner last chose the password: at email
--                           sign-up, a reset or a change. Null while the only
--                           password is the unknown one an Apple or Google
--                           sign-up made, and cleared again when linking
--                           Apple or Google replaces the password of an
--                           unconfirmed account. Read as PublicUser.hasPassword.
--
-- Back-fill: an account with neither Apple nor Google was made with a password
-- its owner typed. Accounts with Apple or Google stay null, including email
-- accounts that linked one later: there is no telling them apart, and for
-- them the apps' offer is one link they can ignore.
--
-- Rollback: an older image never reads or writes the column.
set local lock_timeout = '5s';

alter table users add column if not exists password_set_at timestamptz;

update users
   set password_set_at = created_at
 where password_set_at is null
   and apple_sub is null
   and google_sub is null;
