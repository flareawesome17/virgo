import { Injectable } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { DatabaseService } from '../database/database.service';
import { AGING_SECONDS, type WaitingZip } from './zip-line';

/** One file for a zip; `size` in bytes, 0 or absent when not known. */
export type ZipFile = { key: string; name: string; size?: number };

export type ZipState = 'queued' | 'building' | 'ready' | 'failed';

/** A zip as its row said when it was read. */
export interface ZipRow {
  id: string;
  /** Whose album it is. */
  owner: string;
  state: ZipState;
  /** Entries fully written, and how many there are. */
  done: number;
  total: number;
  /** Written so far by a build; the zip's size once it is ready. */
  bytes: number;
  /** The files' bytes together, when every size is known. */
  totalBytes: number | null;
  /** How long the build has been going; null when it is not. */
  buildingSeconds: number | null;
}

/** A zip this process is to build. */
export interface ClaimedZip {
  id: string;
  owner: string;
  zipName: string;
  files: ZipFile[];
}

/** What a builder learns each time it reports in. */
export interface BuildNews {
  /** Since anybody last asked about this zip. */
  idleSeconds: number;
  /**
   * What this zip has to fit beside, and itself: those on disk, and those being
   * built that were started before it. So when two big ones do not fit
   * together, the first goes on and only the second gives way.
   */
  usedBytes: number;
}

export interface NewZip {
  id: string;
  owner: string;
  zipName: string;
  files: readonly ZipFile[];
  totalBytes: number | null;
}

/** A failure is answered as it is for this long, so refreshes do not hammer storage. */
const FAILURE_KEPT_SECONDS = 60;

/** A builder not heard from for this long is taken for gone, and its zip built again. */
export const LEASE_SECONDS = 60;

/** Times a zip may take its builder down with it before it is given up on. */
const MAX_ATTEMPTS = 3;

/** How long one ask, or one report from a sender, keeps a zip on disk. */
export const HELD_SECONDS = 150;

/**
 * Another owner's zip used this recently is not dropped to make room: it was
 * just built, or is being downloaded in parts, and its client is coming back.
 */
const OTHERS_KEPT_SECONDS = 30 * 60;

/** Failed rows are kept for the alert that counts them. */
const FAILED_ROWS_KEPT_HOURS = 24;

/** Any two numbers nothing else in this database locks on. */
const CLAIM_LOCK = 144_001;
const ROOM_LOCK = 144_002;

const ROW = `id, owner_id as owner, state, done, file_count as total, bytes::float8 as bytes,
  total_bytes::float8 as "totalBytes",
  case when state = 'building' then extract(epoch from now() - started_at)::float8 end as "buildingSeconds"`;

const ASK_SQL = `update download_zips
    set polled_at = now(), used_at = now(),
        held_until = greatest(held_until, now() + ${HELD_SECONDS} * interval '1 second')
  where id = $1
    and (state <> 'failed' or finished_at > now() - ${FAILURE_KEPT_SECONDS} * interval '1 second')
  returning ${ROW}`;

// Over what is there only when that is a failure, or a zip whose file is gone.
const QUEUE_SQL = `insert into download_zips as z
    (id, owner_id, zip_name, state, files, file_count, total_bytes)
  values ($1, $2, $3, 'queued', $4::jsonb, $5, $6)
  on conflict (id) do update
    set state = 'queued', files = excluded.files, total_bytes = excluded.total_bytes,
        done = 0, bytes = 0, attempts = 0, queued_at = now(), started_at = null,
        finished_at = null, claimed_by = null, lease_until = null, polled_at = now(),
        used_at = now(), failure = null
    where z.state = 'failed' or (z.state = 'ready' and $7)
  returning ${ROW}`;

const RUNNING = "b.state = 'building' and b.lease_until >= now()";
const AGED = `n.queued_at <= now() - ${AGING_SECONDS} * interval '1 second'`;

/**
 * Whether a zip fits in $3 bytes together with those being built. Always, when
 * none is, or its size is not known: how big it gets is watched as it grows.
 */
const fits = (zip: string) => `coalesce(${zip}.total_bytes + (
    select sum(greatest(b.total_bytes, b.bytes)) from download_zips b
     where ${RUNNING} and b.id <> ${zip}.id), 0) <= $3::float8`;

/**
 * See zip-line.ts, which says the same for telling a client their place.
 *
 * $2 is what this builder has in hand: after a while without the database its
 * own zips look given up on, and it must not start them a second time.
 *
 * One too big to fit beside those being built is passed over, until it has
 * waited AGING_SECONDS. Then nothing else is started before it.
 *
 * The state is looked at again outside, for a zip that was finished between
 * being picked and being locked.
 */
export const CLAIM_ZIP_SQL = `update download_zips z
    set state = 'building', claimed_by = $1, attempts = z.attempts + 1,
        lease_until = now() + ${LEASE_SECONDS} * interval '1 second',
        started_at = now(), done = 0, bytes = 0
  where z.id = (
    select n.id from download_zips n
     where (n.state = 'queued'
            or (n.state = 'building' and n.lease_until < now() and n.attempts < ${MAX_ATTEMPTS}))
       and not (n.id = any($2::text[]))
       and (${AGED} or ${fits('n')})
     order by exists (select 1 from download_zips b where ${RUNNING} and b.owner_id = n.owner_id),
              ${AGED} desc, n.file_count, n.queued_at
     limit 1)
    and (z.state = 'queued' or (z.state = 'building' and z.lease_until < now()))
    and ${fits('z')}
  returning z.id, z.owner_id as owner, z.zip_name as "zipName", z.files`;

/** That `o` is being built, and was started before `z`. */
const BEFORE = `(o.state = 'building' and (o.started_at, o.id) < (z.started_at, z.id))`;

/**
 * The list of zips, in Postgres: what waits, what is being built and by whom,
 * and what is on disk.
 *
 * Everything a builder writes is refused once the zip is no longer its own,
 * so one that was taken for gone and was only slow does no harm.
 */
@Injectable()
export class ZipStore {
  constructor(private readonly db: DatabaseService) {}

  /** This zip, noting that somebody asked. Null when there is none, or it failed a while ago. */
  ask(id: string): Promise<ZipRow | null> {
    return this.db.queryOne<ZipRow>(ASK_SQL, [id]);
  }

  /** How many zips wait to be built: all owners', and this one's. */
  async waiting(owner: string): Promise<{ all: number; owners: number }> {
    const row = await this.db.queryOne<{ all: number; owners: number }>(
      `select count(*)::int as all, count(*) filter (where owner_id = $1)::int as owners
         from download_zips where state = 'queued'`,
      [owner],
    );
    return row ?? { all: 0, owners: 0 };
  }

  /**
   * Puts a zip in line. `fileGone` is that its row says ready and there is no
   * file. Null when somebody else put it there first: ask again.
   */
  queue(zip: NewZip, fileGone: boolean): Promise<ZipRow | null> {
    return this.db.queryOne<ZipRow>(QUEUE_SQL, [
      zip.id,
      zip.owner,
      zip.zipName,
      JSON.stringify(zip.files),
      zip.files.length,
      zip.totalBytes,
      fileGone,
    ]);
  }

  /**
   * The next zip to build, now this builder's, or null. One process at a time
   * chooses: two choosing together would both see the same owner idle, and
   * give them both turns. `inHand` is what this builder is building already,
   * `maxBytes` what all zips together may take.
   */
  claim(builder: string, inHand: readonly string[], maxBytes: number): Promise<ClaimedZip | null> {
    return this.db.transaction(async (client) => {
      await client.query('select pg_advisory_xact_lock($1)', [CLAIM_LOCK]);
      const { rows } = await client.query<ClaimedZip>(CLAIM_ZIP_SQL, [builder, inHand, maxBytes]);
      return rows[0] ?? null;
    });
  }

  /** How far a build is. Null when the zip is no longer this builder's. */
  report(id: string, builder: string, done: number, bytes: number): Promise<BuildNews | null> {
    return this.db.queryOne<BuildNews>(
      `update download_zips z
          set done = $3, bytes = $4,
              lease_until = now() + ${LEASE_SECONDS} * interval '1 second'
        where id = $1 and claimed_by = $2 and state = 'building'
        returning extract(epoch from now() - polled_at)::float8 as "idleSeconds",
                  (select coalesce(sum(o.bytes), 0) from download_zips o
                    where o.id <> $1 and (o.state = 'ready' or ${BEFORE}))::float8
                    + $4::float8 as "usedBytes"`,
      [id, builder, done, bytes],
    );
  }

  /**
   * A build that is whole. `publish` puts the file in its place and says how
   * big it is; it is only called while the zip is this builder's, so a builder
   * that was given up on cannot replace the file somebody is being sent.
   * False when it was not.
   */
  finish(id: string, builder: string, publish: () => Promise<number>): Promise<boolean> {
    return this.db.transaction(async (client) => {
      const { rowCount } = await client.query(
        `select 1 from download_zips
          where id = $1 and claimed_by = $2 and state = 'building' for update`,
        [id, builder],
      );
      if (!rowCount) return false;
      const size = await publish();
      await client.query(
        `update download_zips
            set state = 'ready', bytes = $2, done = file_count, files = null, claimed_by = null,
                lease_until = null, finished_at = now(), used_at = now(),
                held_until = now() + ${HELD_SECONDS} * interval '1 second'
          where id = $1`,
        [id, size],
      );
      return true;
    });
  }

  async fail(id: string, builder: string, why: string): Promise<void> {
    await this.db.query(
      `update download_zips
          set state = 'failed', files = null, claimed_by = null, lease_until = null,
              finished_at = now(), failure = $3
        where id = $1 and claimed_by = $2 and state = 'building'`,
      [id, builder, why.slice(0, 500)],
    );
  }

  /** Forgets a build nobody is waiting for, so a later visit starts afresh. */
  async forget(id: string, builder: string): Promise<void> {
    await this.db.query(
      `delete from download_zips where id = $1 and claimed_by = $2 and state = 'building'`,
      [id, builder],
    );
  }

  /** Back in line where it was, for another builder: this one is stopping. */
  async handBack(id: string, builder: string): Promise<void> {
    await this.db.query(
      `update download_zips
          set state = 'queued', claimed_by = null, lease_until = null, started_at = null,
              done = 0, bytes = 0, attempts = greatest(0, attempts - 1)
        where id = $1 and claimed_by = $2 and state = 'building'`,
      [id, builder],
    );
  }

  /** Keeps a zip on disk a while longer: it is being sent. */
  async hold(id: string): Promise<void> {
    await this.db.query(
      `update download_zips
          set used_at = now(), held_until = now() + ${HELD_SECONDS} * interval '1 second'
        where id = $1`,
      [id],
    );
  }

  /** What waits, and whose builds are running, oldest first. */
  async line(): Promise<{ waiting: WaitingZip[]; running: string[] }> {
    const rows = await this.db.query<WaitingZip & { state: ZipState }>(
      `select id, owner_id as owner, file_count as files, queued_at as "queuedAt", state
         from download_zips where state in ('queued', 'building')
        order by started_at`,
    );
    return {
      waiting: rows.filter((row) => row.state === 'queued'),
      running: rows.filter((row) => row.state === 'building').map((row) => row.owner),
    };
  }

  /**
   * Drops zips nobody is using until everything fits in `maxBytes`: the same
   * owner's first, least recently used first, then others' that nobody has
   * used for a while. One photographer's big albums never push out a zip
   * another photographer's client was just sent the link to.
   *
   * `remove` deletes the file. It runs before the row's removal is final, so
   * the same zip cannot be built again in between and lose its new file.
   * False when it still does not fit.
   */
  makeRoom(
    zip: { id: string; owner: string },
    maxBytes: number,
    remove: (id: string) => Promise<void>,
  ): Promise<boolean> {
    return this.db.transaction(async (client) => {
      await client.query('select pg_advisory_xact_lock($1)', [ROOM_LOCK]);
      const { rows: used } = await client.query<{ bytes: number }>(
        `select coalesce(sum(o.bytes), 0)::float8 as bytes
           from download_zips o left join download_zips z on z.id = $1
          where o.id = $1 or o.state = 'ready' or ${BEFORE}`,
        [zip.id],
      );
      let over = used[0].bytes - maxBytes;
      if (over <= 0) return true;
      const { rows: idle } = await client.query<{ id: string; bytes: number }>(
        `select id, bytes::float8 as bytes from download_zips
          where state = 'ready' and id <> $1 and held_until < now()
            and (owner_id = $2 or used_at < now() - ${OTHERS_KEPT_SECONDS} * interval '1 second')
          order by owner_id <> $2, used_at`,
        [zip.id, zip.owner],
      );
      for (const old of idle) {
        if (over <= 0) break;
        if (await this.dropIdle(client, old.id, remove)) over -= old.bytes;
      }
      return over <= 0;
    });
  }

  /** Somebody may have asked for it since it was picked out: then it stays. */
  private async dropIdle(
    client: PoolClient,
    id: string,
    remove: (id: string) => Promise<void>,
  ): Promise<boolean> {
    const { rowCount } = await client.query(
      `delete from download_zips where id = $1 and state = 'ready' and held_until < now()`,
      [id],
    );
    if (!rowCount) return false;
    await remove(id);
    return true;
  }

  /** Removes zips nobody has downloaded for `ttlSeconds`. */
  async dropExpired(ttlSeconds: number, remove: (id: string) => Promise<void>): Promise<void> {
    await this.db.transaction(async (client) => {
      await client.query('select pg_advisory_xact_lock($1)', [ROOM_LOCK]);
      const { rows } = await client.query<{ id: string }>(
        `select id from download_zips
          where state = 'ready' and held_until < now()
            and used_at < now() - $1 * interval '1 second'`,
        [ttlSeconds],
      );
      for (const { id } of rows) await this.dropIdle(client, id, remove);
    });
  }

  /**
   * Rows that will come to nothing: waiting with nobody there any more, or
   * building with a builder that keeps dying. Returns how many were dropped.
   */
  async dropStale(abandonedSeconds: number): Promise<number> {
    const dropped = await this.db.query(
      `delete from download_zips
        where (state = 'queued' and polled_at < now() - $1 * interval '1 second')
           or (state = 'failed' and finished_at < now() - ${FAILED_ROWS_KEPT_HOURS} * interval '1 hour')
        returning state`,
      [abandonedSeconds],
    );
    await this.db.query(
      `update download_zips
          set state = 'failed', files = null, claimed_by = null, lease_until = null,
              finished_at = now(), failure = 'Its builder stopped every time'
        where state = 'building' and lease_until < now() and attempts >= ${MAX_ATTEMPTS}`,
    );
    return dropped.filter((row) => row.state === 'queued').length;
  }

  /**
   * Squares the list with what is on disk. `files` is every zip there; the
   * ones returned have no row and may go. A row whose file is gone goes too.
   * Both only past ten minutes: a zip is put in its place a moment before its
   * row says so.
   */
  async reconcile(files: readonly { id: string; old: boolean }[]): Promise<string[]> {
    const ids = files.map((file) => file.id);
    await this.db.query(
      `delete from download_zips
        where state = 'ready' and finished_at < now() - interval '10 minutes'
          and not (id = any($1::text[]))`,
      [ids],
    );
    const known = await this.db.query<{ id: string }>(
      'select id from download_zips where id = any($1::text[])',
      [ids],
    );
    const kept = new Set(known.map((row) => row.id));
    return files.filter((file) => file.old && !kept.has(file.id)).map((file) => file.id);
  }
}
