import { cloneElement, useState, type ReactElement } from 'react';
import { Text, View } from 'react-native';
import { router } from 'expo-router';
import { CalendarPlusIcon, CloudDownloadIcon, HandCoinsIcon, HardDriveIcon, ReceiptIcon } from 'lucide-react-native';
import { Button } from '@/components/Button';
import { HomeRow, LeadFaces, LeadTile, Panel, PanelFailed, PanelMore } from '@/components/home/HomePanel';
import { PersonFace } from '@/components/PersonFace';
import { RemoteImage } from '@/components/RemoteImage';
import { SectionHeading } from '@/components/SectionHeading';
import { Skeleton } from '@/components/Skeleton';
import {
  useAlbum,
  useApplicants,
  useAuth,
  useCollaboratorInvitations,
  useEventInvitations,
  useHireEnquiries,
  useMarkNotificationsRead,
  useMoneyEntries,
  useMoneySuggestions,
  useMyJobs,
  useNotifications,
  useUpdateMoneyEntry,
  useUsage,
} from '@/src/hooks';
import {
  bookingLabel,
  categoryLabel,
  downloadsPaused,
  formatMoney,
  todayIso,
  type AppNotification,
  type CollaboratorInvitation,
  type EventInvitation,
  type HireEnquiry,
  type JobPost,
  type MoneyEntry,
  type MoneySuggestion,
} from '@/src/api';
import { useShowsPlans } from '@/src/lib/apple-purchases';
import { formatTime } from '@/src/lib/calendar';
import { shortDate } from '@/src/lib/dates';
import { daysFrom, dayWords } from '@/src/lib/home-day';
import { goToTab } from '@/src/lib/navigation';
import { toast, toastError } from '@/src/lib/toast';
import { plural } from '@/src/lib/workspaces';

/** How many show before "Show more", so a busy day keeps the week on screen. */
const SHOWN = 4;
/** Of the money that is late; past these they are one line. */
const OWED_SHOWN = 3;

/** "Mon, Feb 1": a day in a row's small line, from a date or a moment. */
export const shortDay = (date: string): string => shortDate(date.slice(0, 10));

const netOf = (entry: MoneyEntry) => entry.amountMinor - (entry.withheldMinor ?? 0);

/**
 * Everything waiting on you, a person or a job to each line, and the button
 * that answers it. Nothing at all on a quiet day.
 *
 * It was counts — "2 hire enquiries to answer" — each opening a list to find
 * out who. Who is the part you decide on, so the row says it.
 */
export function WaitingOnYou({ now, exceptBooking }: { now: Date; exceptBooking?: string }) {
  const { user } = useAuth();
  const enabled = { enabled: !!user?.id };
  const hire = useHireEnquiries();
  const posted = useMyJobs();
  const toShoots = useEventInvitations();
  const toWorkspaces = useCollaboratorInvitations();
  const notes = useNotifications(30, enabled);
  const unpaid = useMoneyEntries({ unpaid: true, kind: 'income' }, enabled);
  const unrecorded = useMoneySuggestions(enabled);
  const { usage, storageLimitBytes, storageFraction } = useUsage(enabled);
  const [showAll, setShowAll] = useState(false);
  const [askingAgain, setAskingAgain] = useState(false);

  const enquiries = hire.pending;
  const { jobs } = posted;
  const shoots = toShoots.invitations;
  const workspaces = toWorkspaces.invitations;
  const { notifications } = notes;
  const { entries } = unpaid;
  const { suggestions } = unrecorded;

  // Lists that never arrived. With nothing said about them the panel was not
  // there at all, exactly as on a day when nothing waits.
  const missing = [hire, posted, toShoots, toWorkspaces, notes, unpaid, unrecorded].filter(
    (list) => list.loadFailed && list.data === undefined,
  );
  const askAgain = () => {
    setAskingAgain(true);
    void Promise.all(missing.map((list) => list.refetch())).finally(() => setAskingAgain(false));
  };

  const today = todayIso();
  const applied = jobs.filter((job) => job.status === 'open' && job.newApplicantCount > 0);
  const picks = newestPicks(notifications);
  const owed = entries
    // Paid on this phone a moment ago, and still in the list being asked for.
    .filter((entry) => !entry.paidOn && entry.occurredOn <= today)
    .sort((a, b) => a.occurredOn.localeCompare(b.occurredOn));
  const late = owed.slice(0, owed.length > OWED_SHOWN + 1 ? OWED_SHOWN : owed.length);
  const lateRest = owed.slice(late.length);
  const toRecord = suggestions.filter((suggestion) => suggestion.bookingId !== exceptBooking);
  const downloads = usage?.downloads;
  const paused = !!downloads && downloadsPaused(downloads);
  const downloaded = downloads?.limitBytes ? downloads.usedBytes / downloads.limitBytes : 0;

  const rows: ReactElement<{ divided?: boolean }>[] = [
    ...enquiries.map((enquiry) => <EnquiryRow key={enquiry.id} enquiry={enquiry} />),
    ...applied.map((job) => <ApplicantsRow key={job.id} job={job} />),
    ...picks.map((note) => <PicksRow key={note.id} note={note} />),
    ...shoots.map((invite) => <ShootInviteRow key={invite.id} invite={invite} />),
    ...workspaces.map((invite) => <WorkspaceInviteRow key={invite.id} invite={invite} />),
    ...late.map((entry) => <OwedRow key={entry.id} entry={entry} now={now} />),
  ];
  if (lateRest.length > 0) {
    rows.push(
      <MoneyRow
        key="owed-rest"
        title={`${lateRest.length} more still owe you`}
        sub={formatMoney(lateRest.reduce((sum, entry) => sum + netOf(entry), 0))}
      />,
    );
  }
  // Only with a ceiling: an unlimited plan has nothing to fill.
  if (storageLimitBytes && storageFraction >= 0.9) {
    rows.push(<StorageRow key="storage" percent={Math.round(storageFraction * 100)} />);
  }
  // Said before it happens: a client's screenshot was the first sign of it.
  if (paused || downloaded >= 0.8) {
    rows.push(<DownloadsRow key="downloads" paused={paused} percent={Math.round(downloaded * 100)} />);
  }
  if (toRecord.length > 0) rows.push(<RecordRow key="record" suggestions={toRecord} />);

  if (rows.length === 0 && missing.length === 0 && !askingAgain) return null;
  // One over the limit shows as itself: "Show 1 more" would take the same row.
  const collapsed = !showAll && rows.length > SHOWN + 1;
  const shown = collapsed ? rows.slice(0, SHOWN) : rows;

  return (
    <Panel>
      <SectionHeading
        className="px-5"
        right={
          rows.length > 0 ? (
            <View
              accessible
              accessibilityLabel={`${rows.length} waiting`}
              className="min-w-[20px] min-h-[20px] px-1.5 rounded-full bg-action items-center justify-center"
            >
              <Text maxFontSizeMultiplier={1.3} className="text-action-foreground text-eyebrow font-bold">
                {rows.length}
              </Text>
            </View>
          ) : undefined
        }
      >
        Waiting on you
      </SectionHeading>
      {shown.map((row, i) => cloneElement(row, { divided: i > 0 }))}
      {collapsed ? <PanelMore label={`Show ${rows.length - SHOWN} more`} onPress={() => setShowAll(true)} /> : null}
      {missing.length > 0 ? (
        <PanelFailed divided={rows.length > 0} what={rows.length > 0 ? 'the rest' : 'what is waiting'} onRetry={askAgain} />
      ) : askingAgain ? (
        <View className="mx-5 min-h-[52px] justify-center" accessible accessibilityLabel="Loading what is waiting">
          <Skeleton style={{ width: '60%', height: 14 }} />
        </View>
      ) : null}
    </Panel>
  );
}

function EnquiryRow({ enquiry, divided }: { enquiry: HireEnquiry; divided?: boolean }) {
  const open = () => router.push('/friends/enquiries');
  return (
    <HomeRow
      divided={divided}
      lead={<PersonFace name={enquiry.personName} url={enquiry.personAvatarUrl} size={46} />}
      title={`${enquiry.personName} wants to hire you`}
      sub={
        [enquiry.eventDate && shortDay(enquiry.eventDate), enquiry.roleWanted, enquiry.budget]
          .filter(Boolean)
          .join(' · ') || enquiry.message
      }
      onPress={open}
      end={<Button size="sm" label="Reply" accessibilityLabel={`Reply to ${enquiry.personName}`} onPress={open} />}
    />
  );
}

function ApplicantsRow({ job, divided }: { job: JobPost; divided?: boolean }) {
  const { applications } = useApplicants(job.id);
  const waiting = applications.filter((application) => application.status === 'new');
  const n = job.newApplicantCount;
  const open = () => goToTab('/(app)/(tabs)/jobs?tab=posted');
  return (
    <HomeRow
      divided={divided}
      lead={
        <LeadFaces
          people={(waiting.length > 0 ? waiting : applications)
            .slice(0, n)
            .map((person) => ({ name: person.personName, url: person.personAvatarUrl }))}
        />
      }
      title={n === 1 && waiting[0] ? `${waiting[0].personName} applied` : `${plural(n, 'person', 'people')} applied`}
      sub={[job.title, job.eventDate && shortDay(job.eventDate)].filter(Boolean).join(', ')}
      onPress={open}
      end={
        <Button
          size="sm"
          label={n === 1 ? 'See' : 'See them'}
          accessibilityLabel={`See who applied for ${job.title}`}
          onPress={open}
        />
      }
    />
  );
}

/** One line per album, however many times its client pressed Send. */
function newestPicks(notifications: AppNotification[]): AppNotification[] {
  const seen = new Set<unknown>();
  return notifications.filter((note) => {
    if (note.readAt || note.topic !== 'client-picks' || !note.data?.albumId) return false;
    if (seen.has(note.data.albumId)) return false;
    seen.add(note.data.albumId);
    return true;
  });
}

function PicksRow({ note, divided }: { note: AppNotification; divided?: boolean }) {
  const albumId = String(note.data.albumId);
  const { data: album } = useAlbum(albumId);
  const markRead = useMarkNotificationsRead();
  // The count is only in the sentence: "42 files chosen from “Santos”."
  const chosen = /^\d+/.exec(note.body)?.[0];
  const open = () => {
    markRead.mutate([note.id]);
    router.push(`/albums/${albumId}?picked=1`);
  };
  return (
    <HomeRow
      divided={divided}
      lead={
        album?.cover_url ? (
          <RemoteImage source={{ uri: album.cover_url }} style={{ width: 46, height: 46, borderRadius: 14 }} />
        ) : (
          <LeadTile icon={CloudDownloadIcon} />
        )
      }
      title={album ? `The ${album.name} picks are in` : note.title}
      sub={album && chosen ? `${chosen} of ${plural(album.item_count, 'file')} chosen` : note.body}
      onPress={open}
      end={
        <Button size="sm" label="Open" accessibilityLabel={`Open the picks${album ? ` for ${album.name}` : ''}`} onPress={open} />
      }
    />
  );
}

function ShootInviteRow({ invite, divided }: { invite: EventInvitation; divided?: boolean }) {
  const open = () => goToTab('/(app)/(tabs)/schedule');
  return (
    <HomeRow
      divided={divided}
      lead={<LeadTile icon={CalendarPlusIcon} />}
      title={`${invite.inviter_name} invited you to ${invite.title}`}
      sub={[shortDay(invite.event_date), formatTime(invite.event_time), invite.location].filter(Boolean).join(' · ')}
      onPress={open}
      end={<Button size="sm" label="Answer" accessibilityLabel={`Answer ${invite.inviter_name} about ${invite.title}`} onPress={open} />}
    />
  );
}

function WorkspaceInviteRow({ invite, divided }: { invite: CollaboratorInvitation; divided?: boolean }) {
  const who = invite.inviter_name ?? 'Someone';
  const what = invite.workspace_name ?? 'a workspace';
  const open = () => goToTab('/(app)/(tabs)/workspaces');
  return (
    <HomeRow
      divided={divided}
      lead={<PersonFace name={who} url={invite.inviter_avatar_url} size={46} />}
      title={`${who} wants you on ${what}`}
      sub={invite.albums?.length ? `With ${plural(invite.albums.length, 'album')}` : 'Workspace invitation'}
      onPress={open}
      end={<Button size="sm" label="Answer" accessibilityLabel={`Answer ${who} about ${what}`} onPress={open} />}
    />
  );
}

/** Marks it paid today, on the spot, with the way back in the toast. */
function OwedRow({ entry, now, divided }: { entry: MoneyEntry; now: Date; divided?: boolean }) {
  const update = useUpdateMoneyEntry();
  const name = entry.counterparty || categoryLabel(entry.kind, entry.category);
  const days = -daysFrom(entry.occurredOn, now);
  // Promises, not mutate's callbacks: the row leaves the list on the tap, and
  // a component that has gone is never told that its save failed.
  const markPaid = () => {
    const saved = update.mutateAsync({ id: entry.id, paidOn: todayIso() }).then(
      () => true,
      (error) => {
        toastError('Couldn’t mark it paid', error, markPaid);
        return false;
      },
    );
    toast({
      text: `${name} marked paid today`,
      action: {
        label: 'Undo',
        onPress: async () => {
          // After the save it undoes, or the two could land the wrong way round.
          if (!(await saved)) return;
          await update
            .mutateAsync({ id: entry.id, paidOn: null })
            .catch((error) => toastError('Couldn’t undo that', error));
        },
      },
    });
  };
  return (
    <HomeRow
      divided={divided}
      lead={<LeadTile icon={HandCoinsIcon} />}
      title={`${name} owes ${formatMoney(netOf(entry))}`}
      sub={days === 0 ? 'Due today' : days === 1 ? 'Due yesterday' : `Due ${days} days ago`}
      onPress={() => router.push({ pathname: '/money/new', params: { edit: entry.id } })}
      end={<Button size="sm" label="Mark paid" accessibilityLabel={`Mark ${name} paid`} onPress={markPaid} />}
    />
  );
}

function MoneyRow({ title, sub, divided }: { title: string; sub: string; divided?: boolean }) {
  const open = () => router.push('/money');
  return (
    <HomeRow
      divided={divided}
      lead={<LeadTile icon={HandCoinsIcon} />}
      title={title}
      sub={sub}
      onPress={open}
      end={<Button size="sm" label="Open" accessibilityLabel="Open Money" onPress={open} />}
    />
  );
}

function StorageRow({ percent, divided }: { percent: number; divided?: boolean }) {
  // Plans only where one can be bought: see useShowsPlans.
  const showsPlans = useShowsPlans();
  const open = () => router.push(showsPlans ? '/settings/storage/plans' : '/settings/storage');
  return (
    <HomeRow
      divided={divided}
      lead={<LeadTile icon={HardDriveIcon} tone="destructive" />}
      title={`Your storage is ${percent}% full`}
      sub="Uploads stop when it runs out"
      onPress={open}
      end={<Button size="sm" label="Open" accessibilityLabel="Open storage" onPress={open} />}
    />
  );
}

function DownloadsRow({ paused, percent, divided }: { paused: boolean; percent: number; divided?: boolean }) {
  const open = () => router.push('/settings/storage');
  return (
    <HomeRow
      divided={divided}
      lead={<LeadTile icon={CloudDownloadIcon} tone="destructive" />}
      title={paused ? 'Client downloads are paused' : `Client downloads are ${percent}% used`}
      sub={paused ? 'This month’s allowance is used up' : 'They pause when this month’s run out'}
      onPress={open}
      end={<Button size="sm" label="Open" accessibilityLabel="Open storage and downloads" onPress={open} />}
    />
  );
}

function RecordRow({ suggestions, divided }: { suggestions: MoneySuggestion[]; divided?: boolean }) {
  const only = suggestions.length === 1 ? suggestions[0] : null;
  const open = () => (only ? recordBooking(only.bookingId) : router.push('/money'));
  return (
    <HomeRow
      divided={divided}
      lead={<LeadTile icon={ReceiptIcon} />}
      title={only ? recordTitle(only) : `${suggestions.length} bookings to record`}
      sub={only ? bookingLabel(only) : 'In Money'}
      onPress={open}
      end={
        <Button
          size="sm"
          label={only ? 'Record' : 'Open'}
          accessibilityLabel={only ? recordTitle(only) : 'Open bookings to record'}
          onPress={open}
        />
      }
    />
  );
}

export const recordTitle = (suggestion: MoneySuggestion): string =>
  suggestion.amountMinor === null
    ? 'Record what you agreed'
    : `Record the ${formatMoney(suggestion.amountMinor)}`;

export const recordBooking = (bookingId: string): void =>
  router.push({ pathname: '/money/new', params: { booking: bookingId } });

/** For the week: "Tomorrow", "Saturday", and past it "Thu, Jan 14". */
export function dayLabel(date: string, now: Date): string {
  const days = daysFrom(date, now);
  if (days < -1 || days > 6) return shortDay(date);
  const words = dayWords(date, now).replace(/^on /, '');
  return words.charAt(0).toUpperCase() + words.slice(1);
}
