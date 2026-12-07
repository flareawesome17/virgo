'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Check, Download, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import type { StoredFile } from '@/api';
import { IS_DESKTOP, downloadHref } from '@/lib/desktop';
import { markSavedToDevice, useSavedToDevice } from '@/lib/saved-to-device';
import { cn } from '@/lib/utils';

/**
 * Save for one file: Saving… with how far it has got, then Saved — and
 * Saved from then on, on this device, for a file it has saved before.
 *
 * It was a bare link. Nothing moved while a 20 MB original came down, nothing
 * said it had arrived, and a link signed an hour earlier answered with the
 * storage's "expired" page — which, being a link, replaced the whole app. In
 * the desktop app that page had no way back at all.
 *
 * In a browser the original is fetched here, so the button can count it in
 * and knows when it is complete, then handed over under its own name. When
 * the storage will not let the page read it (CORS) the browser downloads it
 * the old way, inside a hidden frame, so even an error page lands out of
 * sight. The desktop app saves through its shell, which reports the end.
 */

export type Phase = { name: 'idle' } | { name: 'saving'; percent: number | null } | { name: 'done' };

/** Past this a file is not held in memory to count it in; films mostly. */
const FETCH_LIMIT_BYTES = 1024 * 1024 * 1024;
/** How long the shell is given to say a download has finished. */
const DESKTOP_TIMEOUT_MS = 10 * 60 * 1000;
/** How long the tick stays animated before it settles as plain Saved. */
const DONE_MS = 2400;
const DOWNLOAD_FINISHED = 'virgo:download-finished';

/** The storage refused the page a read once; it will again. */
let readBlocked = false;

/**
 * Whether a signed link has run out, from its own `X-Amz-Date` and
 * `X-Amz-Expires` — with a minute in hand for the request to arrive.
 */
function expired(url: string): boolean {
  try {
    const params = new URL(url).searchParams;
    const date = params.get('X-Amz-Date');
    const seconds = Number(params.get('X-Amz-Expires'));
    if (!date || !seconds) return false;
    const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(date);
    if (!m) return false;
    const signed = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
    return Date.now() > signed + seconds * 1000 - 60_000;
  } catch {
    return false;
  }
}

class HttpError extends Error {
  constructor(readonly status: number) {
    super(`HTTP ${status}`);
  }
}

async function fetchWithProgress(url: string, expected: number, onPercent: (percent: number) => void): Promise<Blob> {
  const response = await fetch(url, { credentials: 'omit' });
  if (!response.ok) throw new HttpError(response.status);
  const total = Number(response.headers.get('content-length')) || expected;
  if (!response.body || !total) return response.blob();
  const reader = response.body.getReader();
  const chunks: BlobPart[] = [];
  let received = 0;
  let last = -1;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.byteLength;
    const percent = Math.min(99, Math.floor((received / total) * 100));
    if (percent !== last) {
      last = percent;
      onPercent(percent);
    }
  }
  return new Blob(chunks, { type: response.headers.get('content-type') ?? undefined });
}

function handOver(blob: Blob, name: string): void {
  const href = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = href;
  link.download = name;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Long enough for the browser to have taken the bytes.
  window.setTimeout(() => URL.revokeObjectURL(href), 60_000);
}

/** The browser's own download, in a frame nobody sees. */
function downloadInFrame(url: string): void {
  const frame = document.createElement('iframe');
  frame.style.display = 'none';
  frame.src = url;
  document.body.appendChild(frame);
  window.setTimeout(() => frame.remove(), 60_000);
}

/** The shell never said the download ended. It may yet; nothing here knows. */
class DesktopSaveUnconfirmed extends Error {
  constructor() {
    super('The desktop app did not say the download ended.');
  }
}

/** Numbers this page's desktop saves, so each can tell its own end apart. */
let desktopSaves = 0;

/**
 * The desktop shell's download, resolved with whether it arrived; rejected
 * with DesktopSaveUnconfirmed when the shell has said nothing for ten minutes.
 *
 * Each save is tagged, and the shell names the tag when that download ends.
 * Every save used to take the first end it heard, so two at once — or a save
 * beside a zip — finished on each other's events: one said Saved while its
 * file was still coming, and the other waited out the ten minutes and quietly
 * went back to Save. An end with no `id` at all comes from a shell that does
 * not tag, and is taken as before.
 */
function desktopDownload(url: string): Promise<boolean> {
  desktopSaves += 1;
  const id = `save-${Date.now().toString(36)}-${desktopSaves}`;
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      stop();
      reject(new DesktopSaveUnconfirmed());
    }, DESKTOP_TIMEOUT_MS);
    const onFinished = (event: Event) => {
      const detail = (event as CustomEvent<{ ok?: boolean; id?: string | null } | undefined>).detail;
      if (detail && 'id' in detail && detail.id !== id) return;
      stop();
      resolve(!!detail?.ok);
    };
    function stop() {
      window.clearTimeout(timer);
      window.removeEventListener(DOWNLOAD_FINISHED, onFinished);
    }
    window.addEventListener(DOWNLOAD_FINISHED, onFinished);
    const link = document.createElement('a');
    link.href = downloadHref(url, id);
    document.body.appendChild(link);
    link.click();
    link.remove();
  });
}

/** What a failed save says, under "Could not save …". */
function failureDescription(error: unknown): string {
  if (error instanceof DesktopSaveUnconfirmed) {
    return 'The app never heard that it finished. Look in your Downloads folder, or try again.';
  }
  return 'Check your connection and try again.';
}

/**
 * Saves one thing to this device and says how it is going.
 *
 * `recordKey` is what this device remembers it by; `run` is handed a way to
 * the signed link (an album file carries one, a chat photo asks for one) and
 * resolves once the save has finished or failed. Failures are said here.
 */
export function useDeviceSave(recordKey: string) {
  const saved = useSavedToDevice(recordKey);
  const [phase, setPhase] = useState<Phase>({ name: 'idle' });
  const mounted = useRef(true);
  const busy = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const [shownKey, setShownKey] = useState(recordKey);
  if (shownKey !== recordKey) {
    setShownKey(recordKey);
    setPhase({ name: 'idle' });
  }

  const update = useCallback((next: Phase) => {
    if (mounted.current) setPhase(next);
  }, []);

  const run = useCallback(
    async (link: () => Promise<string | null>, name: string, sizeBytes: number, what = 'it') => {
      if (busy.current) return;
      busy.current = true;
      update({ name: 'saving', percent: null });
      try {
        const url = await link();
        if (!url) throw new Error('no link');
        if (!(await saveToDevice(url, name, sizeBytes, (percent) => update({ name: 'saving', percent })))) {
          update({ name: 'idle' });
          return;
        }
        markSavedToDevice(recordKey);
        update({ name: 'done' });
        window.setTimeout(() => update({ name: 'idle' }), DONE_MS);
      } catch (error) {
        update({ name: 'idle' });
        toast.error(`Could not save ${what}`, { description: failureDescription(error) });
      } finally {
        busy.current = false;
      }
    },
    [recordKey, update],
  );

  return { phase, saved, run };
}

/**
 * The file at a signed `url`, onto this device as `name`. Resolves true once
 * it is there, false when the desktop shell gave up on it; throws on failure.
 */
async function saveToDevice(url: string, name: string, sizeBytes: number, onPercent: (percent: number) => void): Promise<boolean> {
  if (IS_DESKTOP) return desktopDownload(url);
  if (!readBlocked && sizeBytes <= FETCH_LIMIT_BYTES) {
    try {
      handOver(await fetchWithProgress(url, sizeBytes, onPercent), name);
      return true;
    } catch (error) {
      if (error instanceof HttpError) throw error;
      if (typeof navigator !== 'undefined' && !navigator.onLine) throw error;
      // Not readable from the page: the browser downloads it itself.
      readBlocked = true;
    }
  }
  downloadInFrame(url);
  return true;
}

export function useSaveFile(file: StoredFile) {
  const queryClient = useQueryClient();
  const saved = useSavedToDevice(file.key);
  const [phase, setPhase] = useState<Phase>({ name: 'idle' });
  const mounted = useRef(true);
  const busy = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // A different file in the same button starts from its own state.
  const [shownKey, setShownKey] = useState(file.key);
  if (shownKey !== file.key) {
    setShownKey(file.key);
    setPhase({ name: 'idle' });
  }

  const update = useCallback((next: Phase) => {
    if (mounted.current) setPhase(next);
  }, []);

  const save = useCallback(async () => {
    const url = file.downloadUrl;
    if (!url || busy.current) return;
    if (expired(url)) {
      // Fresh links come with the list; the next press uses them.
      void queryClient.invalidateQueries({ queryKey: ['storage', 'files'] });
      toast('That link had expired', { description: 'It has been refreshed. Press Save again.' });
      return;
    }
    busy.current = true;
    const key = file.key;
    update({ name: 'saving', percent: null });
    try {
      if (!(await saveToDevice(url, file.originalName, file.sizeBytes, (percent) => update({ name: 'saving', percent })))) {
        update({ name: 'idle' });
        return;
      }
      markSavedToDevice(key);
      update({ name: 'done' });
      window.setTimeout(() => update({ name: 'idle' }), DONE_MS);
    } catch (error) {
      update({ name: 'idle' });
      if (error instanceof HttpError && (error.status === 401 || error.status === 403)) {
        void queryClient.invalidateQueries({ queryKey: ['storage', 'files'] });
        toast.error('Could not save', { description: 'The link had expired and has been refreshed. Try again.' });
      } else {
        toast.error('Could not save', { description: failureDescription(error) });
      }
    } finally {
      busy.current = false;
    }
  }, [file.downloadUrl, file.key, file.originalName, file.sizeBytes, queryClient, update]);

  return { phase, saved, save };
}

function label(phase: Phase, saved: boolean): string {
  if (phase.name === 'saving') return phase.percent === null ? 'Saving…' : `Saving… ${phase.percent}%`;
  if (phase.name === 'done' || saved) return 'Saved';
  return 'Save';
}

/**
 * The Save button. `compact` is the icon alone, for a row or a player's
 * controls; its words are in the tooltip and for a screen reader.
 */
export function SaveButton({ file, compact = false, className, iconSize = 16 }: {
  file: StoredFile;
  compact?: boolean;
  className?: string;
  iconSize?: number;
}) {
  const { phase, saved, save } = useSaveFile(file);
  if (!file.capabilities.download || !file.downloadUrl) return null;
  const text = label(phase, saved);
  const savedLook = phase.name === 'done' || (saved && phase.name === 'idle');
  const title =
    phase.name === 'saving'
      ? text
      : savedLook
        ? 'Saved to this device. Press to save it again.'
        : 'Save the original to this device';
  return (
    <button
      type="button"
      onClick={() => void save()}
      aria-busy={phase.name === 'saving'}
      aria-label={compact ? `${text}: ${file.originalName}` : undefined}
      title={title}
      className={cn(className, phase.name === 'saving' && 'cursor-progress')}
    >
      <SaveState phase={phase} saved={saved} name={file.originalName} compact={compact} iconSize={iconSize} />
    </button>
  );
}

/** What a Save button shows: its glyph, its word, and the announcement. */
export function SaveState({ phase, saved, name, compact = false, iconSize = 16, iconClassName }: {
  phase: Phase;
  saved: boolean;
  name: string;
  compact?: boolean;
  iconSize?: number;
  iconClassName?: string;
}) {
  const savedLook = phase.name === 'done' || (saved && phase.name === 'idle');
  return (
    <>
      {phase.name === 'saving' ? (
        <Loader2 size={iconSize} aria-hidden className={cn('animate-spin', iconClassName)} />
      ) : savedLook ? (
        <Check
          size={iconSize}
          aria-hidden
          className={cn('text-emerald-600 dark:text-emerald-400', iconClassName, phase.name === 'done' && 'animate-in zoom-in-50 duration-300')}
        />
      ) : (
        <Download size={iconSize} aria-hidden className={iconClassName} />
      )}
      {!compact && <span className="tabular-nums">{label(phase, saved)}</span>}
      <span aria-live="polite" className="sr-only">
        {phase.name === 'done' ? `${name} saved` : ''}
      </span>
    </>
  );
}
