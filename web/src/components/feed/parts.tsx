'use client';

import Link from 'next/link';
import { ImageIcon, Play } from 'lucide-react';
import { PersonAvatar } from '@/components/showcase/comments';
import { useAuth } from '@/hooks/useAuth';
import { cn } from '@/lib/utils';

/**
 * The feed's card: lifted off the page by a soft shadow rather than ruled off
 * from it by a hairline, so a column of posts reads as people's work and not
 * as a list of panels. Flat in the dark, where a shadow shows nothing.
 */
export const FEED_CARD =
  'rounded-[18px] bg-card shadow-[0_1px_2px_rgb(84_67_60/0.1),0_6px_20px_rgb(84_67_60/0.06)] dark:shadow-none';

/** The town out of "Cebu City, Cebu": a column has no room for the province. */
export const townOf = (location: string | null | undefined): string | null =>
  location?.split(',')[0].trim() || null;

/** Who is signed in, for their own picture and name. */
export function useMe() {
  const { profile, user } = useAuth();
  return {
    name: profile?.displayName?.trim() || user?.email || '',
    avatarUrl: profile?.avatarUrl ?? null,
    title: profile?.title?.trim() || null,
    location: profile?.location ?? null,
    coverUrl: profile?.coverUrl ?? null,
  };
}

/**
 * The way to post, at the head of the feed, for whoever is reading it and has
 * not thought to look at the bar's Create. Photos and Film open the same form
 * with the picker already on one of them.
 */
export function Composer() {
  const me = useMe();
  const button =
    'flex h-10 shrink-0 items-center gap-[7px] rounded-xl bg-muted px-3.5 text-sm font-semibold outline-none transition-colors hover:bg-muted/70 focus-visible:ring-3 focus-visible:ring-ring/50';

  return (
    <div className={cn(FEED_CARD, 'flex h-16 items-center gap-2 pl-3.5 pr-2.5')}>
      <Link
        href="/showcase/new"
        className="flex h-full min-w-0 flex-1 items-center gap-3 rounded-xl text-[15px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <PersonAvatar name={me.name} url={me.avatarUrl} className="size-[38px]" />
        <span className="min-w-0 truncate">What are you working on?</span>
      </Link>
      <Link href="/showcase/new?pick=photos" className={button}>
        <ImageIcon aria-hidden className="size-[17px] text-success" />
        <span className="max-sm:sr-only">Photos</span>
      </Link>
      <Link href="/showcase/new?pick=film" className={button}>
        <Play aria-hidden className="size-[17px] text-info" />
        <span className="max-sm:sr-only">Film</span>
      </Link>
    </div>
  );
}
