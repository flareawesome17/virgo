'use client';

import Link from 'next/link';
import {
  Briefcase,
  CalendarHeart,
  Clapperboard,
  Heart,
  Package,
  UserRound,
  UtensilsCrossed,
  type LucideIcon,
} from 'lucide-react';
import { FilterChip } from '@/components/kit';
import { PersonAvatar } from '@/components/showcase/comments';
import { useProfilePage } from '@/hooks/useProfile';
import { useFeedKinds, useMyShowcases } from '@/hooks/useShowcases';
import { FEED_KINDS, showcaseStatus, type FeedKind } from '@/api';
import { cn } from '@/lib/utils';
import { KEPT, SCOPES, type ShownFeed } from './feed-filter';
import { FEED_CARD, townOf, useMe } from './parts';

/** Beside a kind of work nobody has posted yet, where its picture would be. */
const KIND_ICONS: Record<FeedKind, LucideIcon> = {
  weddings: Heart,
  portraits: UserRound,
  events: CalendarHeart,
  food: UtensilsCrossed,
  products: Package,
  films: Clapperboard,
};

interface Filters {
  shown: ShownFeed;
  /** False while one person's posts are on screen, when no filter is what is showing. */
  active: boolean;
  /** How many posts of your connections you have not seen. */
  unseen: number;
  onChange: (next: Partial<ShownFeed>) => void;
}

/** The feed's left column: you, whose work to show, and what kind. */
export function FeedLeft(props: Filters) {
  return (
    <div className="flex flex-col gap-5">
      <Me />
      <ScopeList {...props} />
      <KindList {...props} />
    </div>
  );
}

/** You, as your profile has you. The whole card opens it. */
function Me() {
  const me = useMe();
  const { page } = useProfilePage();
  const { showcases, isSuccess } = useMyShowcases();
  const line = [me.title, townOf(me.location)].filter(Boolean).join(' · ');
  const connections = page?.stats?.connections;
  const posts = isSuccess
    ? showcases.filter((showcase) => showcaseStatus(showcase) === 'live').length
    : undefined;

  return (
    <Link
      href="/profile"
      aria-label="Your profile"
      className={cn(
        FEED_CARD,
        'block overflow-hidden pb-4 outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
      )}
    >
      <div className="h-[76px] bg-primary/15">
        {me.coverUrl && (
          // eslint-disable-next-line @next/next/no-img-element -- the media host is not in next/image's list
          <img src={me.coverUrl} alt="" className="size-full object-cover" />
        )}
      </div>
      <div className="px-4">
        <PersonAvatar
          name={me.name}
          url={me.avatarUrl}
          className="relative -mt-8 size-[66px] border-[3px] border-card bg-card text-xl"
        />
        <p className="mt-2 truncate text-[17px] font-semibold leading-[22px]">{me.name}</p>
        {line && (
          <p className="truncate text-[13px] leading-[18px] text-muted-foreground">{line}</p>
        )}
        {/* Its height is kept while they load, so nothing under it moves. */}
        <p className="mt-3 flex min-h-5 flex-wrap items-baseline gap-x-[18px] text-[13px] leading-5 text-muted-foreground">
          {connections !== undefined && (
            <Count n={connections} one="connection" many="connections" />
          )}
          {posts !== undefined && <Count n={posts} one="post" many="posts" />}
        </p>
      </div>
    </Link>
  );
}

function Count({ n, one, many }: { n: number; one: string; many: string }) {
  return (
    <span>
      <b className="text-[15px] font-semibold text-foreground">{n.toLocaleString()}</b>{' '}
      {n === 1 ? one : many}
    </span>
  );
}

const ROW =
  'flex w-full items-center gap-3 rounded-xl px-3 text-left text-[15px] font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring';
const ROW_OFF = 'text-secondary-foreground hover:bg-muted/70';
const ROW_ON = 'bg-primary/12 font-semibold text-foreground dark:bg-muted';

function ScopeList({ shown, active, unseen, onChange }: Filters) {
  return (
    <nav aria-label="Whose work" className="flex flex-col">
      {SCOPES.map(({ value, label, icon: Icon }) => {
        const on = active && shown.scope === value;
        return (
          <button
            key={value}
            type="button"
            aria-pressed={on}
            onClick={() => onChange({ scope: value })}
            className={cn(ROW, 'h-[42px]', on ? ROW_ON : ROW_OFF)}
          >
            <Icon aria-hidden className={cn('size-[19px] shrink-0', on && 'text-primary')} />
            <span className="flex-1">{label}</span>
            {value === 'connections' && unseen > 0 && (
              <span className="grid h-5 min-w-5 place-items-center rounded-full bg-action px-1.5 text-xs font-semibold tabular-nums text-action-foreground">
                {unseen > 99 ? '99+' : unseen}
                <span className="sr-only"> new</span>
              </span>
            )}
          </button>
        );
      })}
      <Link href={KEPT.href} className={cn(ROW, 'h-[42px]', ROW_OFF)}>
        <KEPT.icon aria-hidden className="size-[19px] shrink-0" />
        {KEPT.label}
      </Link>
    </nav>
  );
}

function KindList({ shown, active, onChange }: Filters) {
  const { kinds } = useFeedKinds();
  const covers = new Map(kinds.map(({ kind, coverUrl }) => [kind, coverUrl]));

  return (
    <section aria-labelledby="feed-kinds">
      <h2
        id="feed-kinds"
        className="px-3 pb-1.5 text-[13px] font-semibold leading-[18px] text-muted-foreground"
      >
        Kinds of work
      </h2>
      {FEED_KINDS.map(({ value, label }) => {
        const on = active && shown.kind === value;
        const cover = covers.get(value);
        const Icon = KIND_ICONS[value] ?? Briefcase;
        return (
          <button
            key={value}
            type="button"
            aria-pressed={on}
            // A second click on the one chosen lets go of it.
            onClick={() => onChange({ kind: on ? undefined : value })}
            className={cn(ROW, 'h-10', on ? ROW_ON : ROW_OFF)}
          >
            {cover ? (
              // eslint-disable-next-line @next/next/no-img-element -- the media host is not in next/image's list
              <img
                src={cover}
                alt=""
                loading="lazy"
                className="size-[26px] shrink-0 rounded-[8px] bg-muted object-cover"
              />
            ) : (
              <span className="grid size-[26px] shrink-0 place-items-center rounded-[8px] bg-muted text-muted-foreground">
                <Icon aria-hidden className="size-3.5" />
              </span>
            )}
            {label}
          </button>
        );
      })}
    </section>
  );
}

/** The same choices as a line of chips, where there is no room for the column. */
export function FeedChips({ shown, active, unseen, onChange }: Filters) {
  return (
    <div
      role="group"
      aria-label="What to show"
      className="no-scrollbar -mx-4 -my-1 flex gap-2 overflow-x-auto px-4 py-1"
    >
      {SCOPES.map(({ value, label, icon: Icon }) => (
        <FilterChip
          key={value}
          on={active && shown.scope === value}
          onClick={() => onChange({ scope: value })}
          icon={<Icon aria-hidden />}
          count={value === 'connections' && unseen > 0 ? unseen : undefined}
        >
          {label}
        </FilterChip>
      ))}
      <Link
        href={KEPT.href}
        className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full bg-muted px-3 text-[13px] font-semibold outline-none transition-colors hover:bg-muted/70 focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <KEPT.icon aria-hidden className="size-3.5" />
        {KEPT.label}
      </Link>
      <span aria-hidden className="mx-0.5 w-px shrink-0 self-stretch bg-border" />
      {FEED_KINDS.map(({ value, label }) => {
        const on = active && shown.kind === value;
        return (
          <FilterChip key={value} on={on} onClick={() => onChange({ kind: on ? undefined : value })}>
            {label}
          </FilterChip>
        );
      })}
    </div>
  );
}
