import { View, Text, Pressable, Alert, RefreshControl } from 'react-native';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import {
  useApplicants,
  useDeleteJob,
  useBookings,
  useMyApplications,
  useMyJobs,
  useRespondToApplication,
  usePendingApplicants,
  useSetJobStatus,
  useTheme,
  useWithdrawApplication,
} from '@/src/hooks';
import Animated from 'react-native-reanimated';
import { useChromeScroll, useTabTop } from '@/src/providers/ChromeProvider';
import {
  budgetLabel,
  isRoleFilled,
  roleBudgetLabel,
  type JobApplication,
  type JobPost,
} from '@/src/api';
import { APPLICATION_LABEL, jobDate } from '@/src/lib/jobs-format';
import { CARD_GAP, PAGE_MARGIN } from '@/src/lib/layout';
import { toastError } from '@/src/lib/toast';
import { JobsFeed } from '@/components/JobsFeed';
import { PageTabs } from '@/components/PageTabs';
import { Button, IconButton, TextButton } from '@/components/Button';
import { useConfirm } from '@/components/ConfirmSheet';
import { EmptyState } from '@/components/EmptyState';
import { FormCard } from '@/components/Form';
import { PersonFace } from '@/components/PersonFace';
import { CardListSkeleton, RowsSkeleton } from '@/components/Skeleton';
import { useTabObstruction } from '@/components/TabScreen';
import { BookingsList, bookingStanding } from '@/components/BookingsList';
import { PersonSafetySheet } from '@/components/PersonSafetySheet';
import { ActionSheet, Pill } from '@/components/WorkspaceBits';
import { BriefcaseIcon, ChevronDownIcon, ChevronUpIcon, EllipsisIcon, MessageCircleIcon } from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { LoadFailed } from '@/components/LoadFailed';
import { PALETTES } from '@/theme';

cssInterop(ChevronDownIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(ChevronUpIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });

const STATUS_LABEL: Record<JobPost['status'], string> = {
  open: 'Open', filled: 'Filled', closed: 'Closed', expired: 'Ended',
};

/** How long a Decline waits, with Undo, before it is sent and they are told. */
const DECLINE_UNDO_MS = 5000;

export type JobsTab = 'browse' | 'posted' | 'applied' | 'bookings';

/**
 * Browse, Posted, Applied and Bookings.
 *
 * Which one shows belongs to whoever hosts this (the Jobs tab keeps it in the
 * address, so a notification can pick it). Each stays mounted once opened, so
 * moving between them keeps the board's filters, search and scroll — they
 * were thrown away on every switch.
 *
 * No header and no SafeAreaView: the host owns those.
 */
export function JobsTabs({
  tab,
  onTabChange,
  focusPostId,
  bottomPadding = 40,
}: {
  tab: JobsTab;
  onTabChange: (tab: JobsTab) => void;
  /** A post to open with its applicants showing — where a new application lands. */
  focusPostId?: string;
  bottomPadding?: number;
}) {
  const { jobs } = useMyJobs();
  const [visited, setVisited] = useState<Record<JobsTab, boolean>>({
    browse: tab === 'browse',
    posted: tab === 'posted',
    applied: tab === 'applied',
    bookings: tab === 'bookings',
  });
  useEffect(() => {
    setVisited((current) => (current[tab] ? current : { ...current, [tab]: true }));
  }, [tab]);

  // Summed from posts already loaded, so this costs no extra request. Only
  // open posts: an ended post has nobody left to answer.
  const waiting = jobs.reduce((n, job) => n + (job.status === 'open' ? job.newApplicantCount : 0), 0);

  const pane = (key: JobsTab, node: React.ReactNode) =>
    visited[key] ? (
      <View key={key} className="flex-1" style={tab === key ? undefined : { display: 'none' }}>
        {node}
      </View>
    ) : null;

  return (
    <View className="flex-1">
      {/* The screen's pages, as your own page's are: words with a line under
          the one you are on. Posted carries how many applicants are waiting,
          which was a dot that said only that somebody was. */}
      <PageTabs<JobsTab>
        tabs={[
          { key: 'browse', label: 'Browse' },
          {
            key: 'posted',
            label: 'Posted',
            badge: waiting,
            accessibilityLabel: waiting > 0 ? 'Posted' : `Posted, ${jobs.length}`,
          },
          { key: 'applied', label: 'Applied', accessibilityLabel: 'Your applications' },
          // Beside the jobs, as on the web: a booking is where one ends up.
          { key: 'bookings', label: 'Bookings' },
        ]}
        value={tab}
        onChange={onTabChange}
      />

      {pane('browse', <JobsFeed bottomPadding={bottomPadding} />)}
      {pane('posted', <Posted bottom={bottomPadding} focusPostId={focusPostId} />)}
      {pane('applied', <MyApplications bottom={bottomPadding} onBrowse={() => onTabChange('browse')} />)}
      {pane('bookings', <BookingsList bottomPadding={bottomPadding} />)}
    </View>
  );
}

function Posted({ bottom, focusPostId }: { bottom: number; focusPostId?: string }) {
  const onScroll = useChromeScroll();
  // Tapping this tab again goes back to the top (board 281).
  const topRef = useTabTop();
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const { jobs, isLoading, loadFailed, refetch } = useMyJobs();
  const [refreshing, setRefreshing] = useState(false);

  const onRefresh = async () => {
    setRefreshing(true);
    await refetch();
    setRefreshing(false);
  };

  if (isLoading && jobs.length === 0) return <CardListSkeleton count={3} />;
  if (loadFailed && jobs.length === 0) return <LoadFailed what="your posts" onRetry={() => refetch()} />;
  if (jobs.length === 0) {
    return (
      <Empty
        title="You have not posted a job yet"
        body="Say what you need doing, when, and roughly what you are paying. It goes on the board and the people who do that work can find it."
        cta="Post a job"
        onPress={() => router.push('/jobs/new')}
      />
    );
  }

  return (
    <Animated.ScrollView
      ref={topRef}
      onScroll={onScroll}
      scrollEventThrottle={16}
      contentContainerStyle={{ paddingHorizontal: PAGE_MARGIN, paddingTop: CARD_GAP, paddingBottom: bottom, gap: CARD_GAP }}
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={palette.primary} />
      }
    >
      {jobs.map((job) => (
        <JobRow key={job.id} job={job} startOpen={job.id === focusPostId} />
      ))}
    </Animated.ScrollView>
  );
}

/**
 * Where an accepted application actually leads.
 *
 * Without it "accepted" is a status and nothing else — no role, no date, no
 * rate either side can point at.
 */
function BookingLink({ applicationId }: { applicationId: string }) {
  const { bookings } = useBookings();
  const booking = bookings.find((b) => b.applicationId === applicationId);
  if (!booking) return null;

  return (
    <Button
      tone="quiet"
      label={`Booking · ${bookingStanding(booking).label.toLowerCase()}`}
      onPress={() => router.push(`/bookings/${booking.id}`)}
      className="self-start"
    />
  );
}

function JobRow({ job, startOpen }: { job: JobPost; startOpen: boolean }) {
  const [open, setOpen] = useState(startOpen && job.applicantCount > 0);
  const [menuOpen, setMenuOpen] = useState(false);
  /** Asking the server how many people an action would answer, before asking you. */
  const [checking, setChecking] = useState(false);
  const confirm = useConfirm();
  const setStatus = useSetJobStatus();
  const remove = useDeleteJob();
  const pending = usePendingApplicants();
  // A push for a new application opens this post with its applicants shown.
  useEffect(() => {
    if (startOpen && job.applicantCount > 0) setOpen(true);
  }, [startOpen, job.applicantCount]);

  /**
   * Ending a post ends other people's applications.
   *
   * The confirmation names how many, fetched at the moment of asking — "are
   * you sure" does not tell somebody they are about to decline four people.
   * The tap used to wait on that count with nothing showing, and a second tap
   * asked it twice.
   */
  const end = async (status: 'filled' | 'closed') => {
    if (checking) return;
    setChecking(true);
    let waiting = 0;
    try {
      waiting = (await pending.mutateAsync(job.id)).count;
    } catch {
      // Ask anyway, just without the number.
    } finally {
      setChecking(false);
    }
    confirm.ask({
      title: status === 'filled' ? 'Mark this filled?' : 'Close this post?',
      message: waiting
        ? `${waiting} ${waiting === 1 ? 'person is' : 'people are'} still waiting to hear back. They will be told the role is taken.`
        : 'It will stop taking applications.',
      confirmLabel: status === 'filled' ? 'Mark filled' : 'Close post',
      busyLabel: status === 'filled' ? 'Marking…' : 'Closing…',
      tone: 'main',
      onConfirm: () => setStatus.mutateAsync({ id: job.id, status }),
    });
  };

  /**
   * Deleting is worse than ending, and asked less.
   *
   * Filling declines the people waiting; deleting erases them — every
   * application at any status, and every booking made from one, by cascade.
   */
  const destroy = async () => {
    if (checking) return;
    setChecking(true);
    let cost = { applications: 0, bookings: 0 };
    try {
      cost = await pending.mutateAsync(job.id);
    } catch {
      // Ask anyway, just without the numbers.
    } finally {
      setChecking(false);
    }

    // A post somebody is booked on is not deleted (the server refuses: it
    // would erase the booking without telling them). Say so, and offer the
    // thing that keeps their booking. An Alert, because closing asks its own
    // question next, and iOS drops a sheet opened while the last is leaving.
    if (cost.bookings > 0) {
      Alert.alert(
        `Close “${job.title}” instead?`,
        cost.bookings === 1
          ? 'Somebody is booked on this post, and deleting it would delete their booking without telling them. Closing it takes it off the board and keeps the booking. To end the booking, cancel it from Bookings.'
          : `${cost.bookings} people are booked on this post, and deleting it would delete their bookings without telling them. Closing it takes it off the board and keeps the bookings. To end one, cancel it from Bookings.`,
        [
          { text: 'Keep it', style: 'cancel' },
          ...(job.status === 'open' ? [{ text: 'Close the post', onPress: () => void end('closed') }] : []),
        ],
      );
      return;
    }

    confirm.ask({
      title: `Delete “${job.title}”?`,
      message: cost.applications
        ? `This also deletes ${cost.applications} application${cost.applications === 1 ? '' : 's'}, for good. The people who applied lose their copy as well.`
        : 'This cannot be undone.',
      onConfirm: () => remove.mutateAsync(job.id),
    });
  };

  const reopen = () =>
    setStatus.mutate({ id: job.id, status: 'open' }, {
      onError: (e) => toastError("Couldn't reopen it", e, reopen),
    });

  /*
   * The post's actions in one menu. Count, "N new", Edit, Mark filled, Close
   * and the bin came to about 350 pt on a 303 pt card, and the last two were
   * pushed off its edge.
   */
  const actions: { label: string; destructive?: boolean; onPress: () => void }[] = [];
  if (job.status === 'open') {
    // Editing keeps the applications; deleting to fix a typo did not.
    actions.push({ label: 'Edit post', onPress: () => router.push(`/jobs/new?edit=${job.slug}`) });
    actions.push({ label: 'Mark filled', onPress: () => void end('filled') });
    actions.push({ label: 'Close post', onPress: () => void end('closed') });
  } else if (job.status !== 'expired') {
    // Reopening was never offered, so a misclicked "Mark filled" was
    // irreversible from the UI even though the API allows it.
    actions.push({ label: 'Reopen', onPress: reopen });
  }
  actions.push({ label: 'Delete post', destructive: true, onPress: () => void destroy() });

  const budget = budgetLabel(job.budgetMin, job.budgetMax);
  const live = job.status === 'open';
  const facts = [job.location, budget, `${job.applicantCount} applied`].filter(Boolean);

  return (
    <FormCard>
      <View className="p-4 gap-3">
        <View className="flex-row items-start gap-3">
          {/* Your own post opens, like anybody else's: it was the one card on
              the board that did nothing when tapped. */}
          <Pressable
            onPress={() => router.push(`/jobs/${job.slug}`)}
            accessibilityRole="button"
            accessibilityLabel={`${[job.title, ...facts].join(', ')}. Open the post.`}
            className="flex-1 min-w-0 min-h-[44px] active:opacity-60"
          >
            <Text className="text-foreground text-control font-semibold">{job.title}</Text>
            <Text className="text-muted-foreground text-meta mt-0.5">{facts.join(' · ')}</Text>
          </Pressable>
          <View className="pt-0.5">
            <Pill tone={live ? 'primary' : 'muted'}>{STATUS_LABEL[job.status]}</Pill>
          </View>
        </View>

        {/* Which roles are still going, on the poster's own row. Only the names
            once the post is over: "Editor · open" sat beside "Ended". */}
        {job.rolesWanted.length > 0 && (
          <View className="flex-row flex-wrap gap-2">
            {job.rolesWanted.map((r) => {
              const filled = isRoleFilled(job, r);
              return (
                <Pill key={r} tone={live && !filled ? 'primary' : 'muted'}>
                  {live ? `${r} · ${filled ? 'filled' : 'open'}` : r}
                </Pill>
              );
            })}
          </View>
        )}

        <View className="flex-row items-center gap-2">
          {job.applicantCount === 0 ? (
            <Text className="text-muted-foreground text-meta">No applicants yet</Text>
          ) : (
            <Pressable
              className="min-h-[44px] flex-row items-center gap-1.5 pr-2 active:opacity-60"
              accessibilityRole="button"
              accessibilityState={{ expanded: open }}
              accessibilityLabel={`${job.applicantCount} applicants${job.newApplicantCount > 0 ? `, ${job.newApplicantCount} new` : ''}. ${open ? 'Hide' : 'Show'} them.`}
              onPress={() => setOpen((v) => !v)}
            >
              {/* Two icons, not one turned over: the turn reached the line
                  inside the icon too, and the arrow went out of sight. */}
              {open ? (
                <ChevronUpIcon size={16} className="text-primary" />
              ) : (
                <ChevronDownIcon size={16} className="text-primary" />
              )}
              <Text className="text-primary text-meta font-semibold">
                {`${job.applicantCount} applicant${job.applicantCount === 1 ? '' : 's'}`}
              </Text>
              {/* Only on a post still open: an ended one has nobody left to answer. */}
              {live && job.newApplicantCount > 0 && (
                <View className="rounded-full px-2 py-0.5 bg-action">
                  <Text className="text-action-foreground text-eyebrow font-bold">
                    {job.newApplicantCount} new
                  </Text>
                </View>
              )}
            </Pressable>
          )}

          <IconButton
            icon={EllipsisIcon}
            tone="muted"
            label={`Actions for ${job.title}`}
            busy={checking}
            onPress={() => setMenuOpen(true)}
            className="ml-auto -mr-2"
          />
        </View>

        {open && <Applicants job={job} />}

        <ActionSheet
          visible={menuOpen}
          title={job.title}
          actions={actions}
          onClose={() => setMenuOpen(false)}
        />
        {confirm.element}
      </View>
    </FormCard>
  );
}

function Applicants({ job }: { job: JobPost }) {
  const { applications, isLoading, loadFailed, refetch } = useApplicants(job.id);
  const respond = useRespondToApplication();
  const confirm = useConfirm();
  /** The applicant whose More menu is open. */
  const [safetyFor, setSafetyFor] = useState<JobApplication | null>(null);

  /*
   * Declines wait, with Undo. A decline tells somebody they were not chosen,
   * and it went on one tap with no way back. Leaving the list sends any
   * still waiting rather than dropping them.
   */
  const [declining, setDeclining] = useState<Record<string, true>>({});
  const timers = useRef(new Map<string, { timer: ReturnType<typeof setTimeout>; name: string }>());
  /*
   * mutateAsync, not per-call callbacks: those are dropped once the list has
   * closed, and a decline that failed then said nothing. They were simply back
   * as undecided later.
   */
  const answer = (id: string, name: string, status: 'shortlisted' | 'declined'): Promise<unknown> =>
    respond.mutateAsync({ id, status }).catch((e) =>
      toastError(
        status === 'declined' ? `Couldn't decline ${name}` : `Couldn't shortlist ${name}`,
        e,
        () => void answer(id, name, status),
      ),
    );
  useEffect(() => {
    const pendingTimers = timers.current;
    return () => {
      // Sent now rather than lost.
      pendingTimers.forEach(({ timer, name }, id) => {
        clearTimeout(timer);
        void answer(id, name, 'declined');
      });
      pendingTimers.clear();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const stopDeclining = (id: string) =>
    setDeclining((current) => {
      if (!current[id]) return current;
      const next = { ...current };
      delete next[id];
      return next;
    });
  const decline = (id: string, name: string) => {
    setDeclining((current) => ({ ...current, [id]: true }));
    const timer = setTimeout(() => {
      timers.current.delete(id);
      void answer(id, name, 'declined').finally(() => stopDeclining(id));
    }, DECLINE_UNDO_MS);
    timers.current.set(id, { timer, name });
  };
  const undo = (id: string) => {
    const waiting = timers.current.get(id);
    if (waiting) clearTimeout(waiting.timer);
    timers.current.delete(id);
    stopDeclining(id);
  };

  /*
   * Accepting asks first, and says what it is agreeing to: Accept made a
   * booking, a connection and a chat on one tap.
   */
  const accept = (app: JobApplication) => {
    const rate = app.role ? roleBudgetLabel(job.roleBudgets, app.role) : budgetLabel(job.budgetMin, job.budgetMax);
    const as = app.role ? ` as ${app.role}` : '';
    let chat: string | null | undefined;
    confirm.ask({
      title: `Hire ${app.personName}${as}?`,
      message: [
        rate ? `At ${rate}, which you can change on the booking.` : 'You set the rate on the booking.',
        `This books them for “${job.title}”, connects you, and opens a chat with them.`,
      ].join(' '),
      cancelLabel: 'Not yet',
      confirmLabel: 'Hire',
      busyLabel: 'Hiring…',
      tone: 'main',
      onConfirm: async () => {
        chat = (await respond.mutateAsync({ id: app.id, status: 'accepted' })).conversationId;
      },
      onDone: () => {
        if (chat) router.push(`/chat/${chat}`);
      },
    });
  };

  if (isLoading) {
    return <RowsSkeleton count={2} label="Loading applicants" className="" />;
  }

  // An empty list read as "nobody applied" when the list had failed to load.
  if (loadFailed && applications.length === 0) {
    return <LoadFailed what="the applicants" onRetry={() => refetch()} compact />;
  }

  const live = job.status === 'open';

  return (
    <View className="gap-3 border-t border-border/40 pt-4">
      {applications.map((app) => {
        const waitingOnYou = app.status !== 'accepted' && app.status !== 'declined';
        // Booking a role twice is refused now; offering it was the bug.
        const roleTaken = !!app.role && isRoleFilled(job, app.role);
        const beingDeclined = !!declining[app.id];
        const canHire = live && !roleTaken;
        const canShortlist = canHire && app.status !== 'shortlisted';
        const shortlisting =
          respond.isPending && respond.variables?.id === app.id && respond.variables.status === 'shortlisted';
        return (
          <View key={app.id} className="bg-background rounded-[14px] p-4 gap-2">
            <View className="flex-row items-center gap-2">
              <Pressable
                onPress={app.personHandle ? () => router.push(`/u/${app.personHandle}`) : undefined}
                disabled={!app.personHandle}
                accessibilityRole={app.personHandle ? 'button' : undefined}
                accessibilityLabel={app.personHandle ? `${app.personName}'s profile` : app.personName}
                className="flex-1 min-w-0 min-h-[44px] flex-row items-center gap-3 active:opacity-60"
              >
                <PersonFace name={app.personName} url={app.personAvatarUrl} size={36} />
                <View className="flex-1 min-w-0">
                  <Text
                    className={`text-body font-semibold ${app.personHandle ? 'text-primary' : 'text-foreground'}`}
                    numberOfLines={1}
                  >
                    {app.personName}
                  </Text>
                  <Text className="text-muted-foreground text-meta" numberOfLines={1}>
                    {app.personRoles.join(', ') || 'No roles listed'}
                  </Text>
                </View>
              </Pressable>
              {/* An applicant is usually a stranger, and the application is the
                  only thing on this screen that names them. */}
              <IconButton
                icon={EllipsisIcon}
                tone="muted"
                label={`More options for ${app.personName}`}
                onPress={() => setSafetyFor(app)}
                className="-mr-2"
              />
            </View>

            {/* What they applied for, which on a post wanting three roles is
                the first thing you need, and how you answered. Under the name:
                beside it, the two left a name no room at all. */}
            {(app.role || app.status !== 'new') && (
              <View className="flex-row flex-wrap gap-2">
                {app.role && <Pill tone="muted">{app.role}</Pill>}
                {app.status !== 'new' && (
                  <Pill tone={app.status === 'accepted' ? 'success' : 'muted'}>
                    {/* To the poster it is a hire, as the button says (board 325). */}
                    {app.status === 'accepted' ? 'Hired' : (APPLICATION_LABEL[app.status] ?? app.status)}
                  </Pill>
                )}
              </View>
            )}

            {/* Older applications carry a message; newer ones lean on the
                portfolio, which says more than the paragraph did. */}
            {app.message ? (
              <Text className="text-muted-foreground text-meta">{app.message}</Text>
            ) : app.personHandle ? (
              <TextButton
                small
                label="See their work"
                onPress={() => router.push(`/u/${app.personHandle}`)}
                className="self-start"
              />
            ) : (
              <Text className="text-muted-foreground text-meta">
                They have not published a profile yet.
              </Text>
            )}

            {waitingOnYou && beingDeclined ? (
              <View className="flex-row items-center gap-2 rounded-[14px] bg-muted pl-4">
                <Text className="flex-1 text-foreground text-meta py-2">
                  Declined. They will be told in a moment.
                </Text>
                <TextButton
                  small
                  label="Undo"
                  accessibilityLabel={`Undo declining ${app.personName}`}
                  onPress={() => undo(app.id)}
                  className="px-4"
                />
              </View>
            ) : waitingOnYou ? (
              <>
                {live && roleTaken && (
                  <Text className="text-muted-foreground text-meta">
                    {app.role} is booked. Cancel that booking to hire someone else.
                  </Text>
                )}
                {/* Side by side where the three fit; on a narrow phone, or at a
                    large text size, Hire takes the line below. A post that has
                    ended takes no one on: only Decline, which answers them. Nor
                    a role somebody already holds. */}
                <View className="flex-row flex-wrap gap-2">
                  <Button
                    tone="quiet"
                    label="Decline"
                    accessibilityLabel={`Decline ${app.personName}`}
                    disabled={respond.isPending}
                    onPress={() => decline(app.id, app.personName)}
                    className={canHire ? 'grow' : ''}
                  />
                  {canShortlist && (
                    <Button
                      tone="quiet"
                      label="Shortlist"
                      accessibilityLabel={`Shortlist ${app.personName}`}
                      busy={shortlisting && 'Saving…'}
                      disabled={respond.isPending}
                      onPress={() => void answer(app.id, app.personName, 'shortlisted')}
                      className="grow"
                    />
                  )}
                  {canHire && (
                    <Button
                      label="Hire"
                      accessibilityLabel={`Hire ${app.personName}`}
                      disabled={respond.isPending}
                      onPress={() => accept(app)}
                      className="grow"
                    />
                  )}
                </View>
              </>
            ) : null}

            {app.status === 'accepted' && <BookingLink applicationId={app.id} />}
            {app.status === 'accepted' && app.conversationId && (
              <OpenChat conversationId={app.conversationId} />
            )}
          </View>
        );
      })}

      {confirm.element}
      {/* By application: the row carries no account id. */}
      <PersonSafetySheet
        visible={!!safetyFor}
        onClose={() => setSafetyFor(null)}
        name={safetyFor?.personName ?? ''}
        target={safetyFor ? { applicationId: safetyFor.id } : null}
        source="applicants"
      />
    </View>
  );
}

function OpenChat({ conversationId }: { conversationId: string }) {
  return (
    <TextButton
      small
      icon={MessageCircleIcon}
      label="Open chat"
      onPress={() => router.push(`/chat/${conversationId}`)}
      className="self-start"
    />
  );
}

function MyApplications({ bottom, onBrowse }: { bottom: number; onBrowse: () => void }) {
  const onScroll = useChromeScroll();
  // Tapping this tab again goes back to the top (board 281).
  const topRef = useTabTop();
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const { applications, isLoading, loadFailed, refetch } = useMyApplications();
  const withdraw = useWithdrawApplication();
  const confirm = useConfirm();
  const [refreshing, setRefreshing] = useState(false);

  const confirmWithdraw = (app: JobApplication) =>
    confirm.ask({
      title: 'Withdraw this application?',
      message: `${app.postTitle} will no longer show you as an applicant. You can apply again while it is open.`,
      cancelLabel: 'Keep it',
      confirmLabel: 'Withdraw',
      busyLabel: 'Withdrawing…',
      onConfirm: () => withdraw.mutateAsync(app.id),
    });

  const onRefresh = async () => {
    setRefreshing(true);
    await refetch();
    setRefreshing(false);
  };

  if (isLoading && applications.length === 0) return <CardListSkeleton count={3} />;
  if (loadFailed && applications.length === 0) {
    return <LoadFailed what="your applications" onRetry={() => refetch()} />;
  }
  if (applications.length === 0) {
    return (
      <Empty
        title="You have not applied to anything yet"
        body="The board is public — browse what people are hiring for and apply in a couple of lines."
        cta="Browse jobs"
        onPress={onBrowse}
      />
    );
  }

  return (
    <Animated.ScrollView
      ref={topRef}
      onScroll={onScroll}
      scrollEventThrottle={16}
      contentContainerStyle={{ paddingHorizontal: PAGE_MARGIN, paddingTop: CARD_GAP, paddingBottom: bottom, gap: CARD_GAP }}
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={palette.primary} />
      }
    >
      {applications.map((app) => {
        /*
         * What happened to the post is the answer once it has ended, so it is
         * what the row says. The status comes from the server as everybody
         * sees it — a post past its date reads ended, not open — so a Withdraw
         * is no longer offered on a post that would not open. A post you were
         * hired on always opens.
         */
        const postGone = app.postStatus !== 'open';
        const unanswered = app.status === 'new' || app.status === 'shortlisted';
        const label =
          postGone && unanswered ? POST_ENDED_LABEL[app.postStatus] : APPLICATION_LABEL[app.status];
        const opens = app.status === 'accepted' || !postGone;
        return (
          <FormCard key={app.id}>
            <View className="p-4 gap-3">
              <View className="flex-row items-start gap-3">
                <Pressable
                  className="flex-1 min-w-0 min-h-[44px] active:opacity-60"
                  disabled={!opens}
                  accessibilityRole={opens ? 'button' : undefined}
                  onPress={() => router.push(`/jobs/${app.postSlug}`)}
                >
                  <Text className="text-foreground text-control font-semibold">{app.postTitle}</Text>
                  <Text className="text-muted-foreground text-meta mt-0.5">
                    {[app.role, `Applied ${jobDate(app.createdAt)}`].filter(Boolean).join(' · ')}
                  </Text>
                </Pressable>
                <View className="pt-0.5">
                  <Pill tone={app.status === 'accepted' ? 'success' : 'muted'}>{label}</Pill>
                </View>
              </View>

              {app.message && (
                <Text className="text-muted-foreground text-meta">{app.message}</Text>
              )}

              {unanswered && !postGone && (
                <Button
                  tone="quiet"
                  label="Withdraw"
                  accessibilityLabel={`Withdraw from ${app.postTitle}`}
                  onPress={() => confirmWithdraw(app)}
                  className="self-start"
                />
              )}

              {app.status === 'accepted' && <BookingLink applicationId={app.id} />}
              {app.status === 'accepted' && app.conversationId && (
                <OpenChat conversationId={app.conversationId} />
              )}
            </View>
          </FormCard>
        );
      })}
      {confirm.element}
    </Animated.ScrollView>
  );
}

/** What an unanswered application says once its post has ended. */
const POST_ENDED_LABEL: Record<string, string> = {
  open: 'Applied',
  filled: 'Post filled',
  closed: 'Post closed',
  expired: 'Post ended',
};

function Empty({
  title, body, cta, onPress,
}: {
  title: string; body: string; cta: string; onPress: () => void;
}) {
  const obstruction = useTabObstruction();
  return (
    <View className="flex-1 justify-center" style={{ paddingBottom: obstruction }}>
      <EmptyState icon={BriefcaseIcon} title={title} body={body} action={{ label: cta, onPress }} />
    </View>
  );
}
