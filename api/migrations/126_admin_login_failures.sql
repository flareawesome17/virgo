-- Console sign-in lockout counted per account and address, not per account.
--
--   admin_login_failures   Wrong passwords and codes in a row for one console
--                          account from one IP, and until when that pair is
--                          locked. It used to be admin_users.failed_logins and
--                          locked_until, one count per account: five wrong
--                          guesses from anywhere locked the account for
--                          everybody, so a stranger who knew a staff email
--                          could keep its owner out for as long as they kept
--                          guessing. Now their guesses lock only their own
--                          address, and the owner signs in from theirs.
--                          `ip` is '' when the request carried none. A correct
--                          sign-in clears the account's rows, as does an
--                          owner's Unlock and a password reset.
--
-- Additive only. The two admin_users columns stay, unused, so an older image
-- rolled back to still reads them; drop them a release after this is past
-- rollback.
set local lock_timeout = '5s';

create table if not exists admin_login_failures (
  admin_id      uuid        not null references admin_users(id) on delete cascade,
  ip            text        not null,
  failures      integer     not null default 0,
  locked_until  timestamptz,
  updated_at    timestamptz not null default now(),
  primary key (admin_id, ip)
);
