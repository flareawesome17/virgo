-- Sign in with Google: on the web, in the desktop app, and on the phones.
--
-- google_sub
--   Google's identifier for the person (the ID token's `sub`), the same for
--   every Google client of one project. Null on every account that has never
--   signed in with Google. Unique among those that have: one Google account
--   opens one Virgo account.
--
-- google_sign_in_attempts
--   Google sends the browser back to the API (/auth/google/callback), not to
--   the page or the app that started the sign-in, so each sign-in is written
--   down when it starts and its row carries it across the trip:
--
--   1. start     A row with a one-time value for Google (nonce), the PKCE
--                verifier the API exchanges the code with, and a secret only
--                the starting page or app is given, kept here as its hash.
--   2. callback  Google sends the browser back with a code. The API trades it
--                for an ID token itself (client secret + verifier), checks the
--                token against Google's keys, this client and the row's nonce,
--                finds or makes the account, and sends the browser on with a
--                one-time code of its own (hashed here).
--   3. claim     The page or app sends the secret and that code together.
--                Only then is a session issued, once, and the row is spent.
--
--   Neither the code nor the secret is any use without the other: the desktop
--   app's and the phone's code arrive through the system browser, so a
--   sign-in somebody else started and sent as a link gives them nothing.
--
--   id             The `state` Google is given and sends back.
--   surface        'web', 'desktop' or 'phone': where the code is sent.
--   nonce          Given to Google as its SHA-256; the ID token must carry it.
--   code_verifier  PKCE: Google was given its SHA-256 (S256). Never leaves the API.
--   secret_hash    SHA-256 of the secret the starting page or app holds.
--   code_hash      SHA-256 of the one-time code, once Google has answered.
--   user_id        The account Google's answer opened.
--   is_new         Whether that account was made by this sign-in.
--   expires_at     Ten minutes from the start. Rows are cleared a day later.
--   claimed_at     When the session was issued. A row is claimed once.
--
-- Additive only. An older image never reads either.
set local lock_timeout = '5s';

alter table users
  add column if not exists google_sub text;

create unique index if not exists users_google_sub_key
  on users (google_sub)
  where google_sub is not null;

create table if not exists google_sign_in_attempts (
  id             text primary key,
  surface        text not null check (surface in ('web', 'desktop', 'phone')),
  nonce          text not null,
  code_verifier  text not null,
  secret_hash    text not null,
  code_hash      text,
  user_id        uuid references users (id) on delete cascade,
  is_new         boolean not null default false,
  created_at     timestamptz not null default now(),
  expires_at     timestamptz not null,
  claimed_at     timestamptz
);

create index if not exists google_sign_in_attempts_expires_idx
  on google_sign_in_attempts (expires_at);
