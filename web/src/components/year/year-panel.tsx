'use client';

import { useMemo, useRef, useState, type ComponentProps, type KeyboardEvent } from 'react';
import { useRouter } from 'next/navigation';
import { X } from 'lucide-react';
import { Dialog as DialogPrimitive } from 'radix-ui';
import { toast } from 'sonner';
import { YEAR_PICKS, type YearPhoto, type YearWrap } from '@/api';
import { Dialog, DialogClose, DialogOverlay, DialogPortal } from '@/components/ui/dialog';
import { useShareYear } from '@/hooks/useYearWrap';
import { IS_DESKTOP } from '@/lib/desktop';
import { DEFAULT_CAPTION, yearScenes } from '@/lib/year-wrap';
import { cn } from '@/lib/utils';
import { YearPhotoPicker } from './year-photo-picker';
import { useYearPlayer, YearPlayer } from './year-player';
import { YearShare } from './year-share';

/** How it was opened: to watch, or straight to sharing with the clip waiting. */
export type YearPanelStart = 'watch' | 'share';

/**
 * The clip in a panel over Home: the player on the left, and beside it
 * everything there is to do with it, so nothing hides behind another screen.
 *
 * The photographs chosen and the words typed are kept here rather than in the
 * dialog's contents, which go when it closes: Escape by mistake must not cost
 * somebody their caption.
 */
export function YearPanel({
  wrap,
  name,
  start,
  onClose,
  onClosed,
  onWatched,
}: {
  wrap: YearWrap;
  /** Their first name, or nothing. */
  name: string;
  /** Null when the panel is closed. */
  start: YearPanelStart | null;
  onClose: () => void;
  /** It has gone, and the keyboard needs somewhere to be. */
  onClosed: () => void;
  onWatched: () => void;
}) {
  const [pickedKeys, setPickedKeys] = useState<string[] | null>(null);
  const [caption, setCaption] = useState(DEFAULT_CAPTION);
  // The last way it was opened, still true while it fades out.
  const [shownStart, setShownStart] = useState<YearPanelStart>('watch');
  if (start && start !== shownStart) setShownStart(start);

  const router = useRouter();
  const share = useShareYear();

  const picked = useMemo(() => {
    const chosen = (pickedKeys ?? []).flatMap((key) => wrap.choices.find((photo) => photo.fileKey === key) ?? []);
    return chosen.length > 0 ? chosen : wrap.choices.slice(0, YEAR_PICKS);
  }, [pickedKeys, wrap.choices]);

  // Asked for here rather than in the dialog's contents: closing the panel
  // while it is on its way must still end in the news that it was shared, and
  // must not leave a second Share to press meanwhile.
  const onShare = () => {
    if (share.isPending) return;
    share
      .mutateAsync({ fileKeys: picked.map((photo) => photo.fileKey), caption: caption.trim() || undefined })
      .then(() => {
        toast.success('Your 2026 is on the feed', {
          action: { label: 'See the feed', onClick: () => router.push('/feed') },
        });
        onWatched();
        onClose();
      })
      // Said in the panel, above the button, with Try again on it.
      .catch(() => {});
  };

  const close = () => {
    onClose();
    // An old failure is not news the next time it is opened.
    if (!share.isPending) share.reset();
  };

  return (
    <Dialog open={start !== null} onOpenChange={(open) => !open && close()}>
      <DialogPortal>
        <DialogOverlay className={cn('bg-[rgba(30,27,24,0.62)]', IS_DESKTOP && 'top-10')} />
        <PanelContent
          wrap={wrap}
          name={name}
          start={shownStart}
          picked={picked}
          onPick={setPickedKeys}
          caption={caption}
          onCaption={setCaption}
          sharing={share.isPending}
          shareError={share.error}
          onShare={onShare}
          onClosed={onClosed}
          onWatched={onWatched}
        />
      </DialogPortal>
    </Dialog>
  );
}

function PanelContent({
  wrap,
  name,
  start,
  picked,
  onPick,
  caption,
  onCaption,
  sharing,
  shareError,
  onShare,
  onClosed,
  onWatched,
  ...rest
}: {
  wrap: YearWrap;
  name: string;
  start: YearPanelStart;
  picked: YearPhoto[];
  onPick: (fileKeys: string[]) => void;
  caption: string;
  onCaption: (caption: string) => void;
  sharing: boolean;
  shareError: unknown;
  onShare: () => void;
  onClosed: () => void;
  onWatched: () => void;
  // `rest` is the portal's: it finds the panel by it to let it fade out.
} & Omit<ComponentProps<typeof DialogPrimitive.Content>, 'children' | 'onKeyDown'>) {
  const [picking, setPicking] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const shareButton = useRef<HTMLButtonElement>(null);
  const scenes = useMemo(() => yearScenes(wrap, name, picked), [wrap, name, picked]);
  const player = useYearPlayer({ count: scenes.length, autoplay: start === 'watch', held: picking, onEnd: onWatched });

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (picking || event.altKey || event.ctrlKey || event.metaKey) return;
    if (target.closest('textarea, input, [contenteditable]')) return;
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault();
      player.go(player.index + (event.key === 'ArrowRight' ? 1 : -1));
    } else if (event.key === ' ' && !target.closest('button, a')) {
      event.preventDefault();
      player.toggle();
    }
  };

  const showPicker = (show: boolean) => {
    setPicking(show);
    scroller.current?.scrollTo({ top: 0 });
  };

  return (
    <DialogPrimitive.Content
      {...rest}
      // The desktop's title bar stays above this and keeps working, which is
      // how the window is moved and closed (see desktop-title-bar.tsx).
      data-under-title-bar={IS_DESKTOP ? '' : undefined}
      onInteractOutside={(event) => {
        if ((event.target as HTMLElement | null)?.closest?.('[data-tauri-drag-region]')) event.preventDefault();
      }}
      onOpenAutoFocus={(event) => {
        // On the panel itself, not its first button, so Space plays and pauses.
        event.preventDefault();
        if (start === 'share') shareButton.current?.focus();
        else (event.currentTarget as HTMLElement | null)?.focus();
      }}
      onCloseAutoFocus={(event) => {
        // The button that opened it may have gone: a watched card is a slim row.
        event.preventDefault();
        onClosed();
      }}
      onKeyDown={onKeyDown}
      className={cn(
        'fixed inset-x-0 bottom-0 z-50 mx-auto flex flex-col overflow-hidden bg-popover text-popover-foreground ring-1 ring-foreground/10 outline-none duration-150',
        'data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0 motion-reduce:animate-none',
        IS_DESKTOP ? 'top-10 [--title-bar:40px]' : 'top-0 [--title-bar:0px]',
        // A browser window on a phone gets the whole screen; a wider one a
        // sheet with a scrolling column; from 900px the two halves side by side.
        // In rem, as `sm` is: Tailwind cannot put px and rem breakpoints in order.
        '[--clip-h:min(640px,72dvh)] sm:my-auto sm:h-fit sm:max-h-[calc(100dvh-var(--title-bar)-2rem)] sm:max-w-[560px] sm:rounded-[22px]',
        'min-[56.25rem]:h-[min(780px,calc(100dvh-var(--title-bar)-2rem))] min-[56.25rem]:max-w-[min(980px,calc(100vw-3rem))] min-[56.25rem]:[--clip-h:calc(min(780px,100dvh-var(--title-bar)-2rem)-2rem)]',
      )}
    >
      <div
        ref={scroller}
        className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto overscroll-contain p-4 min-[56.25rem]:flex-row min-[56.25rem]:gap-9 min-[56.25rem]:overflow-hidden"
      >
        <YearPlayer
          scenes={scenes}
          player={player}
          className={cn(
            'mx-auto h-(--clip-h) w-[calc(var(--clip-h)*390/844)] min-[56.25rem]:mx-0',
            // On one column the photographs take the top of the panel.
            picking && 'max-[56.24rem]:hidden',
          )}
        />
        {picking ? (
          <YearPhotoPicker
            choices={wrap.choices}
            picked={picked}
            onDone={(fileKeys) => {
              onPick(fileKeys);
              showPicker(false);
            }}
            onBack={() => showPicker(false)}
          />
        ) : (
          <YearShare
            name={name}
            picked={picked}
            canChange={wrap.choices.length > 1}
            onChange={() => showPicker(true)}
            caption={caption}
            onCaption={onCaption}
            sharing={sharing}
            shareError={shareError}
            onShare={onShare}
            shareButton={shareButton}
          />
        )}
      </div>
      <DialogClose asChild>
        <button
          type="button"
          aria-label="Close"
          className="absolute right-2 top-2 grid size-11 place-items-center rounded-full bg-popover/80 text-secondary-foreground outline-none transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 min-[56.25rem]:right-4 min-[56.25rem]:top-4"
        >
          <X className="size-6" />
        </button>
      </DialogClose>
    </DialogPrimitive.Content>
  );
}
