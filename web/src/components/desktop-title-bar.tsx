'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import Image from 'next/image';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { toast } from 'sonner';
import { useHydrated } from '@/lib/hydration';

/**
 * The desktop app's own title bar.
 *
 * Windows draws one and it looks like a browser frame around a web page, which
 * is the tell that gives the whole thing away. The desktop build turns
 * decorations off there and this replaces them.
 *
 * macOS keeps its native controls. `titleBarStyle: "Overlay"` already floats
 * the traffic lights over the app, and hand-drawn ones would be worse: people
 * know exactly how those behave — the hover glyphs, green for fullscreen,
 * option-click to zoom — and an approximation reads as wrong immediately. So
 * this renders only the draggable strip there and lets macOS own the buttons.
 *
 * Nothing here runs on the web: `NEXT_PUBLIC_VIRGO_DESKTOP` is set only by
 * `desktop/scripts/stage-web.mjs`.
 */

const IS_DESKTOP = process.env.NEXT_PUBLIC_VIRGO_DESKTOP === '1';
const IS_WINDOWS = process.env.NEXT_PUBLIC_DESKTOP_OS === 'windows';

/**
 * The slice of Tauri's window API this needs.
 *
 * Declared rather than imported: `@tauri-apps/api` is a dependency of the
 * desktop shell, not of the web app, and adding it to `web/` would ship it to
 * every browser to call four methods that only exist inside the app. The
 * global is there because the shell sets `withGlobalTauri`.
 */
interface TauriWindow {
  minimize(): Promise<void>;
  toggleMaximize(): Promise<void>;
  close(): Promise<void>;
  isMaximized(): Promise<boolean>;
  onResized(handler: () => void): Promise<() => void>;
}

interface TauriGlobal {
  window?: { getCurrentWindow?: () => TauriWindow };
}

function currentWindow(): TauriWindow | null {
  if (typeof window === 'undefined') return null;
  const tauri = (window as unknown as { __TAURI__?: TauriGlobal }).__TAURI__;
  return tauri?.window?.getCurrentWindow?.() ?? null;
}

/**
 * Windows' own glyphs, at the sizes it draws them.
 *
 * 10px strokes on a 46x32 button is what every other application on the system
 * looks like, and matching it is the entire point — a title bar that is nearly
 * right is more noticeable than one that is obviously custom.
 */
function MinimiseGlyph() {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
      <path d="M0 5h10" stroke="currentColor" strokeWidth="1" fill="none" />
    </svg>
  );
}

function MaximiseGlyph({ maximised }: { maximised: boolean }) {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
      {maximised ? (
        <>
          <path d="M2.5 0.5h7v7h-2" stroke="currentColor" fill="none" strokeWidth="1" />
          <rect x="0.5" y="2.5" width="7" height="7" stroke="currentColor" fill="none" strokeWidth="1" />
        </>
      ) : (
        <rect x="0.5" y="0.5" width="9" height="9" stroke="currentColor" fill="none" strokeWidth="1" />
      )}
    </svg>
  );
}

function CloseGlyph() {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden>
      <path d="M0 0l10 10M10 0L0 10" stroke="currentColor" strokeWidth="1" fill="none" />
    </svg>
  );
}

export function DesktopTitleBar({
  embedded = false,
  frame = false,
  center,
}: {
  embedded?: boolean;
  /**
   * The signed-in window's bar: full width, in the window's dark frame, with
   * the mark, back and forward, and whatever `center` is in the middle. The
   * plain strip is still what the sign-in and error screens wear.
   */
  frame?: boolean;
  /** What sits in the middle of the framed bar: the jump-to field. */
  center?: ReactNode;
} = {}) {
  const [maximised, setMaximised] = useState(false);
  // The window is absent until the shell's IPC grant reaches the page, and
  // without it the buttons are not rendered at all — a dead close button is
  // worse than a window with no close button, because the second is obviously
  // a bug and the first looks like the app is hung. Never ready in the server
  // render, which has no window to ask.
  const hydrated = useHydrated();
  const ready = hydrated && currentWindow() !== null;

  useEffect(() => {
    if (!IS_DESKTOP) return;
    const win = currentWindow();
    if (!win) return;

    let unlisten: (() => void) | undefined;

    void win.isMaximized().then(setMaximised);
    void win.onResized(() => void win.isMaximized().then(setMaximised)).then(
      (off) => {
        unlisten = off;
      },
    );

    return () => unlisten?.();
  }, []);

  /**
   * Runs a window command and says so when it fails.
   *
   * These were fire-and-forget — `void win.minimize()` — which meant a rejected
   * promise went nowhere. Every button appeared to do nothing, with no error
   * anywhere, and the reason took three attempts to find because the failure
   * was invisible rather than because it was subtle.
   *
   * The buttons rendering was not evidence they worked, either: they were shown
   * once `getCurrentWindow()` returned an object, and that is a local
   * constructor which never touches IPC. It succeeds whether or not the app is
   * permitted to do anything with it.
   */
  const run = useCallback((action: keyof TauriWindow, label: string) => {
    const win = currentWindow();
    if (!win) {
      toast.error(`Cannot ${label}`, {
        description: 'The desktop bridge is unavailable.',
      });
      return;
    }
    void (win[action] as () => Promise<unknown>)().catch((error: unknown) => {
      toast.error(`Cannot ${label}`, {
        description: error instanceof Error ? error.message : String(error),
      });
    });
  }, []);

  // Alt+Left / Alt+Right, and the mouse's back and forward buttons, as in a
  // browser. Only the title bar's own buttons existed before.
  useEffect(() => {
    if (!IS_DESKTOP) return;
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        window.history.back();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        window.history.forward();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Ctrl + wheel, and a touchpad's pinch, which arrives as one, zoomed the
  // whole window, text and all, the way a browser zooms a page: the surest
  // sign that the app is a web page. Here it zooms photos only (the editor,
  // the viewer and the Loupe each catch it for their own), and nothing else.
  // Ctrl + and Ctrl − still size the whole app, for anyone who needs it larger.
  // Not passive, or the browser would not let it be stopped.
  useEffect(() => {
    if (!IS_DESKTOP) return;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey) e.preventDefault();
    };
    window.addEventListener('wheel', onWheel, { passive: false });
    return () => window.removeEventListener('wheel', onWheel);
  }, []);

  const minimise = useCallback(() => run('minimize', 'minimise'), [run]);
  const toggle = useCallback(() => run('toggleMaximize', 'resize'), [run]);
  const close = useCallback(() => run('close', 'close'), [run]);

  if (!IS_DESKTOP) return null;

  return (
    <div
      // What tells Tauri this strip drags the window. It works on the empty
      // space and on the mark, and not on the buttons, which stop the event.
      data-tauri-drag-region
      onDoubleClick={IS_WINDOWS ? toggle : undefined}
      className={
        // A dialog stops the page under it from being clicked. One that sits
        // below this strip and says so (data-under-title-bar) leaves it
        // working, or the window could not be moved or closed until the dialog
        // was. Not the field in the middle, which would open over the dialog.
        '[body:has([data-under-title-bar])_&]:pointer-events-auto ' +
        (frame
          ? // Drawn on the window's dark frame in either theme, so it takes
            // the dark palette's colours and has no ground or rule of its own.
            'dark flex h-10 shrink-0 select-none items-center text-foreground '
          : 'flex h-8 shrink-0 select-none items-center border-b bg-background ') +
        // macOS puts its traffic lights at the left, so the mark moves out of
        // their way rather than sitting underneath them.
        // Embedded: the sidebar runs the full height beside this strip, so the
        // traffic lights sit over the sidebar and only a narrow window (sidebar
        // hidden) needs to clear them.
        (embedded ? (IS_WINDOWS ? 'pl-2' : 'pl-20 lg:pl-2') : IS_WINDOWS ? 'pl-3' : 'pl-20')
      }
    >
      {!embedded && (
      <div data-tauri-drag-region className="flex items-center gap-2">
        <Image
          src="/logo.png"
          alt=""
          width={frame ? 18 : 14}
          height={frame ? 18 : 14}
          className={frame ? 'size-[18px] object-contain' : 'size-3.5 object-contain'}
          // Decorative: the window is already named in the taskbar and the
          // sidebar says Virgo underneath.
          aria-hidden
        />
        <span
          className={
            frame ? 'text-[13px] font-semibold text-foreground' : 'text-xs font-medium text-muted-foreground'
          }
        >
          Virgo
        </span>
      </div>
      )}

      {/* Back and forward for the whole app. The desktop window has no browser
          chrome, so without these a page with no back button of its own (an
          album, a settings page) was a dead end. */}
      <div className={embedded ? 'flex items-center' : 'ml-3 flex items-center'}>
        <button
          type="button"
          onClick={() => window.history.back()}
          aria-label="Back"
          title="Back (Alt+Left)"
          className="grid size-7 place-items-center rounded text-foreground/70 transition-colors hover:bg-foreground/10 hover:text-foreground"
        >
          <ArrowLeft className="size-4" />
        </button>
        <button
          type="button"
          onClick={() => window.history.forward()}
          aria-label="Forward"
          title="Forward (Alt+Right)"
          className="grid size-7 place-items-center rounded text-foreground/70 transition-colors hover:bg-foreground/10 hover:text-foreground"
        >
          <ArrowRight className="size-4" />
        </button>
      </div>

      {/* The middle still drags the window around whatever sits in it: the
          field stops the event, the space beside it does not. */}
      <div
        data-tauri-drag-region
        className="flex min-w-0 flex-1 justify-center px-3 [body:has([data-under-title-bar])_&>*]:pointer-events-none"
      >
        {center}
      </div>

      {IS_WINDOWS && ready && (
        <div className="flex h-full">
          <button
            type="button"
            onClick={minimise}
            aria-label="Minimise"
            className="grid h-full w-[46px] place-items-center text-foreground/70 transition-colors hover:bg-foreground/10 hover:text-foreground"
          >
            <MinimiseGlyph />
          </button>
          <button
            type="button"
            onClick={toggle}
            aria-label={maximised ? 'Restore' : 'Maximise'}
            className="grid h-full w-[46px] place-items-center text-foreground/70 transition-colors hover:bg-foreground/10 hover:text-foreground"
          >
            <MaximiseGlyph maximised={maximised} />
          </button>
          {/* The one control Windows colours on hover, and it is the same red
              everywhere on the system. */}
          <button
            type="button"
            onClick={close}
            aria-label="Close"
            className="grid h-full w-[46px] place-items-center text-foreground/70 transition-colors hover:bg-[#c42b1c] hover:text-white"
          >
            <CloseGlyph />
          </button>
        </div>
      )}
    </div>
  );
}
