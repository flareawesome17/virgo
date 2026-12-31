import { useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { firstName, useReportThanks } from '@/components/PersonSafetySheet';
import { ReportSheet } from '@/components/ReportSheet';
import {
  COMMENT_REPORT_REASONS,
  SHOWCASE_REPORT_REASONS,
  makerOf,
  showcaseReportsApi,
  type Comment,
  type CommentReportReason,
  type FeedItem,
  type ShowcaseReportReason,
} from '@/src/api';
import { profileActionMessage } from '@/src/lib/profile-media';

/**
 * Reporting something somebody made: a post, or a comment on one.
 *
 * The same sheet an account report uses, with the reasons that fit. Reporting
 * the thing rather than the person is the point: "report this account" is
 * heavier than most situations warrant, and says nothing about which of their
 * posts, or what they said, is the problem.
 *
 * Both end as a report of a person does, with thanks and the choice to block
 * whoever it was (useReportThanks).
 */
function WorkReport<T extends string>({
  open,
  title,
  hint,
  reasons,
  by,
  send,
  onBlocked,
  onClose,
}: {
  open: boolean;
  title: string;
  hint: string;
  reasons: readonly { value: T; label: string }[];
  /** Whose it is, while the sheet is open. */
  by: { id: string; name: string } | null;
  send: (reason: T, note?: string) => Promise<unknown>;
  onBlocked?: () => void;
  onClose: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const thanks = useReportThanks();
  /** Sent: thanked for once the sheet has gone, since iOS shows nothing over one that is leaving. */
  const after = useRef<(() => void) | null>(null);

  const report = useMutation({
    mutationFn: ({ reason, note }: { reason: T; note: string }) => send(reason, note.trim() || undefined),
  });

  return (
    <>
      <ReportSheet<T>
        visible={open}
        title={title}
        hint={hint}
        reasons={[...reasons]}
        pending={report.isPending}
        error={error}
        onSubmit={(reason, note) => {
          setError(null);
          report.mutate(
            { reason, note },
            {
              onSuccess: () => {
                if (by) {
                  after.current = () =>
                    thanks.thank({ name: by.name, target: { userId: by.id }, onBlocked });
                }
                onClose();
              },
              onError: (err) => setError(profileActionMessage(err, 'report')),
            },
          );
        }}
        onClose={onClose}
        onClosed={() => {
          setError(null);
          const run = after.current;
          after.current = null;
          run?.();
        }}
      />
      {thanks.element}
    </>
  );
}

/** A post: the reasons include whose work it is, which an account's cannot. */
export function ShowcaseReportSheet({
  post,
  onClose,
  onBlocked,
}: {
  post: FeedItem | null;
  onClose: () => void;
  /** After its maker was blocked from the thank-you. */
  onBlocked?: (post: FeedItem) => void;
}) {
  return (
    <WorkReport<ShowcaseReportReason>
      open={post !== null}
      title="Report this post"
      hint="Somebody at Virgo reads every report. The person who posted it is not told who reported it."
      reasons={SHOWCASE_REPORT_REASONS}
      by={post ? { id: post.userId, name: makerOf(post).displayName } : null}
      send={(reason, note) => showcaseReportsApi.report(post!.id, reason, note)}
      onBlocked={post ? () => onBlocked?.(post) : undefined}
      onClose={onClose}
    />
  );
}

/** A comment. The report keeps what it said, so deleting it does not undo it. */
export function CommentReportSheet({
  showcaseId,
  comment,
  onClose,
}: {
  showcaseId: string;
  comment: Comment | null;
  onClose: () => void;
}) {
  // Held, so the sheet still has a name in it on its way down.
  const [held, setHeld] = useState(comment);
  if (comment && comment !== held) setHeld(comment);
  const name = held?.author.displayName ?? '';
  return (
    <WorkReport<CommentReportReason>
      open={comment !== null}
      title="Report this comment"
      hint={`Reports are private. ${firstName(name) || 'They'} won’t know it was you.`}
      reasons={COMMENT_REPORT_REASONS}
      by={held ? { id: held.author.id, name } : null}
      send={(reason, note) => showcaseReportsApi.reportComment(showcaseId, held!.id, reason, note)}
      onClose={onClose}
    />
  );
}
