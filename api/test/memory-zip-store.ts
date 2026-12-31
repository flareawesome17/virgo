import type {
  BuildNews,
  ClaimedZip,
  NewZip,
  ZipRow,
  ZipState,
  ZipStore,
} from '../src/storage/zip-store';
import { AGING_SECONDS, type WaitingZip } from '../src/storage/zip-line';

type Moment = 'queuedAt' | 'startedAt' | 'finishedAt' | 'leaseUntil' | 'polledAt' | 'usedAt' | 'heldUntil';

interface Row extends Record<Moment, number> {
  zip: NewZip;
  state: ZipState;
  done: number;
  bytes: number;
  attempts: number;
  builder: string | null;
}

/**
 * ZipStore without a database, for testing what is built on it.
 *
 * zip-store.spec.ts runs the same tests over this and over Postgres, which is
 * what keeps the two the same.
 */
export class MemoryZipStore implements Pick<ZipStore, keyof ZipStore> {
  readonly rows = new Map<string, Row>();

  /** Moves one of a zip's times into the past. */
  backdate(id: string, moment: Moment, seconds: number): void {
    this.rows.get(id)![moment] -= seconds * 1000;
  }

  private read(row: Row): ZipRow {
    return {
      id: row.zip.id,
      owner: row.zip.owner,
      state: row.state,
      done: row.done,
      total: row.zip.files.length,
      bytes: row.bytes,
      totalBytes: row.zip.totalBytes,
      buildingSeconds: row.state === 'building' ? (Date.now() - row.startedAt) / 1000 : null,
    };
  }

  private in(...states: ZipState[]): Row[] {
    return [...this.rows.values()].filter((row) => states.includes(row.state));
  }

  private building(id: string, builder: string): Row | undefined {
    const row = this.rows.get(id);
    return row?.state === 'building' && row.builder === builder ? row : undefined;
  }

  async ask(id: string): Promise<ZipRow | null> {
    const row = this.rows.get(id);
    if (!row || (row.state === 'failed' && row.finishedAt < Date.now() - 60_000)) return null;
    row.polledAt = row.usedAt = Date.now();
    row.heldUntil = Math.max(row.heldUntil, Date.now() + 150_000);
    return this.read(row);
  }

  async waiting(owner: string): Promise<{ all: number; owners: number }> {
    const queued = this.in('queued');
    return { all: queued.length, owners: queued.filter((row) => row.zip.owner === owner).length };
  }

  async queue(zip: NewZip, fileGone: boolean): Promise<ZipRow | null> {
    const old = this.rows.get(zip.id);
    if (old && old.state !== 'failed' && !(old.state === 'ready' && fileGone)) return null;
    const now = Date.now();
    const row: Row = {
      zip,
      state: 'queued',
      done: 0,
      bytes: 0,
      attempts: 0,
      builder: null,
      queuedAt: now,
      startedAt: 0,
      finishedAt: 0,
      leaseUntil: 0,
      polledAt: now,
      usedAt: now,
      heldUntil: old?.heldUntil ?? now,
    };
    this.rows.set(zip.id, row);
    return this.read(row);
  }

  async claim(
    builder: string,
    inHand: readonly string[],
    maxBytes: number,
  ): Promise<ClaimedZip | null> {
    const now = Date.now();
    const running = this.in('building').filter((row) => row.leaseUntil >= now);
    const busy = new Set(running.map((row) => row.zip.owner));
    const beside = running.reduce((sum, r) => sum + Math.max(r.zip.totalBytes ?? 0, r.bytes), 0);
    const fits = (row: Row) =>
      !running.length || row.zip.totalBytes === null || row.zip.totalBytes + beside <= maxBytes;
    const aged = (row: Row) => row.queuedAt <= now - AGING_SECONDS * 1000;
    const rank = (row: Row) => [
      busy.has(row.zip.owner) ? 1 : 0,
      aged(row) ? 0 : 1,
      row.zip.files.length,
      row.queuedAt,
    ];
    const [next] = this.in('queued', 'building')
      .filter((row) => row.state === 'queued' || (row.leaseUntil < now && row.attempts < 3))
      .filter((row) => !inHand.includes(row.zip.id) && (aged(row) || fits(row)))
      .sort((a, b) => {
        const [x, y] = [rank(a), rank(b)];
        const i = x.findIndex((value, at) => value !== y[at]);
        return i < 0 ? 0 : x[i] - y[i];
      });
    if (!next || !fits(next)) return null;
    Object.assign(next, {
      state: 'building',
      builder,
      attempts: next.attempts + 1,
      leaseUntil: now + 60_000,
      startedAt: now,
      done: 0,
      bytes: 0,
    });
    const { id, owner, zipName, files } = next.zip;
    return { id, owner, zipName, files: [...files] };
  }

  async report(id: string, builder: string, done: number, bytes: number): Promise<BuildNews | null> {
    const row = this.building(id, builder);
    if (!row) return null;
    Object.assign(row, { done, bytes, leaseUntil: Date.now() + 60_000 });
    return { idleSeconds: (Date.now() - row.polledAt) / 1000, usedBytes: this.used(row) };
  }

  /** What `zip` has to fit beside, and itself. */
  private used(zip?: Row): number {
    const before = (row: Row) =>
      zip !== undefined &&
      (row.startedAt < zip.startedAt ||
        (row.startedAt === zip.startedAt && row.zip.id < zip.zip.id));
    return this.in('ready', 'building')
      .filter((row) => row === zip || row.state === 'ready' || before(row))
      .reduce((sum, row) => sum + row.bytes, 0);
  }

  async finish(id: string, builder: string, publish: () => Promise<number>): Promise<boolean> {
    const row = this.building(id, builder);
    if (!row) return false;
    const bytes = await publish();
    const now = Date.now();
    Object.assign(row, {
      state: 'ready',
      bytes,
      done: row.zip.files.length,
      builder: null,
      finishedAt: now,
      usedAt: now,
      heldUntil: now + 150_000,
    });
    return true;
  }

  async fail(id: string, builder: string, _why: string): Promise<void> {
    const row = this.building(id, builder);
    if (row) Object.assign(row, { state: 'failed', builder: null, finishedAt: Date.now() });
  }

  async forget(id: string, builder: string): Promise<void> {
    if (this.building(id, builder)) this.rows.delete(id);
  }

  async handBack(id: string, builder: string): Promise<void> {
    const row = this.building(id, builder);
    if (!row) return;
    const attempts = Math.max(0, row.attempts - 1);
    Object.assign(row, { state: 'queued', builder: null, done: 0, bytes: 0, attempts });
  }

  async hold(id: string): Promise<void> {
    const row = this.rows.get(id);
    if (row) Object.assign(row, { usedAt: Date.now(), heldUntil: Date.now() + 150_000 });
  }

  async line(): Promise<{ waiting: WaitingZip[]; running: string[] }> {
    return {
      waiting: this.in('queued').map((row) => ({
        id: row.zip.id,
        owner: row.zip.owner,
        files: row.zip.files.length,
        queuedAt: new Date(row.queuedAt),
      })),
      running: this.in('building')
        .sort((a, b) => a.startedAt - b.startedAt)
        .map((row) => row.zip.owner),
    };
  }

  async makeRoom(
    zip: { id: string; owner: string },
    maxBytes: number,
    remove: (id: string) => Promise<void>,
  ): Promise<boolean> {
    const now = Date.now();
    const idle = this.in('ready')
      .filter((row) => row.zip.id !== zip.id && row.heldUntil < now)
      .filter((row) => row.zip.owner === zip.owner || row.usedAt < now - 1_800_000)
      .sort(
        (a, b) =>
          Number(a.zip.owner !== zip.owner) - Number(b.zip.owner !== zip.owner) ||
          a.usedAt - b.usedAt,
      );
    const self = this.rows.get(zip.id);
    for (const row of idle) {
      if (this.used(self) <= maxBytes) break;
      this.rows.delete(row.zip.id);
      await remove(row.zip.id);
    }
    return this.used(self) <= maxBytes;
  }

  async dropExpired(ttlSeconds: number, remove: (id: string) => Promise<void>): Promise<void> {
    const now = Date.now();
    for (const row of this.in('ready')) {
      if (row.heldUntil >= now || row.usedAt >= now - ttlSeconds * 1000) continue;
      this.rows.delete(row.zip.id);
      await remove(row.zip.id);
    }
  }

  async dropStale(abandonedSeconds: number): Promise<number> {
    const now = Date.now();
    const stale = this.in('queued').filter((row) => row.polledAt < now - abandonedSeconds * 1000);
    const old = this.in('failed').filter((row) => row.finishedAt < now - 86_400_000);
    for (const row of [...stale, ...old]) this.rows.delete(row.zip.id);
    for (const row of this.in('building')) {
      if (row.leaseUntil < now && row.attempts >= 3) {
        Object.assign(row, { state: 'failed', builder: null, finishedAt: now });
      }
    }
    return stale.length;
  }

  async reconcile(files: readonly { id: string; old: boolean }[]): Promise<string[]> {
    const there = new Set(files.map((file) => file.id));
    for (const row of this.in('ready')) {
      if (row.finishedAt < Date.now() - 600_000 && !there.has(row.zip.id)) {
        this.rows.delete(row.zip.id);
      }
    }
    return files.filter((file) => file.old && !this.rows.has(file.id)).map((file) => file.id);
  }
}
