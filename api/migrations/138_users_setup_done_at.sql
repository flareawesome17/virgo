-- Finish setting up (Round 6, boards 306–314): sign-up asks only for a name,
-- an email and a password, and what somebody does and where they work are
-- asked once they are in.
--
--   users.setup_done_at   When the account first held a role (listed or its
--                         own) and a city. Set by the API as the profile is
--                         saved (UsersRepository.markSetUp); never cleared.
--                         The console's "finished setting up" share and the
--                         time it took read it. The apps decide whether to
--                         show the banner from the profile itself, not from
--                         this column.
--
-- Accounts that already hold both count as set up when they were made, so
-- older accounts do not pull the time-to-finish figure up.
--
-- Rollback: an older image never reads or writes the column.
set local lock_timeout = '5s';

alter table users add column if not exists setup_done_at timestamptz;

update users
   set setup_done_at = created_at
 where setup_done_at is null
   and cardinality(roles) + cardinality(coalesce(custom_roles, '{}')) > 0
   and nullif(trim(address_city), '') is not null;
