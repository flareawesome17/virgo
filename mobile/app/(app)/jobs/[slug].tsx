import { View, Text, Pressable, Share } from 'react-native';
import { KeyboardFrame, KeyboardScroll, useFooterInset } from '@/components/KeyboardForm';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import {
  useApplyToJob,
  useAuth,
  useJob,
  useProfileSettings,
  useProfileWork,
  usePublicProfile,
  useReportJob,
  useWithdrawApplication,
} from '@/src/hooks';
import { useStartCrewChat } from '@/src/hooks/useChatCrew';
import { goToTab } from '@/src/lib/navigation';
import {
  ApiError,
  applicationFor,
  budgetLabel,
  isRoleFilled,
  MIN_CREW,
  openRolesOf,
  roleBudgetLabel,
  rolesLeftFor,
  type ReportReason,
} from '@/src/api';
import { APPLICATION_LABEL, jobDate, postedAgo } from '@/src/lib/jobs-format';
import { PAGE_MARGIN, SECTION_GAP, usePageBottom } from '@/src/lib/layout';
import {
  BriefcaseIcon, CheckIcon, ChevronRightIcon, MapPinIcon,
  SendIcon, EllipsisIcon, Share2Icon, UsersIcon, CircleAlertIcon,
} from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { Button, IconButton } from '@/components/Button';
import { useConfirm } from '@/components/ConfirmSheet';
import { DetailFallback } from '@/components/DetailFallback';
import { FormCard, FormSection } from '@/components/Form';
import { jobDay } from '@/components/jobs/JobCard';
import { PersonFace } from '@/components/PersonFace';
import { PickRow } from '@/components/PickRow';
import { ScreenHeader, goBackOr } from '@/components/ScreenHeader';
import { ActionSheet } from '@/components/WorkspaceBits';
import { ReportSheet } from '@/components/ReportSheet';
import { firstName, safetyError, usePersonSafety } from '@/components/PersonSafetySheet';
import { groupError } from '@/components/chat/chat-words';
import { toast, toastError } from '@/src/lib/toast';
import { openFinishSetup } from '@/src/lib/finish-setup';

for (const Icon of [CheckIcon, MapPinIcon, UsersIcon, CircleAlertIcon, ChevronRightIcon]) {
  cssInterop(Icon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
}

/** Where Back goes when the post was opened from a link. */
const JOBS = '/(app)/(tabs)/jobs';

/** What can be wrong with a post, as opposed to with the person behind it. */
const POST_REPORT_REASONS: { value: ReportReason; label: string }[] = [
  { value: 'spam', label: 'Spam' },
  { value: 'scam', label: 'Scam' },
  { value: 'offensive', label: 'Offensive' },
  { value: 'not-a-job', label: 'Not a real job' },
  { value: 'other', label: 'Something else' },
];

const COUNT_WORDS = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];

/**
 * "Talk to both at once", "Talk to all three at once": small numbers as
 * words, as a person says them.
 */
function allOf(n: number): string {
  return n === 2 ? 'both' : `all ${COUNT_WORDS[n] ?? String(n)}`;
}

/** The person wording, except that a missing post is not a missing person. */
function postReportFailure(err: unknown): string {
  if (err instanceof ApiError && err.status === 404) {
    return 'That job post is no longer available.';
  }
  return safetyError(err);
}

/** One job, and the form to apply to it. */
export default function JobDetailScreen() {
  const pageBottom = usePageBottom();
  const footerInset = useFooterInset();
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const job = useJob(slug);
  const apply = useApplyToJob();
  const { profile } = useAuth();
  const withdraw = useWithdrawApplication();
  const report = useReportJob();
  const startCrew = useStartCrewChat();
  const confirm = useConfirm();
  const [role, setRole] = useState<string | null>(null);
  /*
   * What the poster will see of you (board 327). Without a published profile
   * they see "They have not published a profile yet", while this screen said
   * they would see your portfolio. Unknown until it loads, so nothing is said
   * before then.
   */
  const { settings: profileSettings } = useProfileSettings();
  const unpublished = profileSettings ? !profileSettings.published : false;
  const missing = profileSettings?.blockers[0];

  const [menuOpen, setMenuOpen] = useState(false);
  const [postReportOpen, setPostReportOpen] = useState(false);
  const [postReportError, setPostReportError] = useState<string | null>(null);
  /** What to show once the post report sheet has finished closing. */
  const afterPostReport = useRef<(() => void) | null>(null);

  // Addressed by the post: the poster's account id is never sent to the
  // phone. Across a block the post 404s, so blocking goes back.
  const loaded = job.data;
  const poster = usePersonSafety({
    name: loaded?.postedBy.displayName ?? '',
    target: loaded && !loaded.isMine ? { jobPostId: loaded.id } : null,
    source: 'job',
    onBlocked: () => goBackOr(JOBS),
  });

  // "Job not found" answered every failure, a dropped connection included,
  // with no way to try again.
  if (!job.data) {
    return (
      <DetailFallback
        title="Job"
        what="this job"
        // Filled and closed posts still open, saying so; what does not open
        // is one that has ended or been taken down.
        gone="This post has ended or been taken down."
        icon={BriefcaseIcon}
        fallback={JOBS}
        error={job.error}
        failed={job.isError || job.isPaused}
        onRetry={() => void job.refetch()}
      />
    );
  }

  const post = job.data;
  const budget = budgetLabel(post.budgetMin, post.budgetMax);
  const isOpen = post.status === 'open';
  // The roles still open to this reader. Applying as HMUA used to close the
  // videographer slot on the same post for good; now it closes only that one.
  const left = rolesLeftFor(post);
  const openRoles = openRolesOf(post);
  // One role left is not a choice, so it is not offered as one — the server
  // fills it in. More than one and it has to be answered before applying.
  const choosing = left.length > 1;
  const ready = !choosing || !!role;

  /*
   * Applying keeps you on the post. It threw you onto a second copy of the
   * Jobs tab, under an alert promising a chat that only exists once they
   * accept you. The post itself now says you applied, as what, and offers to
   * take it back.
   */
  const send = () => {
    apply.mutate(
      { slug: slug as string, role: choosing ? role : (left[0] ?? null) },
      {
        onSuccess: () => setRole(null),
        onError: (error: Error) => toastError("Couldn't apply", error, send),
      },
    );
  };
  // An account with no roles yet says what it does first, in the Finish
  // setting up sheet, then the application goes (board 312).
  const submit = () => {
    if ((profile?.roles ?? []).length + (profile?.customRoles ?? []).length === 0) {
      openFinishSetup({ step: 'roles', saveLabel: 'Save and apply', onSaved: send });
      return;
    }
    send();
  };

  /** Your applications on this post that have not been answered yet. */
  const pendingMine = (post.myApplications ?? []).filter(
    (a) => a.status === 'new' || a.status === 'shortlisted',
  );
  const withdrawFrom = (id: string, as: string | null) =>
    confirm.ask({
      title: 'Withdraw this application?',
      message: `${post.postedBy.displayName} will no longer see you${as ? ` as ${as}` : ''}. You can apply again while it is open.`,
      cancelLabel: 'Keep it',
      confirmLabel: 'Withdraw',
      busyLabel: 'Withdrawing…',
      onConfirm: () => withdraw.mutateAsync(id),
    });

  const share = () =>
    void Share.share({ message: `${post.title} — https://virgo.ph/jobs/${post.slug}` }).catch(() => undefined);

  const submitPostReport = (reason: ReportReason, note: string) => {
    setPostReportError(null);
    report.mutate(
      { postId: post.id, reason, note: note.trim() || undefined },
      {
        onSuccess: () => {
          // Shown once the sheet has gone: iOS drops an alert raised while a
          // modal is still on its way out.
          afterPostReport.current = () => toast('Thanks — we’ll take a look at it');
          setPostReportOpen(false);
        },
        onError: (err) => setPostReportError(postReportFailure(err)),
      },
    );
  };

  const posterFirst = firstName(post.postedBy.displayName);

  /*
   * Everyone hired, and you, in one group. Offered to the poster once two or
   * more are hired; once it exists, the poster and the crew open it from here.
   */
  const hired = post.hiredCount ?? 0;
  const offerCrew = post.isMine && hired >= MIN_CREW && !post.crewChatId;
  const openCrewChat = () => {
    if (post.crewChatId) {
      router.push(`/chat/${post.crewChatId}`);
      return;
    }
    startCrew.mutate(post.id, {
      onSuccess: ({ id }) => router.push(`/chat/${id}`),
      onError: (err) => toast({ text: `Couldn't start the crew chat. ${groupError(err)}`, icon: 'failed' }),
    });
  };

  const when = post.eventDate ? jobDay(post.eventDate) : null;
  const canApply = !post.isMine && isOpen && left.length > 0;

  return (
    <SafeAreaView className="flex-1 bg-background" edges={['top']}>
      <ScreenHeader
        title="Job"
        onBack={() => goBackOr(JOBS)}
        right={
          <>
            <IconButton icon={Share2Icon} label="Share this job" onPress={share} />
            {!post.isMine && (
              <IconButton icon={EllipsisIcon} label="More options" onPress={() => setMenuOpen(true)} />
            )}
          </>
        }
      />

      <KeyboardFrame>
        <KeyboardScroll
          keyboardDismissMode="on-drag"
          contentContainerStyle={{
            paddingHorizontal: PAGE_MARGIN,
            paddingTop: 8,
            // The pinned Apply keeps the phone's own edge clear when it is there.
            paddingBottom: canApply ? 32 : pageBottom,
            gap: SECTION_GAP,
          }}
          keyboardShouldPersistTaps="handled"
        >
          <View className="gap-3">
            {!isOpen && (
              <View className="rounded-[14px] p-4 bg-warning/10">
                <Text className="text-warning text-body font-semibold">
                  {post.status === 'filled'
                    ? 'This job has been filled.'
                    : post.status === 'expired'
                      ? 'This job has ended.'
                      : 'This post is closed.'}
                </Text>
              </View>
            )}
            <Text accessibilityRole="header" className="text-foreground text-title font-bold tracking-tight">
              {post.title}
            </Text>
            <Text className="text-muted-foreground text-meta">
              Posted {postedAgo(post.createdAt)}
              {post.applicantCount > 0 ? ` · ${post.applicantCount} applied` : ''}
            </Text>
            <PosterCard
              name={post.postedBy.displayName}
              avatarUrl={post.postedBy.avatarUrl}
              handle={post.postedBy.handle}
              mine={post.isMine}
            />
          </View>

          {/* When, what it pays, where: the three things a decision needs,
              in the order they are weighed. They were three 13pt rows with a
              terracotta icon each. */}
          <FormCard>
            <View className="flex-row items-center gap-3 p-4">
              {when ? (
                <View className="w-14 rounded-[14px] bg-muted items-center py-2">
                  <Text maxFontSizeMultiplier={1.3} className="text-muted-foreground text-eyebrow font-bold">
                    {when.month}
                  </Text>
                  <Text maxFontSizeMultiplier={1.3} className="text-foreground text-title font-bold tracking-tight">
                    {when.day}
                  </Text>
                </View>
              ) : null}
              <View className="flex-1 min-w-0">
                <Text
                  className="text-foreground text-title font-bold tracking-tight"
                  style={{ fontVariant: ['tabular-nums'] }}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.7}
                >
                  {budget ?? 'Open to offers'}
                </Text>
                <Text className="text-muted-foreground text-meta">
                  {post.eventDate ? jobDate(post.eventDate) : 'Flexible date'}
                </Text>
              </View>
            </View>
            <View className="min-h-[52px] flex-row items-center gap-3 px-4 border-t border-border/40">
              <MapPinIcon size={20} className="text-secondary-foreground" />
              <Text className="flex-1 text-foreground text-body font-semibold" numberOfLines={2}>
                {post.location ?? 'Place not specified'}
              </Text>
            </View>
          </FormCard>

          {/*
            Each role with what it pays, rather than bare chips above one
            range for the whole post. A photographer reading "₱2,000 –
            ₱15,000" on a post that also wants a videographer learns nothing
            about what they would be paid.
          */}
          {post.rolesWanted.length > 0 && (
            <FormSection title="Who they need">
              <FormCard>
                {post.rolesWanted.map((r, i) => {
                  // Three things a post with several roles has to answer before
                  // anyone can decide anything: what each pays, which are gone,
                  // and which of them you have already taken a shot at.
                  const mine = applicationFor(post, r);
                  const filled = isRoleFilled(post, r);
                  return (
                    <View
                      key={r}
                      className={`min-h-[52px] flex-row items-center gap-3 px-4 ${i > 0 ? 'border-t border-border/40' : ''}`}
                    >
                      <Text
                        className={`flex-1 text-body font-semibold ${
                          filled ? 'text-muted-foreground line-through' : 'text-foreground'
                        }`}
                        numberOfLines={1}
                      >
                        {r}
                      </Text>
                      {mine ? (
                        <Text
                          className={`text-meta font-semibold ${mine.status === 'accepted' ? 'text-success' : 'text-muted-foreground'}`}
                        >
                          {APPLICATION_LABEL[mine.status]}
                        </Text>
                      ) : null}
                      <Text
                        className={`text-meta font-semibold ${filled ? 'text-muted-foreground' : 'text-foreground'}`}
                        style={{ fontVariant: ['tabular-nums'] }}
                      >
                        {filled ? 'Filled' : (roleBudgetLabel(post.roleBudgets, r) ?? 'Rate not stated')}
                      </Text>
                    </View>
                  );
                })}
              </FormCard>
              {/* Said once, under the rows: "every one of these is gone" is not
                  a thing anybody should work out by reading five badges. */}
              {openRoles.length === 0 && (
                <Text className="text-muted-foreground text-meta">
                  All roles on this job are now closed.
                </Text>
              )}
            </FormSection>
          )}

          <FormSection title="About the job">
            <Text className="text-foreground text-body">{post.description}</Text>
          </FormSection>

          {offerCrew ? (
            <View className="rounded-[20px] bg-primary/10 p-4 gap-3">
              <View className="flex-row items-start gap-3">
                <View className="w-10 h-10 rounded-xl bg-card items-center justify-center">
                  <UsersIcon size={20} className="text-primary" />
                </View>
                <View className="flex-1 min-w-0">
                  <Text className="text-foreground text-body font-bold">
                    Talk to {allOf(hired)} at once
                  </Text>
                  <Text className="text-secondary-foreground text-meta mt-0.5">
                    A group with you and everyone you hired. The job card goes first, and anyone you hire
                    later joins it.
                  </Text>
                </View>
              </View>
              {/* The page's main button while it is here: nowhere else on the
                  phone starts this chat, and Manage post steps back for it. */}
              <Button
                label="Start crew chat"
                busy={startCrew.isPending && 'Starting…'}
                onPress={openCrewChat}
              />
            </View>
          ) : post.crewChatId ? (
            <Button tone="quiet" icon={UsersIcon} label="Open crew chat" onPress={openCrewChat} />
          ) : null}

          {/* Your own post never offers the form. The API refuses a
              self-application, so showing it would only let somebody write one
              out to be told no. */}
          {post.isMine ? (
            <View className="gap-3">
              <Text className="text-muted-foreground text-meta">
                This is your post. Applications arrive under Jobs › Posted.
              </Text>
              <Button
                tone={offerCrew ? 'quiet' : 'main'}
                label="Manage post"
                onPress={() => goToTab(`/(app)/(tabs)/jobs?tab=posted&post=${post.id}`)}
              />
              <Button tone="quiet" icon={Share2Icon} label="Share this job" onPress={share} />
            </View>
          ) : null}

          {/* What you applied for and are still waiting on, and the way to
              take it back — the post had neither. */}
          {!post.isMine && pendingMine.length > 0 && (
            <View className="gap-2.5">
              <FormCard>
                {pendingMine.map((a, i) => (
                  <View
                    key={a.id}
                    className={`min-h-[52px] flex-row items-center gap-3 px-4 py-2 ${i > 0 ? 'border-t border-border/40' : ''}`}
                  >
                    <CheckIcon size={20} className="text-success" />
                    <Text className="flex-1 text-foreground text-body font-semibold">
                      {a.role ? `Applied as ${a.role}` : 'Applied'}
                      {a.status === 'shortlisted' ? ' · shortlisted' : ''}
                    </Text>
                    {isOpen && (
                      <Button
                        tone="quiet"
                        label="Withdraw"
                        busy={withdraw.isPending && withdraw.variables === a.id && 'Withdrawing…'}
                        onPress={() => withdrawFrom(a.id, a.role)}
                        accessibilityLabel={`Withdraw your application${a.role ? ` as ${a.role}` : ''}`}
                      />
                    )}
                  </View>
                ))}
              </FormCard>
              <Text className="text-muted-foreground text-meta">
                {unpublished
                  ? `${post.postedBy.displayName} sees your name and photo. Publish your profile so they can see your work.`
                  : `${post.postedBy.displayName} sees your profile, your roles and your portfolio.`}{' '}
                You will hear when they answer, and a chat opens if they take you on.
              </Text>
            </View>
          )}

          {/*
            Which role, when there is a choice to make. The button that sends
            it is pinned under the page, below.

            No "why you" box: it asked for a paragraph addressed to somebody
            who cannot reply until they have already accepted you, and the
            portfolio says more than the paragraph did.
          */}
          {canApply && choosing && (
            <FormSection title="Apply as">
              <FormCard>
                <View accessibilityRole="radiogroup">
                  {left.map((r, i) => (
                    <PickRow
                      key={r}
                      first={i === 0}
                      title={r}
                      value={roleBudgetLabel(post.roleBudgets, r) ?? 'Rate not stated'}
                      on={role === r}
                      onPress={() => setRole(r)}
                    />
                  ))}
                </View>
              </FormCard>
            </FormSection>
          )}
        </KeyboardScroll>

        {/* The screen's one action, in reach at any scroll position. It was
            the last thing on the page, under everything there is to read. */}
        {canApply && (
          <View
            className="px-5 pt-3 bg-background border-t border-border/40 gap-2"
            style={{ paddingBottom: Math.max(footerInset, 12) }}
          >
            {unpublished && (
              <View className="flex-row items-start gap-3 rounded-[14px] bg-warning/10 p-4">
                <CircleAlertIcon size={20} className="text-warning" />
                <View className="flex-1 min-w-0">
                  <Text accessibilityRole="header" className="text-foreground text-body font-bold">
                    Your profile isn’t published
                  </Text>
                  <Text className="text-secondary-foreground text-meta">
                    {posterFirst} will see your name and photo, not your work.{missing ? ` ${missing}` : ''}
                  </Text>
                  <Button
                    size="sm"
                    tone="quiet"
                    label="Publish your profile"
                    onPress={() => router.push('/settings/public-profile')}
                    className="self-start mt-2"
                  />
                </View>
              </View>
            )}
            <Button
              size="lg"
              icon={SendIcon}
              label={
                choosing && !role
                  ? 'Pick a role to apply'
                  : !choosing && left[0] && post.rolesWanted.length > 1
                    ? `Apply as ${left[0]}`
                    : 'Apply'
              }
              busy={apply.isPending && 'Applying…'}
              disabled={!ready}
              onPress={submit}
            />
            {pendingMine.length === 0 && !unpublished && (
              <Text className="text-muted-foreground text-meta text-center">
                {posterFirst} sees your profile, your roles and your portfolio.
              </Text>
            )}
          </View>
        )}
      </KeyboardFrame>

      {/* The post and the person are reported separately: a fake listing
          and a person who is a problem are different things to act on. */}
      <ActionSheet
        visible={menuOpen}
        title="This job"
        actions={[
          {
            label: 'Report this post',
            onPress: () => {
              setPostReportError(null);
              setPostReportOpen(true);
            },
          },
          { label: `Report ${posterFirst}`, onPress: poster.openReport },
          { label: `Block ${posterFirst}`, destructive: true, onPress: poster.confirmBlock },
        ]}
        onClose={() => setMenuOpen(false)}
      />
      <ReportSheet
        visible={postReportOpen}
        title="Report this post"
        reasons={POST_REPORT_REASONS}
        pending={report.isPending}
        error={postReportError}
        onSubmit={submitPostReport}
        onClose={() => setPostReportOpen(false)}
        onClosed={() => {
          const run = afterPostReport.current;
          afterPostReport.current = null;
          run?.();
        }}
      />
      {poster.sheets}
      {confirm.element}
    </SafeAreaView>
  );
}

/**
 * Who posted the job, as a card that opens their profile (board 298): their
 * face, name, what they do and how much they have posted, so their work is a
 * tap away before applying. It was a name in plain text.
 *
 * A job carries only the poster's name, face and handle. What they do and
 * how many posts they have come from their public profile, and appear once it
 * has loaded — the same two requests their profile makes, so opening it
 * afterwards is instant. Without a published profile there is nowhere to go,
 * and the card is a card, not a button.
 */
function PosterCard({
  name,
  avatarUrl,
  handle,
  mine,
}: {
  name: string;
  avatarUrl: string | null;
  handle: string | null;
  mine: boolean;
}) {
  const lookup = handle ?? undefined;
  const { profile } = usePublicProfile(lookup);
  const work = useProfileWork(lookup);
  const total = work.data?.pages[0]?.total ?? 0;
  const what = profile ? profile.title?.trim() || profile.roles.slice(0, 2).join(', ') : '';
  const line = [what, total > 0 ? `${total} ${total === 1 ? 'post' : 'posts'}` : ''].filter(Boolean).join(' · ');
  const open = mine ? () => router.push('/profile') : handle ? () => router.push(`/u/${handle}`) : undefined;

  return (
    <FormCard>
      <Pressable
        onPress={open}
        disabled={!open}
        accessibilityRole={open ? 'button' : undefined}
        accessibilityLabel={`Posted by ${mine ? 'you' : name}${line ? `. ${line}` : ''}`}
        accessibilityHint={open ? 'Opens their profile' : undefined}
        className="flex-row items-center gap-3 p-4 active:opacity-60"
      >
        <PersonFace name={name} url={avatarUrl} size={44} />
        <View className="flex-1 min-w-0">
          <Text className="text-muted-foreground text-meta">Posted by</Text>
          <Text className="text-foreground text-body font-semibold" numberOfLines={1}>
            {mine ? 'You' : name}
          </Text>
          {line ? (
            <Text className="text-muted-foreground text-meta" numberOfLines={1}>
              {line}
            </Text>
          ) : null}
        </View>
        {open ? <ChevronRightIcon size={16} className="text-muted-foreground" /> : null}
      </Pressable>
    </FormCard>
  );
}
