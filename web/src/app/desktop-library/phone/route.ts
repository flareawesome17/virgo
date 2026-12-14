/**
 * From the computer (phone editor part 4): the shoots also edited on the
 * phone, each photo's copy and how its edit stands. Like the send queue,
 * nothing here talks to Virgo: the page does, signed in
 * (components/library/phone-sync.ts).
 */
import { hostname } from 'node:os';
import {
  applyPhoneEdit, applyPhoneMarks, changePhoneShoot, endPhoneShoot, keepPhoneEdit, phoneCounts, phoneEditNotes, phoneEditSynced,
  phoneEditsSeen, phoneItemFailed, phoneItems, phoneItemSent, phoneItemsGone, phoneMarksSent, phoneShoots, retryPhoneFailures,
  startPhoneShoot, stepPhoneShoot, restoreComputerEdit, phoneLeftovers, leftoverGone, phoneItemsToFind, phoneMattesDone,
} from '@/lib/library/phone-catalog';
import { idFrom, jsonError, NO_STORE, refusal } from '@/lib/library/guard';
import { writeSidecarsSoon } from '@/lib/library/jobs';
import type { Flag, PhoneItemState, PhoneShootChange, PhoneWhich } from '@/lib/library/types';

export const dynamic = 'force-dynamic';

const STATES: readonly PhoneItemState[] = ['waiting', 'sent', 'failed', 'leaving'];
const WHICH: readonly PhoneWhich[] = ['picks', 'picks3', 'all'];
const MAX_IDS = 5_000;

const text = (value: unknown, max = 100): string | null => (typeof value === 'string' && value.trim() && value.length <= max ? value.trim() : null);
const ids = (value: unknown): number[] =>
  Array.isArray(value) ? value.slice(0, MAX_IDS).map(Number).filter((n) => Number.isSafeInteger(n) && n > 0) : [];
const recipeText = (value: unknown): string | null | undefined =>
  value === null ? null : value && typeof value === 'object' && !Array.isArray(value) ? JSON.stringify(value) : undefined;

/** This computer's name as the phone shows it ("from STUDIO-PC"). */
function computerName(): string {
  try {
    return hostname().slice(0, 100) || 'this computer';
  } catch {
    return 'this computer';
  }
}

export async function GET(request: Request): Promise<Response> {
  const refused = refusal(request);
  if (refused) return refused;
  const params = new URL(request.url).searchParams;
  const account = text(params.get('account'));
  if (!account) return jsonError(400, 'Whose shoots?');
  const root = idFrom(params.get('root'));
  const what = params.get('what');
  if (what === 'items') {
    const state = params.get('state') as PhoneItemState;
    if (!root || !STATES.includes(state)) return jsonError(400, 'Which photos?');
    return Response.json(phoneItems(account, root, state, Number(params.get('limit')) || 50, Number(params.get('after')) || 0), { headers: NO_STORE });
  }
  if (what === 'find') {
    if (!root) return jsonError(400, 'Which shoot?');
    return Response.json(phoneItemsToFind(account, root, Number(params.get('limit')) || 50, Number(params.get('after')) || 0), { headers: NO_STORE });
  }
  if (what === 'counts') {
    if (!root) return jsonError(400, 'Which shoot?');
    return Response.json(phoneCounts(root), { headers: NO_STORE });
  }
  if (what === 'notes') {
    if (!root) return jsonError(400, 'Which shoot?');
    return Response.json(phoneEditNotes(account, root), { headers: NO_STORE });
  }
  return Response.json(
    { computer: computerName(), shoots: phoneShoots(account), leftovers: phoneLeftovers(account) },
    { headers: NO_STORE },
  );
}

export async function POST(request: Request): Promise<Response> {
  const refused = refusal(request);
  if (refused) return refused;
  const b = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const account = text(b?.account);
  if (b && account && b.action === 'leftover-gone') {
    const share = text(b.shareId);
    if (!share) return jsonError(400, 'Which shoot?');
    return Response.json({ gone: leftoverGone(account, share) }, { headers: NO_STORE });
  }
  const root = idFrom(String(b?.root ?? ''));
  if (!b || !account || !root) return jsonError(400, 'Which shoot?');
  const photo = idFrom(String(b.photoId ?? ''));
  switch (b.action) {
    case 'start': {
      const which = WHICH.includes(b.which as PhoneWhich) ? (b.which as PhoneWhich) : 'picks';
      const shoot = startPhoneShoot(account, root, { which, follow: b.follow !== false, marksBack: b.marksBack !== false, findMattes: b.findMattes !== false });
      return shoot ? Response.json(shoot, { headers: NO_STORE }) : jsonError(404, 'That shoot isn’t in the Library any more.');
    }
    case 'change': {
      const change: PhoneShootChange = {};
      if (WHICH.includes(b.which as PhoneWhich)) change.which = b.which as PhoneWhich;
      if (typeof b.follow === 'boolean') change.follow = b.follow;
      if (typeof b.marksBack === 'boolean') change.marksBack = b.marksBack;
      if (typeof b.stopping === 'boolean') change.stopping = b.stopping;
      if (typeof b.findMattes === 'boolean') change.findMattes = b.findMattes;
      const shareId = text(b.shareId, 64);
      if (shareId) change.shareId = shareId;
      const since = text(b.since, 40);
      if (since) change.since = since;
      if (b.problem === null) change.problem = null;
      else if (text(b.problem, 500)) change.problem = text(b.problem, 500);
      const shoot = changePhoneShoot(account, root, change);
      return shoot ? Response.json(shoot, { headers: NO_STORE }) : jsonError(404, 'That shoot isn’t on the phone.');
    }
    case 'end':
      return Response.json({ ended: endPhoneShoot(account, root) }, { headers: NO_STORE });
    case 'step':
      return Response.json(stepPhoneShoot(account, root), { headers: NO_STORE });
    case 'retry':
      return Response.json({ waiting: retryPhoneFailures(account, root) }, { headers: NO_STORE });
    case 'sent': {
      const key = text(b.key, 1024);
      const bytes = Number(b.bytes);
      const marks = text(b.marks, 10);
      if (!photo || !key || !Number.isFinite(bytes) || !marks) return jsonError(400, 'Which copy?');
      phoneItemSent(account, root, photo, key, bytes, marks);
      return new Response(null, { status: 204 });
    }
    case 'mattes': {
      const key = text(b.key, 1024);
      if (!photo || !key || typeof b.found !== 'boolean') return jsonError(400, 'Which copy?');
      phoneMattesDone(account, root, photo, key, b.found);
      return new Response(null, { status: 204 });
    }
    case 'failed': {
      const error = text(b.error, 500);
      if (!photo || !error) return jsonError(400, 'Which photo?');
      phoneItemFailed(account, root, photo, error);
      return new Response(null, { status: 204 });
    }
    case 'gone':
      return Response.json({ gone: phoneItemsGone(account, root, ids(b.photoIds)) }, { headers: NO_STORE });
    case 'synced': {
      const synced = Number(b.syncedEdit);
      const server = typeof b.serverEdit === 'string' && b.serverEdit.length <= 40 ? b.serverEdit : null;
      if (!photo || !Number.isFinite(synced) || server == null) return jsonError(400, 'Which edit?');
      phoneEditSynced(account, root, photo, synced, server);
      return new Response(null, { status: 204 });
    }
    case 'marks-sent': {
      const list = Array.isArray(b.marks) ? b.marks : [];
      const marks = list
        .map((m) => m as { photoId?: unknown; marks?: unknown })
        .map((m) => ({ photoId: idFrom(String(m.photoId ?? '')), marks: text(m.marks, 10) }))
        .filter((m): m is { photoId: number; marks: string } => !!m.photoId && !!m.marks);
      phoneMarksSent(account, root, marks);
      return new Response(null, { status: 204 });
    }
    case 'marks': {
      const list = Array.isArray(b.marks) ? b.marks.slice(0, MAX_IDS) : [];
      const marks = list
        .map((m) => m as { photoId?: unknown; flag?: unknown; rating?: unknown })
        .map((m) => ({ photoId: idFrom(String(m.photoId ?? '')), flag: Number(m.flag) as Flag, rating: Number(m.rating) }))
        .filter((m): m is { photoId: number; flag: Flag; rating: number } => !!m.photoId && Number.isFinite(m.rating));
      const changed = applyPhoneMarks(account, root, marks);
      // The phone's picks and stars belong in the .xmp beside each RAW, as the computer's do.
      writeSidecarsSoon();
      return Response.json({ changed }, { headers: NO_STORE });
    }
    case 'apply': {
      const recipe = recipeText(b.recipe);
      const server = typeof b.serverEdit === 'string' && b.serverEdit.length <= 40 ? b.serverEdit : null;
      const keptAs = text(b.keptAs, 80) ?? 'The computer’s edit';
      if (!photo || recipe === undefined || server == null) return jsonError(400, 'Which edit?');
      const editAt = applyPhoneEdit(account, root, photo, recipe, server, keptAs);
      writeSidecarsSoon();
      return Response.json({ editAt }, { headers: NO_STORE });
    }
    case 'keep': {
      const recipe = recipeText(b.recipe);
      const name = text(b.name, 80);
      if (!photo || recipe === undefined || !name) return jsonError(400, 'Which edit?');
      keepPhoneEdit(photo, recipe, name);
      return new Response(null, { status: 204 });
    }
    case 'seen':
      phoneEditsSeen(account, root);
      return new Response(null, { status: 204 });
    case 'computer-edit':
      if (!photo) return jsonError(400, 'Which photo?');
      if (!restoreComputerEdit(account, root, photo)) return jsonError(404, 'That photo’s edit isn’t from the phone.');
      writeSidecarsSoon();
      return new Response(null, { status: 204 });
    default:
      return jsonError(400, 'Do what with the shoot?');
  }
}
