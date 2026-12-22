'use client';

import { useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { BriefcaseBusiness, Loader2, MessageCircle } from 'lucide-react';
import { toast } from 'sonner';
import { PersonAvatar } from '@/components/showcase/comments';
import { useOpenDirectChat } from '@/hooks/useChat';
import { useFriendPresence, useSendFriendRequest } from '@/hooks/useFriends';
import { useJobs } from '@/hooks/useJobs';
import { useNearbyPeople } from '@/hooks/useNearby';
import {
  budgetLabel,
  planDayLabel,
  type Friend,
  type JobPost,
  type NearbyPerson,
} from '@/api';
import { useOnlineKeyAmong } from '@/lib/presence-store';
import { townOf } from './parts';

/** A look at each, not a list of it: "See more" is where the rest is. */
const AROUND = 5;
const NEAR = 3;
const JOBS = 3;

const NAME = 'block truncate text-sm font-semibold leading-[19px]';
const LINE = 'block truncate text-[13px] leading-[17px] text-muted-foreground';

/**
 * The feed's right column: connections who are around to message, people near
 * you to connect with, and jobs to take. A part with nothing in it is left
 * out: an empty heading beside the feed helps nobody.
 */
export function FeedRight() {
  const connections = useFriendPresence();
  const nearby = useNearbyPeople();
  const board = useJobs();

  // All at once, or a list arriving late pushes the one being clicked down.
  if (connections.loading || nearby.isLoading || board.isLoading) return null;

  return (
    <div className="flex flex-col gap-6">
      <AroundNow friends={connections.friends} />
      <PeopleNearYou people={nearby.people} />
      <Jobs jobs={board.jobs.slice(0, JOBS)} />
    </div>
  );
}

function Part({
  title,
  more,
  href,
  children,
}: {
  title: string;
  more: string;
  href: string;
  children: ReactNode;
}) {
  return (
    <section aria-label={title}>
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <h2 className="text-[15px] font-semibold leading-5">{title}</h2>
        <Link
          href={href}
          className="shrink-0 rounded text-[13px] font-medium text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
        >
          {more}
        </Link>
      </div>
      <ul>{children}</ul>
    </section>
  );
}

/** Somebody's picture, name and line, linked when they have a profile to open. */
function Who({
  name,
  line,
  avatarUrl,
  handle,
  online = false,
}: {
  name: string;
  line: string;
  avatarUrl: string | null;
  handle: string | null | undefined;
  online?: boolean;
}) {
  const inside = (
    <>
      <span className="relative shrink-0">
        <PersonAvatar name={name} url={avatarUrl} className="size-[38px]" />
        {online && (
          <span
            aria-hidden
            className="absolute -bottom-px -right-px size-3 rounded-full border-2 border-background bg-success"
          />
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className={NAME}>{name}</span>
        {line && <span className={LINE}>{line}</span>}
      </span>
    </>
  );
  const box = 'flex min-w-0 flex-1 items-center gap-[11px]';
  return handle ? (
    <Link
      href={`/u/${handle}`}
      className={`${box} rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring`}
    >
      {inside}
    </Link>
  ) : (
    <div className={box}>{inside}</div>
  );
}

function AroundNow({ friends }: { friends: Friend[] }) {
  const router = useRouter();
  const openDirect = useOpenDirectChat();
  // A friend added by name, with no account behind them, is never online.
  const ids = useMemo(
    () => friends.flatMap((friend) => friend.friend_user_id ?? []),
    [friends],
  );
  const onlineKey = useOnlineKeyAmong(ids);
  const around = useMemo(() => {
    const online = new Set(onlineKey.split('|'));
    return friends.filter(
      (friend) => friend.friend_user_id && online.has(friend.friend_user_id),
    );
  }, [friends, onlineKey]);

  if (around.length === 0) return null;

  return (
    <Part title="Around now" more="Messages" href="/chat">
      {around.slice(0, AROUND).map((friend) => {
        const opening = openDirect.isPending && openDirect.variables === friend.friend_user_id;
        return (
          <li key={friend.id} className="flex h-[52px] items-center gap-[11px]">
            <Who
              name={friend.friend_name}
              avatarUrl={friend.friend_avatar_url}
              handle={friend.friend_handle}
              line={[friend.friend_title, townOf(friend.friend_location)]
                .filter(Boolean)
                .join(' · ')}
              online
            />
            <button
              type="button"
              aria-label={`Message ${friend.friend_name}`}
              title={`Message ${friend.friend_name}`}
              disabled={openDirect.isPending}
              onClick={() =>
                openDirect.mutate(friend.friend_user_id!, {
                  onSuccess: ({ id }) => router.push(`/chat/${id}`),
                  onError: () =>
                    toast.error("Couldn't open the chat", {
                      description: 'Check your connection and try again.',
                    }),
                })
              }
              className="grid size-[34px] shrink-0 place-items-center rounded-full bg-primary/12 outline-none transition-colors hover:bg-primary/20 focus-visible:ring-2 focus-visible:ring-ring dark:bg-muted dark:hover:bg-muted/70"
            >
              {opening ? (
                <Loader2 aria-hidden className="size-[17px] animate-spin" />
              ) : (
                <MessageCircle aria-hidden className="size-[17px]" />
              )}
            </button>
          </li>
        );
      })}
    </Part>
  );
}

/**
 * How far, said as honestly as the server knows it, as Nearby says it: a
 * town's centre is the same point for everybody in it, so those are roughly
 * that ("~4 km", which is all the column has room for), and somebody in your
 * own town is only that.
 */
function howFar(person: NearbyPerson): string {
  if (person.approximate && person.place) {
    return person.distanceKm >= 1 ? `~${person.distanceKm} km` : (townOf(person.place) ?? '');
  }
  return person.distanceKm < 1 ? 'under 1 km' : `${person.distanceKm} km`;
}

function PeopleNearYou({ people }: { people: NearbyPerson[] }) {
  const { mutate } = useSendFriendRequest();
  /** Asked from here: they stay in the list, saying so, rather than vanish. */
  const [asked, setAsked] = useState<ReadonlySet<string>>(new Set());
  const strangers = people
    .filter((person) => person.relationship === 'none' || asked.has(person.id))
    .slice(0, NEAR);

  if (strangers.length === 0) return null;

  const connect = (person: NearbyPerson) => {
    setAsked((now) => new Set(now).add(person.id));
    mutate(
      { userId: person.id },
      {
        onError: () => {
          setAsked((now) => {
            const next = new Set(now);
            next.delete(person.id);
            return next;
          });
          toast.error(`Couldn't ask ${person.name}`, {
            description: 'Check your connection and try again.',
          });
        },
      },
    );
  };

  return (
    <Part title="People near you" more="See more" href="/people?tab=nearby">
      {strangers.map((person) => {
        const done = asked.has(person.id);
        return (
          <li key={person.id} className="flex h-[52px] items-center gap-[11px]">
            <Who
              name={person.name}
              avatarUrl={person.avatarUrl}
              handle={person.handle}
              line={[person.roles?.[0], howFar(person)].filter(Boolean).join(' · ')}
            />
            <button
              type="button"
              onClick={() => connect(person)}
              disabled={done}
              aria-label={done ? `Asked ${person.name}` : `Connect with ${person.name}`}
              className="flex h-8 shrink-0 items-center rounded-full bg-primary/12 px-[13px] text-[13px] font-semibold outline-none transition-colors hover:bg-primary/20 focus-visible:ring-2 focus-visible:ring-ring disabled:bg-transparent disabled:px-0 disabled:text-muted-foreground dark:bg-muted dark:hover:bg-muted/70"
            >
              {done ? 'Requested' : 'Connect'}
            </button>
          </li>
        );
      })}
    </Part>
  );
}

function Jobs({ jobs }: { jobs: JobPost[] }) {
  if (jobs.length === 0) return null;
  return (
    <Part title="Jobs" more="See all" href="/jobs">
      {jobs.map((job) => (
        <li key={job.id}>
          <Link
            href={`/jobs/${job.slug}`}
            className="flex h-[54px] items-center gap-[11px] rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="grid size-[38px] shrink-0 place-items-center rounded-xl bg-primary/12 text-secondary-foreground dark:bg-muted">
              <BriefcaseBusiness aria-hidden className="size-[18px]" />
            </span>
            <span className="min-w-0 flex-1">
              <span className={NAME}>{job.title}</span>
              <span className={LINE}>
                {[
                  planDayLabel(job.eventDate),
                  townOf(job.location),
                  budgetLabel(job.budgetMin, job.budgetMax),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </span>
          </Link>
        </li>
      ))}
    </Part>
  );
}
