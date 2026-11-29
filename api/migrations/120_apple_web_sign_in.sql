-- Sign in with Apple on the web and in the desktop app.
--
-- The phone asks Apple itself and hands the API a token. A browser cannot:
-- it is sent to Apple's own page, and Apple posts the result to the API
-- (/auth/apple/web/callback), not to the page that started it. So each
-- sign-in is written down when it starts, and that row carries it across the
-- trip to Apple and back:
--
--   1. start     The page asks for a sign-in. A row is made with a one-time
--                value for Apple (nonce), and a secret only that page is
--                given, kept here as its hash.
--   2. callback  Apple posts its token. The token is checked against the
--                row's nonce, the account is found or made, and a one-time
--                code (hashed here) is sent back to the page in its address.
--   3. claim     The page sends the secret and the code together. Only then
--                is a session issued, once, and the row is spent.
--
-- The code alone is not enough, and neither is the secret: the desktop app's
-- code arrives in the system browser on the same computer and is handed to
-- the app there, so a sign-in someone else started and sent as a link gives
-- them nothing.
--
--   id            The `state` Apple is given and posts back.
--   surface       'web' or 'desktop': where the code is sent afterwards.
--   nonce         Given to Apple as its SHA-256; the token must carry it.
--   secret_hash   SHA-256 of the secret the starting page holds.
--   code_hash     SHA-256 of the one-time code, once Apple has answered.
--   user_id       The account Apple's answer opened.
--   is_new        Whether that account was made by this sign-in.
--   expires_at    Ten minutes from the start. Rows are cleared a day later.
--   claimed_at    When the session was issued. A row is claimed once.
--
-- Additive only. An older image never reads this table.
set local lock_timeout = '5s';

create table if not exists apple_web_attempts (
  id           text primary key,
  surface      text not null check (surface in ('web', 'desktop')),
  nonce        text not null,
  secret_hash  text not null,
  code_hash    text,
  user_id      uuid references users (id) on delete cascade,
  is_new       boolean not null default false,
  created_at   timestamptz not null default now(),
  expires_at   timestamptz not null,
  claimed_at   timestamptz
);

create index if not exists apple_web_attempts_expires_idx
  on apple_web_attempts (expires_at);
