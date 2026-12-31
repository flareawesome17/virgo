import { useCallback, useState, type ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import { FilmIcon, type LucideIcon } from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import {
  formatMoney,
  planDayLabel,
  showcaseStatus,
  type Booking,
  type JobPost,
  type MoneyPackage,
  type SendCardInput,
  type Showcase,
} from '@/src/api';
import { useBookings, useMoneyPackages, useMyJobs, useMyShowcases } from '@/src/hooks';
import { BottomSheet } from '@/components/BottomSheet';
import { EmptyState } from '@/components/EmptyState';
import { ListRow } from '@/components/ListRow';
import { LoadFailed } from '@/components/LoadFailed';
import { RemoteImage } from '@/components/RemoteImage';
import { SheetHeader } from '@/components/SheetHeader';
import { RowsSkeleton } from '@/components/Skeleton';
import { toast } from '@/src/lib/toast';
import { CARD_ICON } from './cards/card-icons';
import { useCardSender } from './cards/useCardSender';

cssInterop(FilmIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });

export type ShareListKind = 'booking' | 'job-post' | 'post' | 'package';

const TITLES: Record<ShareListKind, { title: string; note?: string }> = {
  booking: { title: 'Share a booking' },
  'job-post': { title: 'Share a job post' },
  post: { title: 'Share a post' },
  package: { title: 'Share a package', note: 'Sending a package shares its statement.' },
};

/**
 * A list of your own things to share as a card: bookings, job posts,
 * published posts, packages. A tap on one sends it; the sheet closes once
 * the card is in the thread. A failure says so here, in a word over the foot
 * of the sheet, and the same tap tries again.
 */
export function ShareListSheet({
  conversationId,
  kind,
  onClose,
  onSent,
}: {
  conversationId: string;
  /** Which list; null when closed. */
  kind: ShareListKind | null;
  onClose: () => void;
  /** The card is in the thread. */
  onSent: () => void;
}) {
  const sender = useCardSender(conversationId);
  const [sendingKey, setSendingKey] = useState<string | null>(null);

  const send = useCallback(
    (key: string, input: SendCardInput) => {
      if (sender.isPending) return;
      setSendingKey(key);
      sender.send(input, {
        onSuccess: () => {
          setSendingKey(null);
          onSent();
        },
        onError: (words) => {
          setSendingKey(null);
          toast({ text: words, icon: 'failed' });
        },
      });
    },
    [sender, onSent],
  );

  const close = () => {
    // A card on its way stays on screen with its spinner until it lands.
    if (sender.isPending) return;
    onClose();
  };

  const heading = kind ? TITLES[kind] : null;

  return (
    <BottomSheet visible={kind !== null} onClose={close}>
      {kind && heading ? (
        <View style={{ flexShrink: 1 }}>
          <SheetHeader title={heading.title} note={heading.note} />
          {kind === 'booking' ? (
            <BookingList sendingKey={sendingKey} busy={sender.isPending} onSend={send} />
          ) : kind === 'job-post' ? (
            <JobList sendingKey={sendingKey} busy={sender.isPending} onSend={send} />
          ) : kind === 'post' ? (
            <PostList sendingKey={sendingKey} busy={sender.isPending} onSend={send} />
          ) : (
            <PackageList sendingKey={sendingKey} busy={sender.isPending} onSend={send} />
          )}
        </View>
      ) : null}
    </BottomSheet>
  );
}

interface ListProps {
  sendingKey: string | null;
  busy: boolean;
  onSend: (key: string, input: SendCardInput) => void;
}

/** Loading, failed, empty, or the rows. */
function ListBody({
  isLoading,
  loadFailed,
  what,
  onRetry,
  empty,
  emptyIcon,
  emptyBody,
  children,
  count,
}: {
  isLoading: boolean;
  loadFailed: boolean;
  /** For "Couldn’t load …". */
  what: string;
  onRetry: () => void;
  empty: string;
  emptyIcon: LucideIcon;
  emptyBody?: string;
  count: number;
  children: ReactNode;
}) {
  if (count === 0 && isLoading) return <RowsSkeleton label={`Loading ${what}`} />;
  if (count === 0 && loadFailed) return <LoadFailed compact what={what} onRetry={onRetry} />;
  if (count === 0) {
    return <EmptyState compact icon={emptyIcon} title={empty} body={emptyBody} />;
  }
  return (
    <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ paddingBottom: 8 }}>
      {children}
    </ScrollView>
  );
}

/** One thing to send: a tap sends it, so there is no arrow. */
function Row({
  title,
  detail,
  icon,
  lead,
  sending,
  disabled,
  onPress,
}: {
  title: string;
  detail: string;
  icon?: LucideIcon;
  /** In place of the icon: a picture of it. */
  lead?: ReactNode;
  sending: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <ListRow
      sheet
      icon={icon}
      lead={lead}
      title={title}
      lines={2}
      note={detail || undefined}
      busy={sending}
      disabled={disabled && !sending}
      onPress={onPress}
      accessibilityHint="Sends it in this chat"
    />
  );
}

// ─── Bookings ────────────────────────────────────────────────────────────────

function bookingDetail(b: Booking): string {
  return [
    b.cancelledAt ? 'Cancelled' : b.confirmed ? 'Agreed' : 'Not agreed yet',
    planDayLabel(b.eventDate),
    `with ${b.otherParty.displayName}`,
  ]
    .filter(Boolean)
    .join(' · ');
}

function BookingList({ sendingKey, busy, onSend }: ListProps) {
  const { bookings, isLoading, loadFailed, refetch } = useBookings();
  return (
    <ListBody
      isLoading={isLoading}
      loadFailed={loadFailed}
      what="your bookings"
      onRetry={() => void refetch()}
      empty="You have no bookings yet"
      emptyBody="A booking is made when you hire someone, or are hired, from a job post."
      emptyIcon={CARD_ICON.booking}
      count={bookings.length}
    >
      {bookings.map((b) => {
        const key = `booking:${b.id}`;
        const title = [b.role, b.postTitle].filter(Boolean).join(' · ');
        const detail = bookingDetail(b);
        return (
          <Row
            key={b.id}
            title={title}
            detail={detail}
            icon={CARD_ICON.booking}
            sending={sendingKey === key}
            disabled={busy}
            onPress={() => onSend(key, { kind: 'booking', bookingId: b.id })}
          />
        );
      })}
    </ListBody>
  );
}

// ─── Job posts ───────────────────────────────────────────────────────────────

const JOB_STATUS: Record<JobPost['status'], string> = {
  open: 'Open',
  filled: 'Filled',
  closed: 'Closed',
  expired: 'Expired',
};

function JobList({ sendingKey, busy, onSend }: ListProps) {
  const { jobs, isLoading, loadFailed, refetch } = useMyJobs();
  return (
    <ListBody
      isLoading={isLoading}
      loadFailed={loadFailed}
      what="your job posts"
      onRetry={() => void refetch()}
      empty="You have no job posts yet"
      emptyBody="Post a job from Jobs, and you can share it here."
      emptyIcon={CARD_ICON['job-post']}
      count={jobs.length}
    >
      {jobs.map((j) => {
        const key = `job:${j.id}`;
        const detail = [JOB_STATUS[j.status], planDayLabel(j.eventDate), j.location].filter(Boolean).join(' · ');
        return (
          <Row
            key={j.id}
            title={j.title}
            detail={detail}
            icon={CARD_ICON['job-post']}
            sending={sendingKey === key}
            disabled={busy}
            onPress={() => onSend(key, { kind: 'job-post', postId: j.id })}
          />
        );
      })}
    </ListBody>
  );
}

// ─── Posts ───────────────────────────────────────────────────────────────────

function PostThumb({ post }: { post: Showcase }) {
  const first = post.pieces[0];
  return (
    <View className="w-10 h-[50px] rounded-[10px] bg-muted overflow-hidden">
      {first?.url ? (
        <RemoteImage source={{ uri: first.url }} style={{ width: '100%', height: '100%' }} contentFit="cover" />
      ) : null}
      {first?.kind === 'video' ? (
        <View className="absolute bottom-0.5 left-0.5">
          <FilmIcon size={11} className="text-white" />
        </View>
      ) : null}
    </View>
  );
}

function likes(n: number): string {
  return `${n} like${n === 1 ? '' : 's'}`;
}

function PostList({ sendingKey, busy, onSend }: ListProps) {
  const { showcases, isLoading, loadFailed, refetch } = useMyShowcases();
  // Only what is up: a draft or a post taken down cannot be shared.
  const live = showcases.filter((s) => showcaseStatus(s) === 'live');
  return (
    <ListBody
      isLoading={isLoading}
      loadFailed={loadFailed}
      what="your posts"
      onRetry={() => void refetch()}
      empty="You have no published posts yet"
      emptyBody="Posts you publish from your profile can be shared here."
      emptyIcon={CARD_ICON.post}
      count={live.length}
    >
      {live.map((s) => {
        const key = `post:${s.id}`;
        const title = s.title?.trim() || 'Untitled post';
        const detail = [likes(s.likeCount), s.pieces.length > 1 ? `${s.pieces.length} pieces` : null]
          .filter(Boolean)
          .join(' · ');
        return (
          <Row
            key={s.id}
            title={title}
            detail={detail}
            lead={<PostThumb post={s} />}
            sending={sendingKey === key}
            disabled={busy}
            onPress={() => onSend(key, { kind: 'post', showcaseId: s.id })}
          />
        );
      })}
    </ListBody>
  );
}

// ─── Packages ────────────────────────────────────────────────────────────────

function packageDetail(p: MoneyPackage): string {
  const money = p.paidInFull
    ? `Paid in full · ${formatMoney(p.totalMinor)}`
    : `Paid ${formatMoney(p.receivedMinor)} · ${formatMoney(p.balanceMinor)} left`;
  return [p.clientName, money].filter(Boolean).join(' · ');
}

function PackageList({ sendingKey, busy, onSend }: ListProps) {
  const { packages, isLoading, loadFailed, refetch } = useMoneyPackages('all');
  return (
    <ListBody
      isLoading={isLoading}
      loadFailed={loadFailed}
      what="your packages"
      onRetry={() => void refetch()}
      empty="You have no packages yet"
      emptyBody="Add a package in Money to track what a client has paid."
      emptyIcon={CARD_ICON.package}
      count={packages.length}
    >
      {packages.map((p) => {
        const key = `package:${p.id}`;
        const detail = packageDetail(p);
        return (
          <Row
            key={p.id}
            title={p.title}
            detail={detail}
            icon={CARD_ICON.package}
            sending={sendingKey === key}
            disabled={busy}
            onPress={() => onSend(key, { kind: 'package', packageId: p.id })}
          />
        );
      })}
    </ListBody>
  );
}
