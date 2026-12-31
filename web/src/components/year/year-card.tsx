'use client';

import { useCallback, useRef, useState, type ReactNode } from 'react';
import { Play, X } from 'lucide-react';
import { ApiError, type YearPhoto, type YearWrap } from '@/api';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/hooks/useAuth';
import { useYearWrap } from '@/hooks/useYearWrap';
import { firstName, hasClip, YEAR_COLOURS } from '@/lib/year-wrap';
import { cn } from '@/lib/utils';
import { SOFT_BUTTON } from './soft-button';
import { Confetti, GreetingArt, PrintedPhoto } from './year-art';
import { YearPanel, type YearPanelStart } from './year-panel';
import { useYearPhase, useYearSeen } from './year-seen';

/** The links to the photographs last twelve hours; past this, opening the clip asks for new ones. */
const LINKS_OLD_MS = 6 * 60 * 60 * 1000;

/**
 * "Your 2026" on Home (boards 377 and 378).
 *
 * Until midnight on this computer's clock: the year in review, for whoever has
 * photographs to make one from. From midnight: Happy New Year, for everybody.
 * Once the clip has been watched to its end it is one slim row, and the X puts
 * it away. Nothing at all while the server has no answer, or says it is over.
 *
 * `dense` is the desktop app's: slimmer, so the day under it stays in view.
 */
export function YearCard({ dense = false }: { dense?: boolean }) {
  const { profile } = useAuth();
  const userId = profile?.id ?? null;
  const { data: wrap, error, dataUpdatedAt, refetch } = useYearWrap(!!userId);
  const phase = useYearPhase();
  const { seen, mark } = useYearSeen(userId, phase);
  const [start, setStart] = useState<YearPanelStart | null>(null);
  const mainButton = useRef<HTMLButtonElement>(null);

  const onWatched = useCallback(() => mark('watched'), [mark]);
  const onClose = useCallback(() => setStart(null), []);
  const onClosed = useCallback(() => mainButton.current?.focus(), []);

  // Answered once and then "no longer": the season ended with the page open.
  const over = error instanceof ApiError && error.status === 404;
  if (!wrap || over || !phase || seen === undefined) return null;

  const name = firstName(profile?.displayName);
  const clip = hasClip(wrap);
  const open = (how: YearPanelStart) => {
    if (Date.now() - dataUpdatedAt > LINKS_OLD_MS) void refetch();
    setStart(how);
  };
  const hide = () => mark('hidden');

  let card: ReactNode = null;
  if (seen === 'watched' && clip) {
    card = <SlimRow photo={wrap.choices[0]} dense={dense} buttonRef={mainButton} onWatch={() => open('watch')} onHide={hide} />;
  } else if (seen !== 'hidden' && phase === 'new-year') {
    card = (
      <WideCard
        dense={dense}
        label="Happy New Year"
        title={name ? `Happy New Year, ${name}!` : 'Happy New Year!'}
        line="Thank you for being part of Virgo’s first year."
        onHide={hide}
        art={
          <>
            <GreetingArt height={158} className="@[620px]:hidden" />
            <GreetingArt height={dense ? 132 : 190} className="hidden @[620px]:block" />
          </>
        }
      >
        {clip && (
          <CardButton ref={mainButton} dense={dense} onClick={() => open('watch')}>
            See your 2026
          </CardButton>
        )}
      </WideCard>
    );
  } else if (seen !== 'hidden' && clip) {
    card = (
      <WideCard
        dense={dense}
        label="Your 2026"
        title={name ? `${name}, here’s your 2026` : 'Here’s your 2026'}
        line="Made from your photos. Only you can see it."
        onHide={hide}
        art={<PhotosArt wrap={wrap} onWatch={() => open('watch')} />}
      >
        <CardButton ref={mainButton} dense={dense} onClick={() => open('watch')}>
          Watch
        </CardButton>
        <CardButton dense={dense} onClick={() => open('share')} className={SOFT_BUTTON}>
          Share
        </CardButton>
      </WideCard>
    );
  }

  return (
    <>
      {card}
      {/* Beside the card, not in it: the card changes to a slim row while the
          clip's last scene is still on screen. */}
      {clip && (
        <YearPanel
          wrap={wrap}
          name={name}
          start={start}
          onClose={onClose}
          onClosed={onClosed}
          onWatched={onWatched}
        />
      )}
    </>
  );
}

/** Words left, picture right; on a narrow page the picture goes above the words. */
function WideCard({
  dense,
  label,
  title,
  line,
  art,
  onHide,
  children,
}: {
  dense: boolean;
  label: string;
  title: string;
  line: string;
  art: ReactNode;
  onHide: () => void;
  children?: ReactNode;
}) {
  return (
    <section
      aria-label={label}
      className="@container relative overflow-hidden rounded-[18px] border border-border/60 bg-card text-card-foreground"
    >
      <div className="flex flex-col-reverse @[620px]:flex-row">
        <div
          className={cn(
            'flex min-w-0 flex-col justify-center px-4 pb-4 pt-3.5 @[620px]:w-1/2',
            dense ? '@[620px]:h-[132px] @[620px]:px-[22px] @[620px]:py-0' : '@[620px]:h-[190px] @[620px]:px-8 @[620px]:py-0',
          )}
        >
          <h2
            className={cn(
              'line-clamp-2 text-balance text-[22px] font-extrabold leading-7 tracking-[-0.03em]',
              !dense && '@[900px]:text-[30px] @[900px]:leading-9',
            )}
          >
            {title}
          </h2>
          <p className={cn('mt-1 text-secondary-foreground', dense ? 'text-[13px] leading-[19px]' : 'text-[15px] leading-[22px] @[900px]:text-base')}>
            {line}
          </p>
          <div className={cn('flex gap-2 empty:hidden', dense ? 'mt-2.5' : 'mt-3.5')}>{children}</div>
        </div>
        <div className="min-w-0 @[620px]:w-1/2">{art}</div>
      </div>
      <HideButton onClick={onHide} className="absolute right-2 top-2 bg-card shadow-sm" />
    </section>
  );
}

function CardButton({ dense, className, ...props }: { dense: boolean } & React.ComponentProps<typeof Button>) {
  return (
    <Button
      className={cn('rounded-[10px] px-[18px] text-sm font-bold', dense ? 'h-8' : 'h-10', className)}
      {...props}
    />
  );
}

function HideButton({ onClick, className }: { onClick: () => void; className?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label="Hide this"
      title="Hide this"
      className={cn(
        // Drawn at 32 and pressed at 44.
        'grid size-8 shrink-0 place-items-center rounded-full text-secondary-foreground outline-none transition-colors after:absolute after:-inset-1.5 hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/60',
        className,
      )}
    >
      <X className="size-[17px]" />
    </button>
  );
}

/** Four of their photographs, printed and laid in a row, and the clip's play button. */
function PhotosArt({ wrap, onWatch }: { wrap: YearWrap; onWatch: () => void }) {
  const photos: YearPhoto[] = wrap.choices.slice(0, 4);
  // Fewer than four keep their size and sit in the middle.
  const first = 2 + ((4 - photos.length) * 24.5) / 2;
  const turns = [-6, 2.5, -3, 5];
  return (
    <div className="relative h-[164px] overflow-hidden @[620px]:h-full" style={{ background: YEAR_COLOURS.peach.ground }}>
      <Confetti on="card" />
      {photos.map((photo, i) => (
        <PrintedPhoto
          key={photo.fileKey}
          src={photo.thumbUrl}
          blur={photo.blurDataUrl}
          turn={turns[i]}
          border={7}
          style={{ left: `${first + i * 24.5}%`, top: i % 2 ? '10%' : '5%', width: '25%', height: '92%' }}
        />
      ))}
      {/* The same as Watch, for a mouse that goes to the play button; the
          keyboard and a screen reader already have Watch. */}
      <button type="button" tabIndex={-1} aria-hidden onClick={onWatch} className="group absolute inset-0 grid place-items-center">
        <span className="grid size-14 place-items-center rounded-full bg-action pl-1 text-action-foreground shadow-[0_0_0_4px_#fff] transition-colors group-hover:bg-[color-mix(in_oklab,var(--action),black_12%)]">
          <Play className="size-[22px] fill-current" />
        </span>
      </button>
    </div>
  );
}

/** Once it has been watched: there if they want it, and out of the way if not. */
function SlimRow({
  photo,
  dense,
  buttonRef,
  onWatch,
  onHide,
}: {
  photo: YearPhoto;
  dense: boolean;
  buttonRef: React.RefObject<HTMLButtonElement | null>;
  onWatch: () => void;
  onHide: () => void;
}) {
  return (
    <section
      aria-label="Your 2026"
      className={cn('flex items-center gap-3 rounded-2xl border border-border/60 bg-card pl-3 pr-2', dense ? 'h-12' : 'h-14')}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- display copies come from the media host, which next/image may not load */}
      <img
        src={photo.thumbUrl}
        alt=""
        className="size-8 shrink-0 rounded-md border-2 border-white object-cover shadow-[0_1px_4px_rgba(66,33,14,0.3)]"
      />
      <h2 className={cn('min-w-0 flex-1 truncate font-bold', dense ? 'text-[13px]' : 'text-[15px]')}>Your 2026</h2>
      <Button ref={buttonRef} onClick={onWatch} className={cn('h-8 rounded-[10px] px-3 font-bold', SOFT_BUTTON)}>
        Watch again
      </Button>
      <HideButton onClick={onHide} className="relative" />
    </section>
  );
}
