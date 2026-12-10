'use client';

/* eslint-disable @next/next/no-img-element -- local thumbnails from the app's own server */

/**
 * Send to Virgo, while it sends (L3): how far it is, what is on its way, what
 * arrived and in which section, and the photos it couldn't send, each with
 * Try again and Skip. Culling and editing carry on beside it; the queue runs
 * from sender.ts whatever page is open.
 */
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { AlertTriangle, ArrowLeft, Clock, CloudUpload, ExternalLink, Pause, Play, Plus, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { FOCUS, QuietButton } from '@/components/editor/edit-panels';
import { sizeLabel } from '@/lib/library/send-plan';
import type { LibrarySend, SendItem } from '@/lib/library/types';
import { bytesText, countText } from '@/lib/library/view';
import { libraryApi, thumbUrl } from './library-api';
import {
  cancelSend, pauseSend, retryPhoto, retrySend, SEND_UPLOADS, skipPhoto, useSender, type SenderState, type Working,
} from './sender';

const STAGE: Record<Working['stage'], string> = {
  reading: 'Reading the photo',
  drawing: 'Drawing the edit',
  uploading: 'Uploading',
};

/** The send this view is about: the one going, else the first waiting, else the newest. */
export function focusSend(sender: SenderState): LibrarySend | null {
  const mine = sender.sends.filter((s) => !sender.account || s.account === sender.account);
  return (
    mine.find((s) => s.id === sender.activeId) ??
    mine.find((s) => s.finishedAt == null) ??
    mine[mine.length - 1] ??
    null
  );
}

/** What the toolbar button says while a send is under way, or null when none is. */
export function sendingLabel(sender: SenderState): { text: string; tone: 'going' | 'waiting' | 'stopped' } | null {
  const send = focusSend(sender);
  if (!send || send.finishedAt != null) return null;
  if (send.problem) return { text: 'Send stopped', tone: 'stopped' };
  if (send.paused) return { text: 'Send paused', tone: 'waiting' };
  if (!sender.account) return { text: sender.offline ? 'Send waiting for a connection' : 'Send waiting for you to sign in', tone: 'waiting' };
  if (sender.offline || sender.activeId !== send.id) return { text: 'Send waiting for a connection', tone: 'waiting' };
  return { text: `Sending ${countText(send.sent + send.failed + send.skipped)} of ${countText(send.total)}`, tone: 'going' };
}

function describe(send: LibrarySend): string {
  const where = `${send.newAlbum ? 'New album' : 'Album'} in ${send.workspaceName ?? 'your workspace'}`;
  const sections = send.sections ? ` · sections by folder` : '';
  return `${where}${sections} · ${sizeLabel(send.longEdge)}, quality ${send.quality}`;
}

function minutesLeft(bytesLeft: number, perSecond: number | null): string | null {
  if (!perSecond || perSecond < 1) return null;
  const minutes = Math.round(bytesLeft / perSecond / 60);
  if (minutes < 1) return 'Less than a minute left';
  return `About ${minutes < 90 ? `${minutes} minute${minutes === 1 ? '' : 's'}` : `${Math.round(minutes / 60)} hours`} left at ${bytesText(perSecond)}/s`;
}

function Bar({ value, tone = 'accent', height = 'h-1' }: { value: number; tone?: 'accent' | 'muted' | 'good'; height?: string }) {
  const colour = tone === 'good' ? 'bg-[#6FB38A]' : tone === 'muted' ? 'bg-[#8A7F78]' : 'bg-[#E09A6A]';
  return (
    <span className={cn('block w-full overflow-hidden rounded-full bg-[#3A3431]', height)} aria-hidden>
      <span className={cn('block h-full', colour)} style={{ width: `${Math.round(Math.min(1, Math.max(0, value)) * 100)}%` }} />
    </span>
  );
}

function Thumb({ item }: { item: Pick<SendItem, 'photoId' | 'v' | 'et' | 'thumb'> }) {
  return item.thumb ? (
    <img src={thumbUrl({ id: item.photoId, v: item.v, et: item.et })} alt="" className="h-8 w-12 rounded-[3px] object-cover" />
  ) : (
    <span className="block h-8 w-12 rounded-[3px] bg-[#2A2A2A]" />
  );
}

export function SendingView({ onBack, onSendMore }: { onBack: () => void; onSendMore: () => void }) {
  const sender = useSender();
  // Another send, opened from the list below; otherwise the one going.
  const [openedId, setOpenedId] = useState<number | null>(null);
  const send = sender.sends.find((s) => s.id === openedId && (!sender.account || s.account === sender.account)) ?? focusSend(sender);
  const [failed, setFailed] = useState<SendItem[]>([]);
  const [recent, setRecent] = useState<SendItem[]>([]);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [busy, setBusy] = useState(false);

  // The lists follow the counts: a photo sent or set aside reads them again.
  const sendId = send?.id ?? null;
  const sentCount = send?.sent ?? 0;
  const failedCount = send?.failed ?? 0;
  useEffect(() => {
    if (sendId == null) return;
    let live = true;
    Promise.all([libraryApi.sendItems(sendId, 'failed', 200), libraryApi.sendItems(sendId, 'sent', 8)]).then(
      ([f, s]) => {
        if (!live) return;
        setFailed(f);
        setRecent(s);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [sendId, sentCount, failedCount]);

  const act = async (work: () => Promise<void>) => {
    setBusy(true);
    try {
      await work();
    } finally {
      setBusy(false);
    }
  };

  const others = sender.sends.filter((s) => s.id !== send?.id && (!sender.account || s.account === sender.account));

  if (!send) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-[13px] text-[#C9C5BF]">
        <CloudUpload size={28} className="text-[#A19D97]" aria-hidden />
        <p>Nothing is being sent.</p>
        <div className="flex gap-2">
          <QuietButton onClick={onBack}><ArrowLeft size={14} aria-hidden />Back to the photos</QuietButton>
          <QuietButton onClick={onSendMore}><CloudUpload size={14} aria-hidden />Send to Virgo</QuietButton>
        </div>
      </div>
    );
  }

  const done = send.sent + send.failed + send.skipped;
  const working = send.id === sender.activeId ? sender.working : [];
  const onTheirWay = working.length;
  const toGo = Math.max(0, send.waiting - onTheirWay);
  // The whole send's size, guessed from what has gone so far.
  const expected = send.sent > 0 ? (send.bytes / send.sent) * (send.total - send.skipped - send.failed) : null;
  const left = minutesLeft(expected != null ? Math.max(0, expected - send.bytes) : 0, send.id === sender.activeId ? sender.bytesPerSecond : null);
  const waitingForNet = send.finishedAt == null && !send.problem && !send.paused && (sender.offline || !sender.account);
  const finished = send.finishedAt != null;

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto px-7 py-5 text-[13px] text-[#ECEAE7]">
      <div className="flex flex-wrap items-start gap-2.5">
        <button type="button" aria-label="Back to the photos" onClick={onBack} className={cn('mt-0.5 grid size-7 place-items-center rounded-[7px] text-[#C9C5BF] hover:bg-[#2A2A2A]', FOCUS)}>
          <ArrowLeft size={16} />
        </button>
        <div className="flex min-w-[16rem] flex-1 flex-col gap-1">
          <h2 className="line-clamp-2 break-words text-lg font-semibold">{finished ? `Sent to ${send.albumName}` : `Sending to ${send.albumName}`}</h2>
          <span className="text-[#A19D97]">{describe(send)}</span>
        </div>
        {!finished && (
          <QuietButton disabled={busy} onClick={() => void act(() => pauseSend(send.id, !send.paused))}>
            {send.paused ? <Play size={14} aria-hidden /> : <Pause size={14} aria-hidden />}
            {send.paused ? 'Carry on' : 'Pause'}
          </QuietButton>
        )}
        {send.albumId && (
          <Link href={`/albums/${encodeURIComponent(send.albumId)}`} className={cn('inline-flex h-7 items-center gap-1.5 rounded-[7px] px-2.5 font-semibold text-[#C9C5BF] hover:bg-[#2A2A2A]', FOCUS)}>
            <ExternalLink size={14} aria-hidden />Open the album
          </Link>
        )}
        <QuietButton onClick={onSendMore}><Plus size={14} aria-hidden />Send more</QuietButton>
      </div>

      {send.problem && (
        <div role="alert" className="mt-4 flex items-start gap-2.5 rounded-lg bg-[rgba(217,83,79,.12)] px-3 py-2.5">
          <AlertTriangle size={15} className="mt-px shrink-0 text-[#F08A72]" aria-hidden />
          <span className="flex-1 leading-5 text-[#ECEAE7]">{send.problem}</span>
          <QuietButton disabled={busy} onClick={() => void act(() => retrySend(send.id))}>Try again</QuietButton>
        </div>
      )}
      {waitingForNet && (
        <div className="mt-4 flex items-center gap-2.5 rounded-lg bg-[#2A2A2A] px-3 py-2.5">
          <Clock size={15} className="shrink-0 text-[#E09A6A]" aria-hidden />
          <span className="leading-5">
            {sender.account || sender.offline ? 'Waiting for a connection. It carries on by itself when you’re back online.' : 'Waiting for you to sign in to Virgo as the account that started it.'}
          </span>
        </div>
      )}

      <div className="mt-4">
        <Bar value={send.total ? done / send.total : 0} tone={finished ? 'good' : 'accent'} height="h-2" />
      </div>
      <div className="mt-2.5 flex flex-wrap gap-x-6 gap-y-1 text-xs tabular-nums text-[#A19D97]">
        <span><b className="text-[#ECEAE7]">{countText(send.sent)}</b> sent</span>
        {!finished && <span><b className="text-[#ECEAE7]">{countText(onTheirWay)}</b> on their way</span>}
        {!finished && <span><b className="text-[#ECEAE7]">{countText(toGo)}</b> to go</span>}
        {send.failed > 0 && <span><b className="text-[#F08A72]">{countText(send.failed)}</b> couldn’t be sent</span>}
        {send.skipped > 0 && <span><b className="text-[#ECEAE7]">{countText(send.skipped)}</b> skipped</span>}
        {send.bytes > 0 && <span>{bytesText(send.bytes)}{expected != null && !finished ? ` of about ${bytesText(expected)}` : ''}</span>}
        {left && !finished && <span>{left}</span>}
      </div>

      <div className="mt-3 flex flex-col border-t border-[#303030] pt-2">
        {working.map((w) => (
          <div key={w.photoId} className="grid min-h-10 grid-cols-[48px_1fr_80px] items-center gap-2.5">
            <span className="block h-8 w-12 rounded-[3px] bg-[#2A2A2A]" />
            <span className="flex min-w-0 flex-col gap-1">
              <span className="flex gap-2"><span className="truncate font-semibold">{w.name}</span><span className="shrink-0 text-xs text-[#A19D97]">{STAGE[w.stage]}</span></span>
              <Bar value={w.stage === 'uploading' ? w.progress : 0.15} tone={w.stage === 'uploading' ? 'accent' : 'muted'} />
            </span>
            <span className="text-right text-xs tabular-nums text-[#A19D97]">{w.stage === 'uploading' ? `${Math.round(w.progress * 100)}%` : ''}</span>
          </div>
        ))}
        {failed.map((item) => (
          <div key={item.photoId} className="grid min-h-10 grid-cols-[48px_1fr_auto] items-center gap-2.5">
            <span className="opacity-50"><Thumb item={item} /></span>
            <span className="flex min-w-0 flex-col">
              <span className="truncate font-semibold">{item.name}</span>
              <span className="text-xs leading-4 text-[#F08A72]">{item.error ?? 'It couldn’t be sent.'}</span>
            </span>
            <span className="flex gap-1.5">
              <QuietButton disabled={busy} onClick={() => void act(() => retryPhoto(item))}>Try again</QuietButton>
              <QuietButton disabled={busy} onClick={() => void act(() => skipPhoto(item))}>Skip</QuietButton>
            </span>
          </div>
        ))}
        {recent.map((item) => (
          <div key={item.photoId} className="grid min-h-10 grid-cols-[48px_1fr_80px] items-center gap-2.5">
            <Thumb item={item} />
            <span className="flex min-w-0 flex-col gap-1">
              <span className="flex gap-2"><span className="truncate font-semibold">{item.name}</span><span className="shrink-0 text-xs text-[#A19D97]">{item.section ? `In ${item.section}` : 'In the album'}</span></span>
              <Bar value={1} tone="good" />
            </span>
            <span className="text-right text-xs text-[#A19D97]">Sent</span>
          </div>
        ))}
      </div>

      {!finished && (
        <p className="mt-3 max-w-[640px] text-xs leading-[17px] text-[#A19D97]">
          {SEND_UPLOADS} at a time on this computer. Quit Virgo or lose the connection and it carries on from photo {countText(done + 1)} next time. Photos you edit while this runs are sent with their newest edits.
        </p>
      )}

      <div className="mt-4 flex items-center gap-2">
        {confirmCancel ? (
          <>
            <span className="text-[#C9C5BF]">Stop this send? {send.sent === 0 ? 'Nothing has gone yet.' : send.sent === 1 ? 'The one already sent stays in the album.' : `The ${countText(send.sent)} already sent stay in the album.`}</span>
            <QuietButton disabled={busy} onClick={() => void act(async () => { await cancelSend(send.id); setConfirmCancel(false); })}>Stop it</QuietButton>
            <QuietButton onClick={() => setConfirmCancel(false)}>Keep sending</QuietButton>
          </>
        ) : finished ? (
          <QuietButton disabled={busy} onClick={() => void act(() => cancelSend(send.id))}><X size={14} aria-hidden />Clear from the list</QuietButton>
        ) : (
          <QuietButton onClick={() => setConfirmCancel(true)}><X size={14} aria-hidden />Cancel the send</QuietButton>
        )}
      </div>

      {others.length > 0 && (
        <div className="mt-6 flex flex-col gap-1 border-t border-[#303030] pt-3">
          <h3 className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#A19D97]">Other sends</h3>
          {others.map((s) => (
            <div key={s.id} className="flex min-h-8 items-center gap-2.5">
              <button type="button" onClick={() => { setOpenedId(s.id); setConfirmCancel(false); }} className={cn('flex-1 truncate rounded-[6px] text-left hover:underline', FOCUS)}>
                {s.albumName}
              </button>
              <span className="text-xs tabular-nums text-[#A19D97]">
                {s.finishedAt != null ? `Sent ${countText(s.sent)}${s.failed ? ` · ${countText(s.failed)} couldn’t be sent` : ''}` : s.problem ? 'Stopped' : s.paused ? 'Paused' : `Waiting · ${countText(s.waiting)} to go`}
              </span>
              {s.finishedAt != null && (
                <button type="button" aria-label={`Clear ${s.albumName} from the list`} onClick={() => void act(() => cancelSend(s.id))} className={cn('grid size-6 place-items-center rounded-[6px] text-[#A19D97] hover:bg-[#2A2A2A]', FOCUS)}>
                  <X size={13} />
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
