/**
 * The claim both upload queues use: photographs waiting for their previews
 * (ThumbnailQueueService), and films and sound files (MediaProcessingService).
 *
 * The queue is the rows themselves, `pending` with the time each is due.
 * `for update skip locked` is what lets several processes take from it at
 * once: a row one of them is claiming is passed over by the others, so work
 * goes to whoever is free and never to two at a time. A claim is a lease. A
 * process that dies holding one loses it when `next_processing_at` comes.
 *
 * Accounts take turns. Taken strictly in order of arrival, a wedding of two
 * thousand photos would hold up the ten somebody else sends a minute later.
 * So the account with the fewest files in hand goes next, and among those the
 * one that has waited longest; within an account the oldest file goes first.
 *
 * `files` is the SQL condition for this queue's kind of file and is written
 * in this repository, never taken from a request. $1 is the lease in minutes.
 */
export function claimNextUploadSql(files: string, returning: string): string {
  const waiting = `processing_status = 'pending' and ${files}`;
  const due = 'coalesce(next_processing_at, created_at)';
  return `with waiting as (
         select user_id, min(${due}) as since
           from user_files
          where ${waiting} and ${due} <= now()
          group by user_id
       ),
       in_hand as (
         select user_id, count(*) as files
           from user_files
          where ${waiting} and next_processing_at > now()
          group by user_id
       ),
       turn as (
         select waiting.user_id
           from waiting left join in_hand using (user_id)
          order by coalesce(in_hand.files, 0), waiting.since
          limit 1
       )
  update user_files f
     set processing_attempts = f.processing_attempts + 1,
         next_processing_at = now() + ($1 * interval '1 minute')
   where f.key = (
           select key
             from user_files
            where ${waiting} and ${due} <= now()
              and user_id = (select user_id from turn)
            order by ${due}, created_at
            for update skip locked
            limit 1
         )
  returning ${returning}`;
}

/**
 * Gives claimed files back when the process holding them is told to stop, so
 * a release does not leave them waiting out their lease. The try is not
 * counted. $1 = keys, $2 = seconds until another process may take them: long
 * enough for this one to be gone, because both would write the same copies.
 */
export const HAND_BACK_SQL = `update user_files
    set processing_attempts = greatest(processing_attempts - 1, 0),
        next_processing_at = now() + ($2 * interval '1 second')
  where key = any($1::text[])
    and processing_status = 'pending'`;
