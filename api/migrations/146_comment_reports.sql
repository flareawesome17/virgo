-- Reporting a comment.
--
-- A post, a person and a job could each be reported. A comment could not, so
-- somebody being rude under a photograph could only be answered by reporting
-- the whole account, which says nothing about what was said.
--
-- Its own table, like the other three, and different from them in one way: it
-- keeps the words. A comment is one tap to delete, for the person who wrote it
-- and for whoever owns the post, and a report that went with it would let
-- somebody say a thing, be reported for it, and have nothing to answer for.
-- So comment_id is not a foreign key, and body is what it said when it was
-- reported, the way report_evidence keeps a chat message. Comments cannot be
-- edited, so every report of one carries the same words.
--
-- Additive only. An API from before this never reads it.
set local lock_timeout = '5s';

create table if not exists comment_reports (
  id              uuid        primary key default gen_random_uuid(),
  -- Kept when the reporter deletes their account, like the other reports.
  reporter_id     uuid        references users(id) on delete set null,
  comment_id      uuid        not null,
  -- Whose words these are. Goes with the account, as a report of a person does.
  author_id       uuid        not null references users(id) on delete cascade,
  -- Where it was said, while that is still there.
  showcase_id     uuid        references showcases(id) on delete set null,
  body            text        not null,
  written_at      timestamptz not null,
  -- A post's reasons without the two about whose work it is.
  reason          text        not null
                    check (reason in ('spam', 'scam', 'harassment', 'inappropriate', 'other')),
  note            text        check (note is null or char_length(note) <= 500),
  created_at      timestamptz not null default now(),
  -- The review state every kind of report has (087). 'removed' is this kind's
  -- own: a comment is taken out, where a post is hidden.
  status          text        not null default 'open'
                    check (status in ('open', 'actioned', 'dismissed')),
  resolution      text        check (resolution is null
                                     or resolution in ('dismissed', 'removed', 'warned', 'suspended')),
  resolved_by     uuid        references admin_users(id) on delete set null,
  resolved_at     timestamptz,
  resolution_note text
);

-- One open report per person per comment: sent again, it is the same complaint.
create unique index if not exists comment_reports_open_once
  on comment_reports (reporter_id, comment_id) where status = 'open';

-- One comment's reports, for its case.
create index if not exists comment_reports_target
  on comment_reports (comment_id);

-- What is still waiting.
create index if not exists comment_reports_open_idx
  on comment_reports (comment_id) where status = 'open';

-- Somebody's record, and what the cascade above looks up.
create index if not exists comment_reports_author
  on comment_reports (author_id);
