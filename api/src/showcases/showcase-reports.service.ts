import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { COMMENT_SHOWN, commentGone } from './comments.service';
import { ShowcasesService } from './showcases.service';

/**
 * Reporting a showcase.
 *
 * Until this existed a report could only name an account, which is both
 * heavier than most situations warrant and useless for saying which post is
 * the problem. A feed of public photographs needs the post to be reportable.
 */

export const SHOWCASE_REPORT_REASONS = [
  'spam',
  'scam',
  'harassment',
  'inappropriate',
  'stolen_work',
  'wrong_credit',
  'other',
] as const;

export type ShowcaseReportReason = (typeof SHOWCASE_REPORT_REASONS)[number];

/** A post's reasons without the two about whose work it is. */
export const COMMENT_REPORT_REASONS = [
  'spam',
  'scam',
  'harassment',
  'inappropriate',
  'other',
] as const;

export type CommentReportReason = (typeof COMMENT_REPORT_REASONS)[number];

@Injectable()
export class ShowcaseReportsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly showcases: ShowcasesService,
  ) {}

  /**
   * File one.
   *
   * Reads the showcase as the viewer first, so a post they cannot see is one
   * they cannot report — otherwise reporting becomes a way to confirm that
   * something exists.
   *
   * A second report from the same person is the same complaint: the unique
   * constraint absorbs it and the caller is told it went through, because
   * "you already reported this" is a distinction that serves nobody.
   */
  async report(
    userId: string,
    showcaseId: string,
    reason: ShowcaseReportReason,
    note?: string,
  ): Promise<{ reported: true }> {
    await this.showcases.one(userId, showcaseId);
    await this.db.query(
      `insert into showcase_reports (reporter_id, showcase_id, reason, note)
       values ($1, $2, $3, $4)
       on conflict (reporter_id, showcase_id) where status = 'open'
       do update set reason = excluded.reason, note = excluded.note`,
      [userId, showcaseId, reason, note?.trim() || null],
    );
    return { reported: true };
  }

  /**
   * Report one comment, keeping what it says.
   *
   * Asked of the thread as the viewer reads it, for the reason a post is: a
   * comment they are not shown is one they cannot report, and the answer is
   * the same as for one that does not exist. Your own is not reportable
   * either; it is yours to delete.
   *
   * The words are copied because the comment is one tap to delete (146).
   */
  async reportComment(
    userId: string,
    showcaseId: string,
    commentId: string,
    reason: CommentReportReason,
    note?: string,
  ): Promise<{ reported: true }> {
    const showcase = await this.showcases.one(userId, showcaseId);
    if (!showcase.allowComments && showcase.userId !== userId) throw commentGone();
    const filed = await this.db.query<{ id: string }>(
      `insert into comment_reports
         (reporter_id, comment_id, author_id, showcase_id, body, written_at, reason, note)
       select $2::uuid, c.id, c.user_id, c.showcase_id, c.body, c.created_at, $4::text, $5::text
         from showcase_comments c
         join users u on u.id = c.user_id
        where c.id = $1
          and c.showcase_id = $3
          and c.user_id <> $2
          and ${COMMENT_SHOWN}
       on conflict (reporter_id, comment_id) where status = 'open'
       do update set reason = excluded.reason, note = excluded.note
       returning id`,
      [commentId, userId, showcaseId, reason, note?.trim() || null],
    );
    if (filed.length === 0) throw commentGone();
    return { reported: true };
  }
}
