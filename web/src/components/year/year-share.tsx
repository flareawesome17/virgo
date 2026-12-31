'use client';

import { useId, useMemo, useState, type RefObject } from 'react';
import { Download, Loader2 } from 'lucide-react';
import { ApiError, isStorageFull, type YearPhoto } from '@/api';
import { DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { handOver, SaveState, type Phase } from '@/components/media/save-button';
import { useYearPicture } from '@/hooks/useYearWrap';
import { cn } from '@/lib/utils';
import { SOFT_BUTTON } from './soft-button';

const CAPTION_LIMIT = 2200;
const PICTURE_NAME = 'Your 2026 on Virgo.jpg';
/** How long Saved shows before the button offers to save again. */
const SAVED_MS = 2400;

const COUNT_WORDS = ['', '', 'two ', 'three ', 'four ', 'five '];
const photosHeading = (n: number) => (n === 1 ? 'Your photo' : `Your ${COUNT_WORDS[n] ?? ''}photos`);

/** What went wrong, in words somebody can act on. */
function problem(what: string, err: unknown): string {
  if (isStorageFull(err)) return `${what} Your storage is full. Free some up, then try again.`;
  if (err instanceof ApiError) {
    if (err.status === 0) return `${what} You’re offline. Try again when you’re connected.`;
    if (err.status === 429) return `${what} That was a lot in a short time. Wait a minute, then try again.`;
    if (err.status === 404) return `${what} One of those photos isn’t in your albums any more. Change photos, then try again.`;
  }
  return `${what} Try again in a moment.`;
}

/** What the server drew, as a file. */
function pictureBlob(picture: { base64: string; contentType: string }): Blob {
  const bytes = Uint8Array.from(atob(picture.base64), (char) => char.charCodeAt(0));
  return new Blob([bytes], { type: picture.contentType || 'image/jpeg' });
}

/** The right half of the panel: the photographs, the words, and what to do with them. */
export function YearShare({
  name,
  picked,
  canChange,
  onChange,
  caption,
  onCaption,
  sharing,
  shareError,
  onShare,
  shareButton,
}: {
  /** Their first name, or nothing. */
  name: string;
  picked: YearPhoto[];
  canChange: boolean;
  onChange: () => void;
  caption: string;
  onCaption: (caption: string) => void;
  sharing: boolean;
  /** Why the last try to share did not work, or null. */
  shareError: unknown;
  onShare: () => void;
  shareButton: RefObject<HTMLButtonElement | null>;
}) {
  const captionId = useId();
  const fileKeys = useMemo(() => picked.map((photo) => photo.fileKey), [picked]);
  // The server draws the picture, so it is not asked to until somebody wants
  // to see it or save it.
  const [asked, setAsked] = useState(false);
  const picture = useYearPicture(fileKeys, asked);
  const [phase, setPhase] = useState<Phase>({ name: 'idle' });

  const pictureFailed = asked && !picture.data && picture.isError && !picture.isFetching;

  const see = () => {
    if (asked) void picture.refetch();
    else setAsked(true);
  };

  const save = async () => {
    if (phase.name === 'saving') return;
    setAsked(true);
    setPhase({ name: 'saving', percent: null });
    const drawn = picture.data ?? (await picture.refetch()).data;
    if (!drawn) {
      // Said above the buttons, with Try again (pictureFailed).
      setPhase({ name: 'idle' });
      return;
    }
    handOver(pictureBlob(drawn), PICTURE_NAME);
    setPhase({ name: 'done' });
    window.setTimeout(() => setPhase((now) => (now.name === 'done' ? { name: 'idle' } : now)), SAVED_MS);
  };

  return (
    // Side by side in a short window everything is a little closer together, so
    // the reminder about clients is on screen with the Share button.
    <div className="flex min-w-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 min-[56.25rem]:-ml-1 min-[56.25rem]:overflow-y-auto min-[56.25rem]:overscroll-contain min-[56.25rem]:pb-1 min-[56.25rem]:pl-1 min-[56.25rem]:pr-5 min-[56.25rem]:pt-6 min-[56.25rem]:[@media(max-height:46rem)]:pt-2">
        <DialogTitle className="text-[28px] font-extrabold leading-[34px] tracking-[-0.035em] min-[56.25rem]:pr-10 min-[56.25rem]:text-[34px] min-[56.25rem]:leading-10">
          {name ? `${name}, here’s your 2026` : 'Here’s your 2026'}
        </DialogTitle>
        <DialogDescription className="mt-2 text-base leading-[22px] text-secondary-foreground">
          Nobody sees it until you share it.
        </DialogDescription>

        <div className="mt-7 flex h-8 min-[56.25rem]:[@media(max-height:46rem)]:mt-4 items-center justify-between gap-3">
          <h3 className="text-[15px] font-bold">{photosHeading(picked.length)}</h3>
          {canChange && (
            <button
              type="button"
              onClick={onChange}
              className="h-8 rounded-md text-[15px] font-bold text-primary outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              Change photos
            </button>
          )}
        </div>
        <div className="mt-2 grid grid-cols-5 gap-2 min-[56.25rem]:gap-2.5">
          {picked.map((photo) => (
            // eslint-disable-next-line @next/next/no-img-element -- display copies come from the media host, which next/image may not load
            <img
              key={photo.fileKey}
              src={photo.thumbUrl}
              alt=""
              draggable={false}
              className="aspect-[4/5] w-full rounded-[10px] min-[56.25rem]:[@media(max-height:46rem)]:aspect-square bg-muted bg-cover bg-center object-cover"
              style={photo.blurDataUrl ? { backgroundImage: `url(${photo.blurDataUrl})` } : undefined}
            />
          ))}
        </div>

        <label htmlFor={captionId} className="mt-7 block text-[15px] font-bold min-[56.25rem]:[@media(max-height:46rem)]:mt-4">
          Say something
        </label>
        <Textarea
          id={captionId}
          value={caption}
          onChange={(event) => onCaption(event.target.value)}
          maxLength={CAPTION_LIMIT}
          className="mt-2.5 max-h-52 min-h-24 rounded-xl border-muted-foreground/60 px-4 py-3 text-base leading-[23px] md:text-base"
        />

        <p className="mt-5 rounded-xl bg-primary/10 px-4 py-3.5 min-[56.25rem]:[@media(max-height:46rem)]:mt-3 min-[56.25rem]:[@media(max-height:46rem)]:py-2.5 text-sm font-medium leading-5 text-secondary-foreground">
          Clients in the photo? Share only what they’ve said yes to.
        </p>

        <div className="mt-4">
          {!asked || pictureFailed ? (
            <button
              type="button"
              onClick={see}
              className="h-9 rounded-md text-[15px] font-bold text-primary outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              See the picture first
            </button>
          ) : (
            <div className="flex items-center gap-4">
              {picture.data ? (
                // eslint-disable-next-line @next/next/no-img-element -- the bytes are already here, there is nothing to optimise
                <img
                  src={`data:${picture.data.contentType};base64,${picture.data.base64}`}
                  alt="The picture that gets shared"
                  className="aspect-[4/5] w-[104px] shrink-0 rounded-lg shadow-[0_6px_18px_rgba(66,33,14,0.2)]"
                />
              ) : (
                <Skeleton className="aspect-[4/5] w-[104px] shrink-0 rounded-lg" />
              )}
              <p role="status" className="text-sm leading-5 text-secondary-foreground">
                {picture.data ? 'This is what people will see.' : 'Making your picture…'}
              </p>
            </div>
          )}
        </div>
      </div>

      <div className="mt-5 min-[56.25rem]:mt-3 min-[56.25rem]:pr-5">
        {!!shareError && !sharing && (
          <p role="alert" className="mb-3 text-sm font-medium text-destructive">
            {problem('That didn’t share.', shareError)}
          </p>
        )}
        {/* Down here, beside the buttons, where it cannot be scrolled out of
            sight: Save that quietly did nothing is worse than a message. */}
        {pictureFailed && (
          <div role="alert" className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm font-medium text-destructive">
            <span>{problem('We couldn’t make the picture.', picture.error)}</span>
            <button
              type="button"
              onClick={see}
              className="h-8 rounded-md font-bold text-primary outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              Try again
            </button>
          </div>
        )}
        <div className="flex flex-col gap-3 pb-1 sm:flex-row">
          <Button
            ref={shareButton}
            onClick={onShare}
            aria-disabled={sharing}
            aria-busy={sharing}
            className="h-[52px] rounded-[14px] text-base font-bold sm:flex-[2]"
          >
            {sharing && <Loader2 className="size-5 animate-spin" aria-hidden />}
            {sharing ? 'Sharing…' : shareError ? 'Try again' : 'Share to the feed'}
          </Button>
          <Button
            onClick={() => void save()}
            aria-busy={phase.name === 'saving'}
            className={cn('h-[52px] gap-2 rounded-[14px] text-[15px] font-bold sm:flex-1', SOFT_BUTTON)}
          >
            {phase.name === 'idle' ? (
              <>
                <Download className="size-[19px]" aria-hidden />
                Save picture
              </>
            ) : (
              <SaveState phase={phase} saved={false} name="Your 2026" iconSize={19} />
            )}
          </Button>
        </div>
      </div>
    </div>
  );
}
