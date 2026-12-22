-- The Home feed: answers to comments, likes on them, and who has posted since
-- you last looked.
--
--   showcase_comments.parent_id     The comment this one answers. One level
--                                   only, kept by the service: an answer to an
--                                   answer is stored under the comment both
--                                   are under. Deleting a comment takes its
--                                   answers, as deleting a post takes its
--                                   comments.
--   showcase_comments.like_count    Kept by a trigger, like the counts on the
--                                   post itself.
--   showcase_comment_likes          Who liked which comment.
--   feed_looks                      How far down each connection's posts
--                                   somebody has seen: the ring round a face
--                                   at the top of the feed is a post newer
--                                   than this.
--
-- Additive only: two tables, and two columns whose default Postgres keeps in
-- the catalogue. An app or an API from before this sees answers as ordinary
-- comments and nothing else, so rolling the image back reverses nothing.
set local lock_timeout = '5s';

alter table showcase_comments
  add column if not exists parent_id uuid references showcase_comments(id) on delete cascade,
  add column if not exists like_count integer not null default 0;

-- One comment's answers, and what the cascade above looks up.
create index if not exists showcase_comments_answers
  on showcase_comments (parent_id, created_at, id)
  where parent_id is not null;

create table if not exists showcase_comment_likes (
  comment_id uuid        not null references showcase_comments(id) on delete cascade,
  user_id    uuid        not null references users(id) on delete cascade,
  created_at timestamptz not null default now(),
  -- One like each, by the shape of the table, as on a post (072).
  primary key (comment_id, user_id)
);

-- For deleting an account.
create index if not exists showcase_comment_likes_user
  on showcase_comment_likes (user_id);


-- Recomputed rather than incremented, like the counts on a post: a +1 that
-- runs twice or not at all drifts, and nothing would ever say so.
create or replace function showcase_comment_recount_likes() returns trigger
language plpgsql as $$
declare
  target uuid := coalesce(new.comment_id, old.comment_id);
begin
  -- On a cascade from deleting the comment the row is already gone, and this
  -- matches nothing, which is correct.
  update showcase_comments c
     set like_count = (
           select count(*) from showcase_comment_likes l where l.comment_id = target
         )
   where c.id = target;
  return null;
end;
$$;

drop trigger if exists showcase_comment_likes_recount on showcase_comment_likes;

create trigger showcase_comment_likes_recount
  after insert or delete on showcase_comment_likes
  for each row execute function showcase_comment_recount_likes();


create table if not exists feed_looks (
  user_id  uuid        not null references users(id) on delete cascade,
  maker_id uuid        not null references users(id) on delete cascade,
  -- When the newest post of theirs that was seen went out, not when it was
  -- looked at: a post that goes out while somebody is reading an older one
  -- is still new to them.
  seen_at  timestamptz not null,
  primary key (user_id, maker_id)
);

-- For deleting an account.
create index if not exists feed_looks_maker on feed_looks (maker_id);
