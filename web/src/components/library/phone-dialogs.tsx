'use client';

/**
 * From the computer, the Library's side (phone editor part 4): starting a
 * shoot on the phone (board 227), the edits that came back from it (228), and
 * the shoot on the phone, going up and stopping (229); finding subjects, skies
 * and people for the phone (234–235).
 */
import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { AlertTriangle, Check, History, Loader2, RotateCcw, SlidersHorizontal, Smartphone, X } from 'lucide-react';
import { formatBytes } from '@/api';
import { useAuth } from '@/hooks/useAuth';
import { useUsage } from '@/hooks/useUsage';
import { cn } from '@/lib/utils';
import { FOCUS } from '@/components/editor/edit-panels';
import type { LibraryRoot, PhoneEditNote, PhoneShoot, PhoneWhich } from '@/lib/library/types';
import { countText } from '@/lib/library/view';
import { libraryApi } from './library-api';
import { useModal } from './use-modal';
import { changePhone, retryPhone, startPhone, stopPhone, takeComputersEdit } from './phone-sync';

/** What one 2048 px copy takes, about. */
export const PHONE_COPY_BYTES = 1.2 * 1024 * 1024;
/** Past this, the dialog says the copies will fill storage. */
const MANY_BYTES = 5 * 1024 * 1024 * 1024;

const WHICH_TEXT: Record<PhoneWhich, string> = { picks: 'Picks', picks3: 'Picks and ★ 3 and up', all: 'Every photo' };

export function clockText(ms: number): string {
  return new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

/** The header button's words: what the shoot on screen is doing on the phone. */
export function phoneLabel(shoot: PhoneShoot | null): string {
  if (!shoot) return 'Edit on my phone';
  if (shoot.stopping) return 'Stopping on your phone';
  if (shoot.problem) return 'Phone: stopped';
  const total = shoot.sent + shoot.waiting;
  if (shoot.waiting > 0) return `${countText(shoot.sent)} of ${countText(total)} to your phone`;
  return 'On your phone';
}

function Dialog({ title, onClose, canClose = true, children, width = 520 }: {
  title: string;
  onClose: () => void;
  canClose?: boolean;
  children: ReactNode;
  width?: number;
}) {
  const ref = useModal<HTMLDivElement>(onClose, canClose);
  return (
    <div className="absolute inset-0 z-30 flex items-start justify-center overflow-y-auto bg-[rgba(10,8,7,.62)] px-4 py-6">
      <div
        ref={ref}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="flex w-full flex-col rounded-xl bg-[#262321] text-[13px] text-[#ECEAE7] outline-none shadow-[0_0_0_1px_#3A3431,0_18px_48px_rgba(0,0,0,.6)]"
        style={{ maxWidth: width }}
      >
        <div className="flex items-center gap-2.5 px-[18px] pb-2 pt-4">
          <h2 className="flex-1 text-[17px] font-bold">{title}</h2>
          <button type="button" aria-label="Close" onClick={onClose} disabled={!canClose} className={cn('grid size-7 place-items-center rounded-[7px] text-[#C9C5BF] hover:bg-[#2A2A2A]', FOCUS)}>
            <X size={16} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function Sub({ children }: { children: ReactNode }) {
  return <div className="pt-2 text-[11px] font-bold uppercase tracking-[.06em] text-[#A19D97]">{children}</div>;
}

function Choice({ on, onClick, title, detail, disabled }: { on: boolean; onClick: () => void; title: string; detail?: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      disabled={disabled}
      onClick={onClick}
      className={cn('flex items-start gap-2.5 rounded-lg px-3 py-2 text-left disabled:opacity-40', on ? 'bg-[#33302D] shadow-[0_0_0_1px_#E09A6A]' : 'bg-[#2C2926] hover:bg-[#312D2A]', FOCUS)}
    >
      <span className={cn('mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border-2', on ? 'border-[#E09A6A]' : 'border-[#6A635D]')}>
        {on && <span className="size-1.5 rounded-full bg-[#E09A6A]" />}
      </span>
      <span className="flex flex-col gap-0.5">
        <span className="font-semibold">{title}</span>
        {detail && <span className="text-xs leading-4 text-[#A19D97]">{detail}</span>}
      </span>
    </button>
  );
}

function Toggle({ on, onChange, title, detail, disabled }: { on: boolean; onChange: (on: boolean) => void; title: string; detail: string; disabled?: boolean }) {
  return (
    <label className={cn('flex items-start gap-2.5', disabled && 'opacity-50')}>
      <span className="flex flex-1 flex-col gap-0.5">
        <span className="font-semibold">{title}</span>
        <span className="text-xs leading-4 text-[#A19D97]">{detail}</span>
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={title}
        disabled={disabled}
        onClick={() => onChange(!on)}
        className={cn('relative mt-0.5 h-5 w-9 shrink-0 rounded-full transition-colors', on ? 'bg-[#E09A6A]' : 'bg-[#4A4440]', FOCUS)}
      >
        <span className={cn('absolute top-0.5 size-4 rounded-full bg-white transition-[left]', on ? 'left-[18px]' : 'left-0.5')} />
      </button>
    </label>
  );
}

const PRIMARY = cn('inline-flex h-7 items-center gap-1.5 rounded-[7px] bg-[#A85D35] px-3 font-semibold text-white hover:bg-[#B86A40] disabled:opacity-35', FOCUS);
const QUIET = cn('inline-flex h-7 items-center gap-1.5 rounded-[7px] px-3 font-semibold text-[#C9C5BF] hover:bg-[#2A2A2A] disabled:opacity-35', FOCUS);

// ---------------------------------------------------------------- board 227

export function PhoneStartDialog({ roots, root: firstRoot, onClose, onStarted }: {
  roots: LibraryRoot[];
  /** The shoot on screen; another can be chosen when none is. */
  root: number | null;
  onClose: () => void;
  onStarted: (shoot: PhoneShoot) => void;
}) {
  const { user, isAuthenticated } = useAuth();
  const { storageUsedBytes, storageLimitBytes } = useUsage({ enabled: isAuthenticated });
  const [root, setRoot] = useState<number | null>(firstRoot ?? roots[0]?.id ?? null);
  const [countsFor, setCounts] = useState<{ root: number; counts: Record<PhoneWhich, number> } | null>(null);
  const [which, setWhich] = useState<PhoneWhich>('picks');
  const [follow, setFollow] = useState(true);
  const [findMattes, setFindMattes] = useState(true);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const account = user?.id;
  const shoot = roots.find((r) => r.id === root) ?? null;

  useEffect(() => {
    if (!account || root == null) return;
    let live = true;
    libraryApi.phoneCounts(account, root).then((c) => {
      if (!live) return;
      setCounts({ root, counts: c });
      setWhich((w) => (c[w] > 0 ? w : c.picks > 0 ? 'picks' : c.picks3 > 0 ? 'picks3' : 'all'));
    }, () => live && setCounts({ root, counts: { picks: 0, picks3: 0, all: 0 } }));
    return () => {
      live = false;
    };
  }, [account, root]);

  const counts = countsFor && countsFor.root === root ? countsFor.counts : null;
  const n = counts?.[which] ?? 0;
  const need = n * PHONE_COPY_BYTES;
  const free = storageLimitBytes == null ? Infinity : Math.max(0, storageLimitBytes - storageUsedBytes);
  const over = need > free;

  const start = async () => {
    if (!account || root == null || !n) return;
    setBusy(true);
    setProblem(null);
    try {
      const made = await startPhone(account, root, { which, follow, marksBack: true, findMattes });
      onStarted(made);
    } catch (err) {
      setProblem(err instanceof Error ? err.message : 'It couldn’t be started. Try again.');
      setBusy(false);
    }
  };

  return (
    <Dialog title={shoot ? `Also edit ${shoot.name} on your phone` : 'Also edit a shoot on your phone'} onClose={onClose} canClose={!busy}>
      {!isAuthenticated ? (
        <div className="flex flex-col gap-3 px-[18px] pb-5">
          <p className="leading-5 text-[#C9C5BF]">
            The phone gets copies of the shoot through Virgo, so sign in first. Culling and editing here go on working without it.
          </p>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={onClose} className={QUIET}>Not now</button>
            <Link href="/sign-in" className={PRIMARY}>Sign in</Link>
          </div>
        </div>
      ) : (
        <>
          <div className="flex flex-col gap-2.5 px-[18px] pb-1">
            <div className="flex items-start gap-2.5 rounded-lg bg-[#2C2926] px-3 py-2.5">
              <Smartphone size={16} className="mt-px shrink-0 text-[#E09A6A]" aria-hidden />
              <span className="flex flex-col gap-0.5">
                <span className="font-semibold">On your phone: Photo editor › From the computer</span>
                <span className="text-xs leading-4 text-[#A19D97]">Any phone signed in to your account. Through Virgo, so the phone and this computer never need the same Wi‑Fi.</span>
              </span>
            </div>
            {firstRoot == null && roots.length > 1 && (
              <label className="flex items-center gap-2.5">
                <span className="text-[#C9C5BF]">Shoot</span>
                <select
                  value={root ?? ''}
                  onChange={(e) => setRoot(Number(e.target.value))}
                  className={cn('h-7 flex-1 rounded-[7px] bg-[#2C2926] px-2 text-[#ECEAE7]', FOCUS)}
                >
                  {roots.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                </select>
              </label>
            )}
            <Sub>Which photos</Sub>
            <div className="flex flex-col gap-1.5" role="radiogroup" aria-label="Which photos">
              {(['picks', 'picks3', 'all'] as const).map((w) => (
                <Choice
                  key={w}
                  on={which === w}
                  disabled={!counts || counts[w] === 0}
                  onClick={() => setWhich(w)}
                  title={`${WHICH_TEXT[w]} · ${counts ? countText(counts[w]) : '…'}`}
                  detail={
                    w === 'picks' ? 'The usual: cull here, finish the picks wherever you are.'
                      : w === 'all' && counts && counts.all * PHONE_COPY_BYTES > MANY_BYTES
                        ? `About ${formatBytes(counts.all * PHONE_COPY_BYTES)} of copies. Fine for a short shoot; long ones fill your storage.`
                        : undefined
                  }
                />
              ))}
            </div>
            <div className="pt-1">
              <Toggle
                on={follow}
                onChange={setFollow}
                title="New picks go to the phone on their own"
                detail="Pick a photo here and its copy follows. Rejecting one takes it off the phone."
              />
            </div>
            <Toggle
              on={findMattes}
              onChange={setFindMattes}
              title="Find subjects, skies and people for the phone"
              detail="So the phone can make Subject, Sky, Background and People masks with no signal. This computer finds them after it sends the copies, which takes it a while. They don’t count toward your storage."
            />
            <Sub>The phone gets</Sub>
            <p className="leading-5 text-[#C9C5BF]">
              <b className="text-[#ECEAE7]">Editing copies, 2048 px, about 1.2 MB each</b>
              {n > 0 ? `: ${formatBytes(need)} for ${countText(n)}. ` : '. '}
              They count toward your storage{storageLimitBytes ? ` (${formatBytes(storageUsedBytes)} of ${formatBytes(storageLimitBytes)})` : ''} and are deleted when you stop. Your RAW files stay on this computer.
            </p>
            <p className="text-xs leading-4 text-[#A19D97]">Edits go both ways: the newer edit of a photo wins, and the other is kept in its History.</p>
            {over && (
              <div className="flex gap-2 rounded-lg bg-[rgba(217,83,79,.12)] px-3 py-2.5">
                <AlertTriangle size={14} className="mt-px shrink-0 text-[#F08A72]" aria-hidden />
                <span className="text-xs leading-[17px] text-[#C9C5BF]">
                  These need about {formatBytes(need)} and {formatBytes(free)} is free. Choose fewer photos, or{' '}
                  <Link href="/settings/plans" className="font-semibold underline">get more space</Link>.
                </span>
              </div>
            )}
            {problem && <p role="alert" className="text-[#E8A39A]">{problem}</p>}
          </div>
          <div className="mt-2 flex items-center justify-end gap-2 border-t border-[#303030] px-[18px] pb-4 pt-3">
            <button type="button" onClick={onClose} disabled={busy} className={QUIET}>Cancel</button>
            <button type="button" onClick={() => void start()} disabled={busy || !n || over || root == null} className={PRIMARY}>
              {busy ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Smartphone size={14} aria-hidden />}
              Send {countText(n)} to my phone
            </button>
          </div>
        </>
      )}
    </Dialog>
  );
}

// ---------------------------------------------------------------- board 229

export function PhonePanel({ shoot, working: now, offline, onClose }: {
  shoot: PhoneShoot;
  /** The photo being drawn, sent or found now, when it is this shoot's. */
  working: { name: string; stage: 'drawing' | 'uploading' | 'finding' } | null;
  offline: boolean;
  onClose: () => void;
}) {
  const [stopAsk, setStopAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  const total = shoot.sent + shoot.waiting + shoot.failed;
  const share = total ? shoot.sent / total : 0;
  const working = now && now.stage !== 'finding' ? now.name : null;
  const finding = now?.stage === 'finding' ? now.name : null;
  // Finding starts once the copies are all sent.
  const findShown = shoot.findMattes && shoot.waiting === 0 && shoot.sent > 0;
  const findLeft = shoot.sent - shoot.mattesDone - shoot.mattesFailed;

  const act = async (work: () => Promise<void>) => {
    setBusy(true);
    try {
      await work();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'The Library couldn’t do that. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog title={`${shoot.name} on your phone`} onClose={onClose} width={480}>
      <div className="flex flex-col gap-3 px-[18px] pb-4">
        <p className="-mt-1 text-xs text-[#A19D97]">{WHICH_TEXT[shoot.which]} · {countText(total)} photo{total === 1 ? '' : 's'} · 2048 px copies</p>

        {shoot.problem ? (
          <div className="flex flex-col gap-2 rounded-lg bg-[rgba(217,83,79,.12)] px-3 py-2.5">
            <span className="flex gap-2 text-xs leading-[17px] text-[#C9C5BF]">
              <AlertTriangle size={14} className="mt-px shrink-0 text-[#F08A72]" aria-hidden />{shoot.problem}
            </span>
            <button type="button" disabled={busy} onClick={() => void act(() => retryPhone(shoot.account, shoot.root))} className={cn(QUIET, 'w-fit bg-[#2A2A2A]')}>
              <RotateCcw size={13} aria-hidden />Try again
            </button>
          </div>
        ) : shoot.stopping ? (
          <p className="flex items-center gap-2 text-[#C9C5BF]"><Loader2 size={14} className="animate-spin" aria-hidden />Deleting the copies from Virgo…</p>
        ) : findShown ? (
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center gap-2 text-xs text-[#C9C5BF]">
              <Check size={13} className="text-[#9CC27A]" aria-hidden />
              <span className="flex-1">{shoot.failed > 0 ? `Copies sent, ${countText(shoot.failed)} couldn’t go up` : 'Copies sent'}</span>
              <span className="tabular-nums">{countText(shoot.sent)} of {countText(total)}</span>
            </div>
            <div className="flex items-baseline gap-2 pt-1">
              <span className="flex-1 font-semibold">{findLeft > 0 ? 'Finding subjects, skies and people' : 'Subjects, skies and people found'}</span>
              <span className="tabular-nums text-[#C9C5BF]">{countText(shoot.mattesDone)} of {countText(shoot.sent)}</span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-[#454545]">
              <div className="h-full bg-[#E09A6A] transition-[width] duration-500" style={{ width: `${Math.round((shoot.mattesDone / shoot.sent) * 100)}%` }} />
            </div>
            <span className="text-xs leading-4 text-[#A19D97]">
              {offline
                ? 'Waiting for a connection. It carries on by itself.'
                : findLeft > 0
                  ? `${finding ? `Now: ${finding} · ` : ''}${shoot.mattesDone > 0 ? `the phone can use those masks on the first ${countText(shoot.mattesDone)} now. ` : ''}Culling and editing here go on as usual.`
                  : 'The phone’s Subject, Sky, Background and People masks work on every copy, with no signal.'}
            </span>
            {(shoot.failed > 0 || shoot.mattesFailed > 0) && (
              <span className="flex items-center gap-2 text-xs text-[#E8B27A]">
                {shoot.mattesFailed > 0 ? `${countText(shoot.mattesFailed)} couldn’t be found.` : `${countText(shoot.failed)} couldn’t go up.`}
                <button type="button" disabled={busy} onClick={() => void act(() => retryPhone(shoot.account, shoot.root))} className="font-semibold underline">Try again</button>
              </span>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-1.5">
            <div className="flex items-baseline gap-2">
              <span className="flex-1 font-semibold">{shoot.waiting > 0 ? 'Making copies and sending them' : shoot.failed > 0 ? 'Not all of them are on your phone' : 'All on your phone'}</span>
              <span className="tabular-nums text-[#C9C5BF]">{countText(shoot.sent)} of {countText(total)}</span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-[#454545]">
              <div className="h-full bg-[#E09A6A] transition-[width] duration-500" style={{ width: `${Math.round(share * 100)}%` }} />
            </div>
            <span className="text-xs text-[#A19D97]">
              {offline
                ? 'Waiting for a connection. It carries on by itself.'
                : shoot.waiting > 0
                  ? `${working ? `Now: ${working} · ` : ''}${shoot.sent > 0 ? `the phone can start on the first ${countText(shoot.sent)} now` : 'the first copies are on their way'}`
                  : `${formatBytes(shoot.bytes)} of copies on Virgo`}
            </span>
            {shoot.failed > 0 && (
              <span className="flex items-center gap-2 text-xs text-[#E8B27A]">
                {countText(shoot.failed)} couldn’t go up.
                <button type="button" disabled={busy} onClick={() => void act(() => retryPhone(shoot.account, shoot.root))} className="font-semibold underline">Try again</button>
              </span>
            )}
          </div>
        )}

        <div className="flex flex-col gap-3 border-t border-[#303030] pt-3">
          <Toggle
            on={shoot.findMattes}
            disabled={busy || shoot.stopping}
            onChange={(on) => void act(() => changePhone(shoot.account, shoot.root, { findMattes: on }))}
            title="Find subjects, skies and people for the phone"
            detail="So those masks work on the phone with no signal. Off: they stay computer-only for this shoot."
          />
          <Toggle
            on={shoot.follow}
            disabled={busy || shoot.stopping}
            onChange={(on) => void act(() => changePhone(shoot.account, shoot.root, { follow: on }))}
            title="New picks go to the phone on their own"
            detail="Rejecting a photo here takes it off the phone."
          />
          <Toggle
            on={shoot.marksBack}
            disabled={busy || shoot.stopping}
            onChange={(on) => void act(() => changePhone(shoot.account, shoot.root, { marksBack: on }))}
            title="Bring the phone’s picks and stars back"
            detail="A photo picked or starred on the phone is picked or starred here too."
          />
        </div>

        <div className="flex flex-col gap-1 border-t border-[#303030] pt-3">
          <span className="font-semibold">Edits</span>
          <span className="text-xs leading-4 text-[#A19D97]">
            Both ways, through Virgo. The newer edit of a photo wins; the other stays in its History.
            {shoot.phoneEdited > 0 ? ` ${countText(shoot.phoneEdited)} photo${shoot.phoneEdited === 1 ? '’s edit comes' : 's’ edits come'} from the phone.` : ''}
          </span>
        </div>

        <div className="flex flex-col gap-1.5 border-t border-[#303030] pt-3">
          {stopAsk ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="flex-1 text-xs text-[#C9C5BF]">Delete {formatBytes(shoot.bytes)} of copies from Virgo?</span>
              <button type="button" onClick={() => setStopAsk(false)} className={QUIET}>Keep editing</button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void act(async () => {
                  await stopPhone(shoot.account, shoot.root);
                  onClose();
                })}
                className={cn(PRIMARY, 'bg-[#9E3B33] hover:bg-[#B0443B]')}
              >
                Stop and delete the copies
              </button>
            </div>
          ) : (
            <button type="button" disabled={shoot.stopping} onClick={() => setStopAsk(true)} className={cn(QUIET, 'w-fit bg-[#2A2A2A] text-[#F08A72]')}>
              Stop editing on my phone
            </button>
          )}
          <span className="text-xs leading-4 text-[#A19D97]">
            Deletes the {formatBytes(shoot.bytes)} of copies, and what was found for them, from Virgo. Every edit stays here and in the .xmp files.
          </span>
        </div>
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------- board 228

export function PhoneBanner({ count, since, onShow, onClose }: { count: number; since: number | null; onShow: () => void; onClose: () => void }) {
  return (
    <div className="flex items-center gap-2.5 border-b border-[#303030] bg-[#211E1B] px-3.5 py-2" role="status">
      <Smartphone size={14} className="shrink-0 text-[#E09A6A]" aria-hidden />
      <span className="min-w-0 flex-1 truncate">
        <b>{countText(count)} photo{count === 1 ? ' was' : 's were'} edited on your phone</b>
        <span className="text-[#A19D97]">
          {since ? ` since ${clockText(since)}` : ''}. Their edits are here now, and in the .xmp files beside the RAWs.
        </span>
      </span>
      <button type="button" onClick={onShow} className={cn(QUIET, 'bg-[#2A2A2A]')}>Show them</button>
      <button type="button" aria-label="Close" onClick={onClose} className={cn('grid size-7 place-items-center rounded-[7px] text-[#A19D97] hover:bg-[#2A2A2A]', FOCUS)}>
        <X size={14} />
      </button>
    </div>
  );
}

/** The side panel's word on a photo whose edit is the phone's (board 228). */
export function PhoneEditSection({ account, root, note, onDevelop }: {
  account: string;
  root: number;
  note: PhoneEditNote;
  onDevelop: () => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="flex flex-col gap-2 border-t border-[#303030] px-3.5 py-3">
      <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-[.06em] text-[#A19D97]">
        <Smartphone size={12} className="text-[#E09A6A]" aria-hidden />Edited on your phone
        <span className="font-normal normal-case tracking-normal">{clockText(note.at)}</span>
      </div>
      <p className="text-xs leading-[17px] text-[#C9C5BF]">
        {note.keptComputer
          ? <>The edit this computer had is still in History, under <History size={11} className="inline align-[-1px]" aria-label="History" />.</>
          : 'It had no edit on this computer before.'}
      </p>
      <div className="flex flex-wrap gap-1.5">
        <button type="button" onClick={onDevelop} className={cn(QUIET, 'bg-[#2A2A2A]')}>
          <SlidersHorizontal size={13} aria-hidden />Open in Develop
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await takeComputersEdit(account, root, note.photoId);
            } catch (err) {
              toast.error(err instanceof Error ? err.message : 'The Library couldn’t do that. Try again.');
            } finally {
              setBusy(false);
            }
          }}
          className={cn(QUIET, 'bg-[#2A2A2A]')}
        >
          <RotateCcw size={13} aria-hidden />{note.keptComputer ? 'Use the computer’s edit' : 'Back to the original'}
        </button>
      </div>
    </div>
  );
}
