'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronLeft } from 'lucide-react';
import { YEAR_PICKS, type YearPhoto } from '@/api';
import { DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/**
 * Change photos: the ones the clip was made from, numbered in the order they
 * go on the picture. Nothing changes until Done, so Back is always a way out.
 */
export function YearPhotoPicker({
  choices,
  picked,
  onDone,
  onBack,
}: {
  choices: YearPhoto[];
  picked: YearPhoto[];
  onDone: (fileKeys: string[]) => void;
  onBack: () => void;
}) {
  const [keys, setKeys] = useState(() => picked.map((photo) => photo.fileKey));
  const heading = useRef<HTMLHeadingElement>(null);
  const full = keys.length >= YEAR_PICKS;

  // The button that opened this has gone, so the keyboard starts here.
  useEffect(() => heading.current?.focus(), []);

  const toggle = (key: string) =>
    setKeys((now) =>
      now.includes(key) ? now.filter((each) => each !== key) : now.length < YEAR_PICKS ? [...now, key] : now,
    );

  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <div className="flex items-center gap-1 pr-14 min-[56.25rem]:pt-5">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back without changing"
          className="-ml-2 grid size-11 shrink-0 place-items-center rounded-full outline-none transition-colors hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <ChevronLeft className="size-6" />
        </button>
        <DialogTitle ref={heading} tabIndex={-1} className="text-2xl font-extrabold leading-8 tracking-[-0.03em] outline-none">
          Change photos
        </DialogTitle>
      </div>
      <DialogDescription className="mt-1 text-base text-secondary-foreground" aria-live="polite">
        {full
          ? `That’s ${YEAR_PICKS}, the most it holds. Take one off to add another.`
          : keys.length === 0
            ? 'Pick at least one.'
            : `${keys.length} picked. You can have up to ${YEAR_PICKS}.`}
      </DialogDescription>

      <div className="mt-4 min-h-0 flex-1 min-[56.25rem]:-mx-1 min-[56.25rem]:overflow-y-auto min-[56.25rem]:overscroll-contain min-[56.25rem]:pr-5">
        <ul className="grid grid-cols-3 gap-2.5 p-1 min-[56.25rem]:grid-cols-4">
          {choices.map((photo, i) => {
            const place = keys.indexOf(photo.fileKey) + 1;
            return (
              <li key={photo.fileKey}>
                <button
                  type="button"
                  aria-pressed={place > 0}
                  aria-disabled={full && place === 0}
                  aria-label={place > 0 ? `Photo ${i + 1}, number ${place} on the picture` : `Photo ${i + 1}`}
                  onClick={() => toggle(photo.fileKey)}
                  className={cn(
                    'relative block aspect-square w-full overflow-hidden rounded-[10px] bg-muted outline-none focus-visible:ring-3 focus-visible:ring-ring',
                    place > 0 && 'shadow-[0_0_0_3px_var(--action)] focus-visible:ring-offset-2',
                    full && place === 0 && 'cursor-not-allowed opacity-55',
                  )}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element -- display copies come from the media host, which next/image may not load */}
                  <img
                    src={photo.thumbUrl}
                    alt=""
                    loading="lazy"
                    draggable={false}
                    className="size-full bg-cover bg-center object-cover"
                    style={photo.blurDataUrl ? { backgroundImage: `url(${photo.blurDataUrl})` } : undefined}
                  />
                  <span
                    aria-hidden
                    className={cn(
                      'absolute right-[7px] top-[7px] grid size-[26px] place-items-center rounded-full text-sm font-bold tabular-nums',
                      place > 0 ? 'bg-action text-action-foreground' : 'border-2 border-white bg-[rgba(30,27,24,0.35)]',
                    )}
                  >
                    {place || null}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>

      <div className="sticky -bottom-4 -mx-4 bg-popover px-4 pb-4 pt-3 min-[56.25rem]:static min-[56.25rem]:mx-0 min-[56.25rem]:mr-5 min-[56.25rem]:px-0 min-[56.25rem]:pb-1">
        <Button
          onClick={() => onDone(keys)}
          disabled={keys.length === 0}
          className="h-[52px] w-full rounded-[14px] text-base font-bold"
        >
          Done
        </Button>
      </div>
    </div>
  );
}
