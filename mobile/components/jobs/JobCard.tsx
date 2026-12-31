import { memo } from 'react';
import { Pressable, Text, View } from 'react-native';
import { router } from 'expo-router';
import { BriefcaseIcon, CheckIcon, ChevronRightIcon, ClockIcon, MapPinIcon, XIcon, type LucideIcon } from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { bookingsApi, budgetLabel, distanceLabel, isRoleFilled, queryKeys, type JobPost, type MyApplication } from '@/src/api';
import { queryClient } from '@/src/lib/queryClient';
import { postedAgo } from '@/src/lib/jobs-format';
import { DateTile } from '@/components/DateTile';
import { PersonFace } from '@/components/PersonFace';
import { PressableFade } from '@/components/PressableFade';

for (const Icon of [BriefcaseIcon, CheckIcon, ChevronRightIcon, ClockIcon, MapPinIcon, XIcon]) {
  cssInterop(Icon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
}

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

/**
 * "NOV" and 26 from a job's date. Read off the string, not through Date: a
 * date-only value parses as UTC midnight, which is the day before anywhere
 * west of Greenwich.
 */
export function jobDay(eventDate: string): { month: string; day: number } | null {
  const [, month, day] = eventDate.slice(0, 10).split('-').map(Number);
  if (!month || !day) return null;
  return { month: MONTHS[month - 1] ?? '', day };
}

/**
 * How soon a job is: "Today", "In 3 days", "in 11 days". `soon` is three days
 * or fewer, which is when it stops being something to think about. Null for a
 * day that has passed.
 */
export function jobCountdown(eventDate: string, now: Date = new Date()): { text: string; soon: boolean } | null {
  const [y, m, d] = eventDate.slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return null;
  const days = Math.round((Date.UTC(y, m - 1, d) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 86_400_000);
  if (days < 0) return null;
  if (days === 0) return { text: 'Today', soon: true };
  if (days === 1) return { text: 'Tomorrow', soon: true };
  return days <= 3 ? { text: `In ${days} days`, soon: true } : { text: `in ${days} days`, soon: false };
}

/** Posted today or yesterday: what the dot on a card means. */
export function isFreshJob(job: Pick<JobPost, 'createdAt'>): boolean {
  return Date.now() - new Date(job.createdAt).getTime() < 2 * 86_400_000;
}

/** Where you stand on a post: the furthest along of your applications. */
const STANDING: MyApplication['status'][] = ['accepted', 'shortlisted', 'new', 'declined'];
export function myStanding(job: JobPost): MyApplication | null {
  const mine = job.myApplications ?? [];
  for (const status of STANDING) {
    const hit = mine.find((application) => application.status === status);
    if (hit) return hit;
  }
  return null;
}

/**
 * "Open the booking" opens that booking (board 328). It opened the list of all
 * of them. The list is usually cached already (the Bookings tab and the badge
 * read it); when it is not, or the booking is not in it yet, the list is the
 * honest place to land.
 */
export async function openBookingFor(applicationId: string): Promise<void> {
  try {
    const bookings = await queryClient.fetchQuery({
      queryKey: queryKeys.bookings.list,
      queryFn: () => bookingsApi.list(),
      staleTime: 60_000,
    });
    const booking = bookings.find((b) => b.applicationId === applicationId);
    if (booking) {
      router.push(`/bookings/${booking.id}`);
      return;
    }
  } catch {
    // Offline or failed: the list below shows its own state.
  }
  router.push('/jobs?tab=bookings');
}

export function jobPlace(job: JobPost): string {
  const distance = distanceLabel(job.distanceKm, job.location);
  // Past 50 km the label is "near <the place>", which beside the place itself
  // says it twice.
  return [job.location, distance && job.location && distance.startsWith('near ') ? null : distance]
    .filter(Boolean)
    .join(' · ');
}

interface StripProps {
  icon: LucideIcon;
  text: string;
  detail: string;
  tone?: 'plain' | 'good' | 'quiet';
  onPress?: () => void;
  /** What pressing it does, for the card's own list of actions. */
  action?: string;
}

/**
 * The card's last line when it is about you: you applied, you got it, or the
 * post is yours. A tinted strip across the foot, so it reads as the state of
 * the whole card and does not compete with the pay.
 */
function Strip({ icon: Icon, text, detail, tone = 'plain', onPress }: StripProps) {
  const colour = tone === 'good' ? 'text-success' : tone === 'quiet' ? 'text-muted-foreground' : 'text-foreground';
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      accessibilityRole={onPress ? 'button' : 'text'}
      accessibilityLabel={`${text}, ${detail}`}
      className={`min-h-[44px] flex-row items-center gap-2 px-4 py-3 ${tone === 'good' ? 'bg-success/10' : 'bg-muted'} ${
        onPress ? 'active:opacity-60' : ''
      }`}
    >
      <Icon size={16} className={colour} strokeWidth={2.4} />
      <Text className="flex-1 text-meta text-muted-foreground" numberOfLines={1}>
        <Text className={`font-semibold ${colour}`}>{text}</Text> · {detail}
      </Text>
      {onPress ? <ChevronRightIcon size={16} className="text-muted-foreground" /> : null}
    </Pressable>
  );
}

/**
 * One job on the board, read top to bottom the way somebody decides: when and
 * what, where, what it pays and how soon, who it wants, who is asking.
 *
 * The brief is not on the card. Two lines of it said little, and it is the
 * first thing on the job's own screen; without it four jobs fit where three
 * did, and the pay is the loudest thing on each.
 */
export const JobCard = memo(function JobCard({ job }: { job: JobPost }) {
  const budget = budgetLabel(job.budgetMin, job.budgetMax);
  const when = job.eventDate ? jobDay(job.eventDate) : null;
  const countdown = job.eventDate ? jobCountdown(job.eventDate) : null;
  const where = jobPlace(job);
  const mine = myStanding(job);
  const fresh = isFreshJob(job) && !job.isMine && !mine;
  const open = () => router.push(`/jobs/${job.slug}`);
  // Only somebody with a published profile has one to open.
  const posterHandle = job.postedBy.handle;
  const openPoster = posterHandle ? () => router.push(`/u/${posterHandle}`) : undefined;

  const strip: StripProps | null = job.isMine
    ? {
        icon: BriefcaseIcon,
        text: 'Your post',
        detail:
          job.newApplicantCount > 0
            ? `${job.newApplicantCount} new ${job.newApplicantCount === 1 ? 'applicant' : 'applicants'}`
            : job.applicantCount > 0
              ? `${job.applicantCount} applied`
              : 'nobody has applied yet',
        onPress: () => router.push(`/jobs?tab=posted&post=${job.id}`),
        action: 'Open it in Posted',
      }
    : mine?.status === 'accepted'
      ? {
          icon: CheckIcon,
          text: 'You got it',
          detail: 'open the booking',
          tone: 'good',
          onPress: () => void openBookingFor(mine.id),
          action: 'Open the booking',
        }
      : mine?.status === 'shortlisted'
        ? { icon: CheckIcon, text: 'You are shortlisted', detail: 'they are still deciding' }
        : mine?.status === 'new'
          ? { icon: ClockIcon, text: 'You applied', detail: `${postedAgo(mine.createdAt)}, waiting to hear back` }
          : mine?.status === 'declined'
            ? { icon: XIcon, text: 'Not selected', detail: 'they chose somebody else', tone: 'quiet' }
            : null;

  // The card is one element to a screen reader, so the buttons inside it are
  // offered as its actions: the strip's own, and the poster's profile, which
  // the strip takes the place of.
  const actions = [
    strip?.onPress && strip.action ? { name: 'strip', label: strip.action } : null,
    openPoster && !job.isMine ? { name: 'poster', label: `Open ${job.postedBy.displayName}'s profile` } : null,
  ].filter((action) => action !== null);

  return (
    <PressableFade
      className="bg-card rounded-[20px] border border-border/40 overflow-hidden"
      onPress={open}
      accessibilityRole="button"
      accessibilityLabel={[
        fresh ? 'New' : null,
        job.title,
        where,
        budget,
        countdown?.text,
        strip ? `${strip.text}, ${strip.detail}` : null,
      ]
        .filter(Boolean)
        .join(', ')}
      accessibilityActions={actions.length > 0 ? actions : undefined}
      onAccessibilityAction={(e) => {
        if (e.nativeEvent.actionName === 'poster') openPoster?.();
        if (e.nativeEvent.actionName === 'strip') strip?.onPress?.();
      }}
    >
      <View className="p-4 gap-3">
        <View className="flex-row items-start gap-3">
          {/* With no date set, the person who posted it stands in. */}
          {when ? (
            <DateTile small={when.month} large={when.day} />
          ) : (
            <PersonFace name={job.postedBy.displayName} url={job.postedBy.avatarUrl} size={44} />
          )}
          <View className="flex-1 min-w-0">
            <Text className="text-foreground text-control font-semibold" numberOfLines={2}>
              {job.title}
            </Text>
            {where ? (
              <View className="flex-row items-center gap-1 mt-0.5">
                <MapPinIcon size={13} className="text-muted-foreground" />
                <Text className="flex-1 text-muted-foreground text-meta" numberOfLines={1}>
                  {where}
                </Text>
              </View>
            ) : null}
          </View>
          {/* New: the card's label says so. */}
          {fresh ? <View className="w-2 h-2 rounded-full bg-action mt-[7px]" /> : null}
        </View>

        <View className="flex-row items-baseline justify-between gap-3">
          <Text
            className={`flex-1 text-title font-bold tracking-tight ${budget ? 'text-foreground' : 'text-muted-foreground'}`}
            style={{ fontVariant: ['tabular-nums'] }}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.8}
          >
            {budget ?? 'Pay not stated'}
          </Text>
          <Text
            className={`text-meta ${countdown?.soon ? 'text-destructive font-semibold' : 'text-muted-foreground'}`}
          >
            {countdown ? countdown.text : job.eventDate ? '' : 'No date set'}
          </Text>
        </View>

        {/* A filled role stays on the card, struck through, rather than
            disappearing: a post that wanted three people and has two left is
            a different thing from one that only ever wanted one. */}
        <View className="flex-row flex-wrap gap-2">
          {job.rolesWanted.map((role) => {
            const filled = isRoleFilled(job, role);
            return (
              <View key={role} className="rounded-full px-2.5 py-1 bg-muted">
                <Text
                  className={`text-meta font-semibold ${
                    filled ? 'text-muted-foreground line-through' : 'text-secondary-foreground'
                  }`}
                  accessibilityLabel={filled ? `${role}, filled` : role}
                >
                  {role}
                </Text>
              </View>
            );
          })}
        </View>
      </View>

      {/* Who is asking, as their own way in: a tap on the poster opens their
          profile, and the rest of the card opens the job (board 298). */}
      {strip ? (
        <Strip {...strip} />
      ) : (
        <Pressable
          onPress={openPoster}
          disabled={!openPoster}
          accessibilityRole={openPoster ? 'button' : undefined}
          accessibilityLabel={`Posted by ${job.postedBy.displayName}, ${postedAgo(job.createdAt)}`}
          accessibilityHint={openPoster ? 'Opens their profile' : undefined}
          className="min-h-[48px] flex-row items-center gap-3 px-4 py-2.5 border-t border-border/40 active:opacity-60"
        >
          <PersonFace name={job.postedBy.displayName} url={job.postedBy.avatarUrl} size={28} />
          <Text className="flex-1 text-muted-foreground text-meta" numberOfLines={1}>
            <Text className="text-secondary-foreground font-semibold">{job.postedBy.displayName}</Text> ·{' '}
            {postedAgo(job.createdAt)}
          </Text>
          {job.applicantCount > 0 ? (
            <Text className="text-muted-foreground text-meta">{job.applicantCount} applied</Text>
          ) : null}
          {openPoster ? <ChevronRightIcon size={16} className="text-muted-foreground" /> : null}
        </Pressable>
      )}
    </PressableFade>
  );
});

/**
 * The one dark card: the open post that fits you best of those on the screen.
 *
 * Picked here, from what the board already loaded, so it costs no request and
 * can only ever name a job that is also in the list's results.
 */
export function BestJobCard({ job, reason }: { job: JobPost; reason: string }) {
  const budget = budgetLabel(job.budgetMin, job.budgetMax);
  const when = job.eventDate ? jobDay(job.eventDate) : null;
  const countdown = job.eventDate ? jobCountdown(job.eventDate) : null;
  const line = [jobPlace(job), countdown?.text.toLowerCase()].filter(Boolean).join(' · ');
  const open = () => router.push(`/jobs/${job.slug}`);
  return (
    <PressableFade
      onPress={open}
      accessibilityRole="button"
      accessibilityLabel={`${reason}. ${[job.title, line, budget].filter(Boolean).join(', ')}`}
      className="rounded-[20px] bg-foreground p-4 gap-3"
    >
      <Text className="text-background/70 text-meta font-semibold">{reason}</Text>
      <View className="flex-row items-start gap-3">
        {when ? (
          <View className="w-11 h-11 rounded-xl bg-background/10 items-center justify-center">
            <Text maxFontSizeMultiplier={1.3} className="text-background/70 text-eyebrow font-bold">
              {when.month}
            </Text>
            <Text
              maxFontSizeMultiplier={1.3}
              className="text-background text-heading font-bold"
              style={{ fontVariant: ['tabular-nums'] }}
            >
              {when.day}
            </Text>
          </View>
        ) : null}
        <View className="flex-1 min-w-0">
          <Text className="text-background text-control font-semibold" numberOfLines={2}>
            {job.title}
          </Text>
          {line ? (
            <Text className="text-background/70 text-meta mt-0.5" numberOfLines={1}>
              {line}
            </Text>
          ) : null}
        </View>
      </View>
      <View className="flex-row items-center justify-between gap-3">
        <Text
          className="flex-1 text-background text-title font-bold tracking-tight"
          style={{ fontVariant: ['tabular-nums'] }}
          numberOfLines={1}
          adjustsFontSizeToFit
          minimumFontScale={0.8}
        >
          {budget ?? 'Pay not stated'}
        </Text>
        {/* Drawn as the button, pressed as the card: the whole card opens the
            job, and a button inside a button is one too many for a reader. */}
        <View className="min-h-[44px] px-5 rounded-[14px] bg-action items-center justify-center" accessibilityElementsHidden importantForAccessibility="no">
          <Text className="text-action-foreground text-body font-semibold">View job</Text>
        </View>
      </View>
    </PressableFade>
  );
}
