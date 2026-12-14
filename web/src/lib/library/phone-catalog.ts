/**
 * From the computer (phone editor part 4; boards 227–229): shoots in the
 * Library that are also edited on the phone, kept in the catalog so they
 * carry on through quitting and going offline.
 *
 * A shoot is one folder (a root). Which of its photos go to the phone is a
 * rule (picks, picks and ★3 up, every photo); with "new picks go on their
 * own" the rule is kept as the cull changes, and a photo rejected here leaves
 * the phone. One flagged or starred on the phone is kept, whatever the rule
 * says, until it is culled here again (catalog.ts changePhotos clears
 * from_phone).
 *
 * Each photo goes up as a 2048 px editing copy drawn as shot, and its edit
 * travels as Virgo's edit of that copy. What a photo's edit and marks are on
 * each side is kept per photo: synced_edit is the local edit Virgo's copy
 * carries, server_edit Virgo's edit time then. The runner
 * (components/library/phone-sync.ts) compares both with now: a change on
 * one side goes to the other, a change on both is settled by the newer, the
 * other kept in History.
 *
 * Server-only, like catalog.ts. Nothing here talks to Virgo.
 */
import { addVersion, edit, rootById, saveEdits, statement as sql, transaction, type Row, type SqlValue } from './catalog';
import type { Flag, PhoneEditNote, PhoneItem, PhoneItemState, PhoneShoot, PhoneShootChange, PhoneWhich } from './types';

const WHICH: readonly PhoneWhich[] = ['picks', 'picks3', 'all'];

/** The photos of a folder the rule wants on the phone, as SQL on `p`. */
function wanted(which: PhoneWhich): string {
  if (which === 'all') return 'p.flag <> -1';
  if (which === 'picks3') return '(p.flag = 1 OR (p.flag = 0 AND p.rating >= 3))';
  return 'p.flag = 1';
}

const SHOOT_COLUMNS = `s.*,
  (SELECT COUNT(*) FROM phone_items i WHERE i.account = s.account AND i.root_id = s.root_id AND i.state = 'sent') AS sent,
  (SELECT COUNT(*) FROM phone_items i WHERE i.account = s.account AND i.root_id = s.root_id AND i.state = 'waiting') AS waiting,
  (SELECT COUNT(*) FROM phone_items i WHERE i.account = s.account AND i.root_id = s.root_id AND i.state = 'failed') AS failed,
  (SELECT COUNT(*) FROM phone_items i WHERE i.account = s.account AND i.root_id = s.root_id AND i.state = 'leaving') AS leaving,
  (SELECT COUNT(*) FROM phone_items i WHERE i.account = s.account AND i.root_id = s.root_id AND i.state = 'sent' AND i.mattes = 1) AS mattes_done,
  (SELECT COUNT(*) FROM phone_items i WHERE i.account = s.account AND i.root_id = s.root_id AND i.state = 'sent' AND i.mattes = 2) AS mattes_failed,
  (SELECT COALESCE(SUM(i.bytes), 0) FROM phone_items i WHERE i.account = s.account AND i.root_id = s.root_id AND i.key IS NOT NULL) AS bytes,
  (SELECT COUNT(*) FROM phone_items i WHERE i.account = s.account AND i.root_id = s.root_id AND i.state <> 'leaving'
      AND i.phone_edit_at IS NOT NULL
      AND i.phone_edit_at = COALESCE((SELECT e.updated_at FROM edits e WHERE e.photo_id = i.photo_id), -1)) AS phone_edited,
  (SELECT COUNT(*) FROM phone_items i WHERE i.account = s.account AND i.root_id = s.root_id AND i.seen = 0
      AND i.phone_edit_at IS NOT NULL
      AND i.phone_edit_at = COALESCE((SELECT e.updated_at FROM edits e WHERE e.photo_id = i.photo_id), -1)) AS unseen`;

function toShoot(r: Row): PhoneShoot {
  return {
    account: String(r.account),
    root: Number(r.root_id),
    shareId: r.share_id == null ? null : String(r.share_id),
    name: String(r.name),
    which: WHICH.includes(r.which as PhoneWhich) ? (r.which as PhoneWhich) : 'picks',
    follow: r.follow === 1,
    marksBack: r.marks_back === 1,
    since: r.since == null ? null : String(r.since),
    problem: r.problem == null ? null : String(r.problem),
    stopping: r.stopping === 1,
    createdAt: Number(r.created_at),
    sent: Number(r.sent),
    waiting: Number(r.waiting),
    failed: Number(r.failed),
    leaving: Number(r.leaving),
    bytes: Number(r.bytes),
    phoneEdited: Number(r.phone_edited),
    unseen: Number(r.unseen),
    findMattes: r.find_mattes !== 0,
    mattesDone: Number(r.mattes_done),
    mattesFailed: Number(r.mattes_failed),
  };
}

export function phoneShoots(account: string): PhoneShoot[] {
  return sql(`SELECT ${SHOOT_COLUMNS} FROM phone_shoots s WHERE s.account = ? ORDER BY s.created_at`).all(account).map(toShoot);
}

export function phoneShoot(account: string, rootId: number): PhoneShoot | null {
  const r = sql(`SELECT ${SHOOT_COLUMNS} FROM phone_shoots s WHERE s.account = ? AND s.root_id = ?`).get(account, rootId);
  return r ? toShoot(r) : null;
}

/** Shoots on Virgo whose folder was removed from the Library, for the runner to delete. */
export function phoneLeftovers(account: string): string[] {
  return sql('SELECT share_id FROM phone_leftovers WHERE account = ? ORDER BY share_id').all(account).map((r) => String(r.share_id));
}

/** Forgets a leftover shoot once Virgo has deleted it. */
export function leftoverGone(account: string, shareId: string): boolean {
  return Number(sql('DELETE FROM phone_leftovers WHERE account = ? AND share_id = ?').run(account, shareId).changes) > 0;
}

/** How many of a folder's photos each rule would send, for the dialog (board 227). */
export function phoneCounts(rootId: number): Record<PhoneWhich, number> {
  const count = (which: PhoneWhich) =>
    Number(sql(`SELECT COUNT(*) AS n FROM photos p WHERE p.root_id = ? AND p.missing = 0 AND ${wanted(which)}`).get(rootId)?.n ?? 0);
  return { picks: count('picks'), picks3: count('picks3'), all: count('all') };
}

/** Starts editing a folder on the phone: its photos as the rule has them wait to go up. */
export function startPhoneShoot(
  account: string,
  rootId: number,
  options: { which: PhoneWhich; follow: boolean; marksBack: boolean; findMattes?: boolean },
): PhoneShoot | null {
  const root = rootById(rootId);
  if (!root) return null;
  transaction(() => {
    sql(`INSERT INTO phone_shoots (account, root_id, name, which, follow, marks_back, find_mattes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (account, root_id) DO UPDATE SET which = excluded.which, follow = excluded.follow,
        marks_back = excluded.marks_back, find_mattes = excluded.find_mattes, stopping = 0, problem = NULL`).run(
      account, rootId, root.name, options.which, options.follow ? 1 : 0, options.marksBack ? 1 : 0, options.findMattes === false ? 0 : 1, Date.now(),
    );
    step(account, rootId, true);
  });
  return phoneShoot(account, rootId);
}

export function changePhoneShoot(account: string, rootId: number, change: PhoneShootChange): PhoneShoot | null {
  const sets: string[] = [];
  const values: SqlValue[] = [];
  const set = (column: string, value: SqlValue) => {
    sets.push(`${column} = ?`);
    values.push(value);
  };
  if (change.which && WHICH.includes(change.which)) set('which', change.which);
  if (change.follow !== undefined) set('follow', change.follow ? 1 : 0);
  if (change.marksBack !== undefined) set('marks_back', change.marksBack ? 1 : 0);
  if (change.findMattes !== undefined) set('find_mattes', change.findMattes ? 1 : 0);
  if (change.shareId !== undefined) set('share_id', change.shareId);
  if (change.since !== undefined) set('since', change.since);
  if (change.problem !== undefined) set('problem', change.problem);
  if (change.stopping !== undefined) set('stopping', change.stopping ? 1 : 0);
  if (sets.length) sql(`UPDATE phone_shoots SET ${sets.join(', ')} WHERE account = ? AND root_id = ?`).run(...values, account, rootId);
  // A wider rule adds photos now; a narrower one takes them off only when the rule is kept.
  if (change.which) transaction(() => step(account, rootId, true));
  return phoneShoot(account, rootId);
}

/** Forgets the shoot, once Virgo has deleted its copies (or it was never made there). */
export function endPhoneShoot(account: string, rootId: number): boolean {
  return Number(sql('DELETE FROM phone_shoots WHERE account = ? AND root_id = ?').run(account, rootId).changes) > 0;
}

/** Keeps the shoot as the rule says: what it wants now waits to go up, what it doesn't leaves. */
export function stepPhoneShoot(account: string, rootId: number): { added: number; leaving: number } {
  return transaction(() => step(account, rootId, false));
}

function step(account: string, rootId: number, adding: boolean): { added: number; leaving: number } {
  const s = sql('SELECT which, follow, stopping FROM phone_shoots WHERE account = ? AND root_id = ?').get(account, rootId);
  if (!s || s.stopping === 1) return { added: 0, leaving: 0 };
  const which = WHICH.includes(s.which as PhoneWhich) ? (s.which as PhoneWhich) : 'picks';
  const follow = s.follow === 1;
  let added = 0;
  let leaving = 0;
  if (adding || follow) {
    added = Number(sql(`INSERT INTO phone_items (account, root_id, photo_id, added_at)
        SELECT ?, ?, p.id, ? FROM photos p
        WHERE p.root_id = ? AND p.missing = 0 AND ${wanted(which)}
          AND NOT EXISTS (SELECT 1 FROM phone_items i WHERE i.account = ? AND i.root_id = ? AND i.photo_id = p.id)`)
      .run(account, rootId, Date.now(), rootId, account, rootId).changes);
    // Wanted again before it had gone: back as it was.
    sql(`UPDATE phone_items SET state = CASE WHEN key IS NULL THEN 'waiting' ELSE 'sent' END
      WHERE account = ? AND root_id = ? AND state = 'leaving'
        AND photo_id IN (SELECT p.id FROM photos p WHERE p.root_id = ? AND ${wanted(which)})`).run(account, rootId, rootId);
  }
  if (follow) {
    // Not wanted any more, and not kept by a mark made on the phone: off the
    // phone. One that never went up just goes.
    const unwanted = `account = ? AND root_id = ? AND from_phone = 0
      AND photo_id NOT IN (SELECT p.id FROM photos p WHERE p.root_id = ? AND ${wanted(which)})`;
    sql(`DELETE FROM phone_items WHERE ${unwanted} AND key IS NULL`).run(account, rootId, rootId);
    leaving = Number(sql(`UPDATE phone_items SET state = 'leaving' WHERE ${unwanted} AND state IN ('sent', 'failed')`)
      .run(account, rootId, rootId).changes);
  }
  return { added, leaving };
}

const ITEM_COLUMNS = `i.photo_id, i.root_id, i.state, i.key, i.error, i.synced_edit, i.server_edit, i.marks, i.from_phone,
  p.name, p.taken, p.camera, p.lens, p.iso, p.shutter, p.aperture, p.focal, p.missing, p.flag, p.rating,
  COALESCE((SELECT e.updated_at FROM edits e WHERE e.photo_id = i.photo_id), -1) AS edit_at`;

function toItem(r: Row): PhoneItem {
  const num = (v: SqlValue) => (v == null ? null : Number(v));
  return {
    photoId: Number(r.photo_id),
    root: Number(r.root_id),
    state: String(r.state) as PhoneItemState,
    name: String(r.name),
    taken: r.taken == null ? null : String(r.taken),
    camera: r.camera == null ? null : String(r.camera),
    lens: r.lens == null ? null : String(r.lens),
    iso: num(r.iso),
    shutter: num(r.shutter),
    aperture: num(r.aperture),
    focal: num(r.focal),
    missing: r.missing === 1,
    flag: Number(r.flag) as Flag,
    rating: Number(r.rating),
    key: r.key == null ? null : String(r.key),
    error: r.error == null ? null : String(r.error),
    syncedEdit: num(r.synced_edit),
    serverEdit: r.server_edit == null ? null : String(r.server_edit),
    marks: r.marks == null ? null : String(r.marks),
    fromPhone: r.from_phone === 1,
    editAt: Number(r.edit_at),
  };
}

/** A shoot's photos in one state, a page at a time by photo id (`after`), in the order they were taken. */
export function phoneItems(account: string, rootId: number, state: PhoneItemState, limit = 50, after = 0): PhoneItem[] {
  return sql(`SELECT ${ITEM_COLUMNS} FROM phone_items i JOIN photos p ON p.id = i.photo_id
    WHERE i.account = ? AND i.root_id = ? AND i.state = ? AND i.photo_id > ?
    ORDER BY i.photo_id LIMIT ?`).all(account, rootId, state, after, Math.max(1, Math.min(500, limit))).map(toItem);
}

/**
 * Up on Virgo, its edit not yet sent: synced_edit -2 matches no edit time,
 * so the next round sends the edit as the Library reads it (an .xmp's too).
 */
export function phoneItemSent(account: string, rootId: number, photoId: number, key: string, bytes: number, marks: string): void {
  sql(`UPDATE phone_items SET state = 'sent', key = ?, bytes = ?, error = NULL, synced_edit = -2, server_edit = '', marks = ?, mattes = 0
    WHERE account = ? AND root_id = ? AND photo_id = ?`).run(key, bytes, marks, account, rootId, photoId);
}

/** Copies on the phone whose subject, sky and people aren't found yet, a page at a time by photo id. */
export function phoneItemsToFind(account: string, rootId: number, limit = 50, after = 0): PhoneItem[] {
  return sql(`SELECT ${ITEM_COLUMNS} FROM phone_items i JOIN photos p ON p.id = i.photo_id
    WHERE i.account = ? AND i.root_id = ? AND i.state = 'sent' AND i.mattes = 0 AND i.key IS NOT NULL AND i.photo_id > ?
    ORDER BY i.photo_id LIMIT ?`).all(account, rootId, after, Math.max(1, Math.min(500, limit))).map(toItem);
}

/** The copy's subject, sky and people are on Virgo now (`found`), or couldn't be found. Only for the copy they were found on. */
export function phoneMattesDone(account: string, rootId: number, photoId: number, key: string, found: boolean): void {
  sql('UPDATE phone_items SET mattes = ? WHERE account = ? AND root_id = ? AND photo_id = ? AND key = ?')
    .run(found ? 1 : 2, account, rootId, photoId, key);
}

export function phoneItemFailed(account: string, rootId: number, photoId: number, error: string): void {
  sql(`UPDATE phone_items SET state = 'failed', error = ? WHERE account = ? AND root_id = ? AND photo_id = ?`)
    .run(error.slice(0, 500), account, rootId, photoId);
}

/** Puts the photos that couldn't go up back in line. */
export function retryPhoneFailures(account: string, rootId: number): number {
  // Finding that failed is tried again too.
  sql('UPDATE phone_items SET mattes = 0 WHERE account = ? AND root_id = ? AND mattes = 2').run(account, rootId);
  return Number(sql(`UPDATE phone_items SET state = 'waiting', error = NULL WHERE account = ? AND root_id = ? AND state = 'failed'`)
    .run(account, rootId).changes);
}

/** Taken off the phone: forgotten here. */
export function phoneItemsGone(account: string, rootId: number, photoIds: number[]): number {
  let gone = 0;
  transaction(() => {
    for (const id of photoIds) {
      gone += Number(sql('DELETE FROM phone_items WHERE account = ? AND root_id = ? AND photo_id = ?').run(account, rootId, id).changes);
    }
  });
  return gone;
}

/** The photo's edit is the same on both sides now: this computer's `syncedEdit`, Virgo's `serverEdit`. */
export function phoneEditSynced(account: string, rootId: number, photoId: number, syncedEdit: number, serverEdit: string): void {
  sql('UPDATE phone_items SET synced_edit = ?, server_edit = ? WHERE account = ? AND root_id = ? AND photo_id = ?')
    .run(syncedEdit, serverEdit, account, rootId, photoId);
}

/** Virgo has these flags and stars from here now. */
export function phoneMarksSent(account: string, rootId: number, marks: { photoId: number; marks: string }[]): void {
  transaction(() => {
    for (const m of marks) {
      sql('UPDATE phone_items SET marks = ? WHERE account = ? AND root_id = ? AND photo_id = ?').run(m.marks, account, rootId, m.photoId);
    }
  });
}

/**
 * The phone's picks and stars, as the photos' own: written to the catalog
 * (and the sidecar, for stars and rejects), and kept from "rejects leave".
 */
export function applyPhoneMarks(account: string, rootId: number, marks: { photoId: number; flag: Flag; rating: number }[]): number {
  let changed = 0;
  transaction(() => {
    for (const m of marks) {
      const row = sql('SELECT flag, rating FROM photos p JOIN phone_items i ON i.photo_id = p.id WHERE i.account = ? AND i.root_id = ? AND p.id = ?')
        .get(account, rootId, m.photoId);
      if (!row) continue;
      const flag = m.flag === 1 || m.flag === -1 ? m.flag : 0;
      const rating = Math.max(0, Math.min(5, Math.round(m.rating)));
      if (Number(row.flag) !== flag || Number(row.rating) !== rating) {
        // Stars always reach the sidecar; a flag only to or from a reject (catalog.ts changePhotos).
        const dirty = Number(row.rating) !== rating || Number(row.flag) === -1 || flag === -1 ? 1 : 0;
        sql(`UPDATE photos SET flag = ?, rating = ?, xmp_dirty = CASE WHEN ? = 1 THEN 1 ELSE xmp_dirty END WHERE id = ?`)
          .run(flag, rating, dirty, m.photoId);
        changed += 1;
      }
      sql('UPDATE phone_items SET from_phone = 1, marks = ? WHERE account = ? AND root_id = ? AND photo_id = ?')
        .run(`${flag},${rating}`, account, rootId, m.photoId);
    }
  });
  return changed;
}

/**
 * Takes the phone's edit (null: back to the original) as the photo's own.
 * The computer's edit it replaces, when there was one, is kept as a version
 * named `keptAs`, for "Use the computer's edit". Returns the local edit time
 * it made (-1 for none).
 */
export function applyPhoneEdit(
  account: string,
  rootId: number,
  photoId: number,
  recipe: string | null,
  serverEdit: string,
  keptAs: string,
): number {
  return transaction(() => {
    const was = edit(photoId);
    let before: number | null = null;
    if (was.recipe != null) before = addVersion(photoId, keptAs, was.recipe)?.id ?? null;
    const [saved] = saveEdits([{ id: photoId, recipe }]);
    const at = saved?.updatedAt ?? -1;
    sql(`UPDATE phone_items SET synced_edit = ?, server_edit = ?, phone_edit_at = ?, phone_edited_at = ?, before_version = ?, seen = 0
      WHERE account = ? AND root_id = ? AND photo_id = ?`).run(at, serverEdit, at, Date.now(), before, account, rootId, photoId);
    return at;
  });
}

/** The phone's edit, kept in History only: the computer's newer one stays (and goes to the phone). */
export function keepPhoneEdit(photoId: number, recipe: string | null, name: string): void {
  if (recipe != null) addVersion(photoId, name, recipe);
}

/** Which photos' edits now are the ones made on the phone, for the side panel (board 228). */
export function phoneEditNotes(account: string, rootId: number): PhoneEditNote[] {
  return sql(`SELECT i.photo_id, i.phone_edited_at, i.before_version FROM phone_items i
    WHERE i.account = ? AND i.root_id = ? AND i.phone_edit_at IS NOT NULL
      AND i.phone_edit_at = COALESCE((SELECT e.updated_at FROM edits e WHERE e.photo_id = i.photo_id), -1)
    ORDER BY i.phone_edited_at DESC`).all(account, rootId).map((r) => ({
    photoId: Number(r.photo_id),
    at: Number(r.phone_edited_at),
    keptComputer: r.before_version != null,
  }));
}

/** The banner was closed: these edits have been seen. */
export function phoneEditsSeen(account: string, rootId: number): void {
  sql('UPDATE phone_items SET seen = 1 WHERE account = ? AND root_id = ? AND seen = 0').run(account, rootId);
}

/**
 * Puts back the computer's edit the phone's replaced (or the original, when
 * there was none). The runner sends it to the phone, as any edit made here.
 */
export function restoreComputerEdit(account: string, rootId: number, photoId: number): boolean {
  const r = sql('SELECT before_version FROM phone_items WHERE account = ? AND root_id = ? AND photo_id = ? AND phone_edit_at IS NOT NULL')
    .get(account, rootId, photoId);
  if (!r) return false;
  const version = r.before_version == null ? null : sql('SELECT recipe FROM versions WHERE id = ?').get(Number(r.before_version));
  transaction(() => {
    saveEdits([{ id: photoId, recipe: version ? String(version.recipe) : null }]);
    sql('UPDATE phone_items SET phone_edit_at = NULL, seen = 1 WHERE account = ? AND root_id = ? AND photo_id = ?').run(account, rootId, photoId);
  });
  return true;
}
