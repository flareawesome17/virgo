import {
  View, Text, ScrollView, RefreshControl, Pressable, useWindowDimensions,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, router } from 'expo-router';
import { goToTab } from '@/src/lib/navigation';
import { useMemo, useState, type ReactNode } from 'react';
import {
  type LucideIcon,
  ArrowLeftIcon,
  CalendarPlusIcon,
  ChevronRightIcon,
  FolderPlusIcon,
  FolderXIcon,
  LayersIcon,
  LockIcon,
  LogOutIcon,
  MoreHorizontalIcon,
  PlusIcon,
  RefreshCwIcon,
  UploadIcon,
  UserPlusIcon,
} from 'lucide-react-native';
import {
  useAlbums,
  useAuth,
  useDeleteCollaborator,
  useDeleteWorkspace,
  useLeaveWorkspace,
  usePlanLimits,
  useResendInvitation,
  useScheduleEvents,
  useTheme,
  useUpdateWorkspace,
  useWorkspace,
  useWorkspaceMembers,
} from '@/src/hooks';
import { type Album, type ScheduleEvent, type Workspace, type WorkspaceMember } from '@/src/api';
import { isEventUpcoming } from '@/src/lib/calendar';
import { agoLabel, clockTime, dayLabel } from '@/src/lib/dates';
import { CARD_GAP, CARD_PADDING, PAGE_MARGIN, usePageBottom } from '@/src/lib/layout';
import {
  ACCESS_LABEL,
  ROLE_LABEL,
  accessPhrase,
  deleteConsequence,
  firstName,
  roleInSentence,
  plural,
} from '@/src/lib/workspaces';
import { AlbumCard } from '@/components/AlbumCard';
import { Button, IconButton, TextButton } from '@/components/Button';
import { useConfirm } from '@/components/ConfirmSheet';
import { DetailFallback } from '@/components/DetailFallback';
import { FormCard } from '@/components/Form';
import { ListRow } from '@/components/ListRow';
import { LoadFailed } from '@/components/LoadFailed';
import { EmptyState } from '@/components/EmptyState';
import { OfflineStrip } from '@/components/OfflineStrip';
import { goBackOr } from '@/components/ScreenHeader';
import { SectionHeading } from '@/components/SectionHeading';
import { CardListSkeleton } from '@/components/Skeleton';
import { PageTabs } from '@/components/PageTabs';
import { DateTile } from '@/components/DateTile';
import { PersonFace } from '@/components/PersonFace';
import { WorkspaceCover } from '@/components/WorkspaceCover';
import { WorkspaceActivity } from '@/components/WorkspaceActivity';
import { ActionSheet, Pill } from '@/components/WorkspaceBits';
import { AlbumUploadToSheet, useAlbumUploadTo } from '@/components/AlbumUploadToSheet';
import { ownerLine } from '@/components/WorkspaceCard';
import { PALETTES } from '@/theme';
import { toast, toastError } from '@/src/lib/toast';
import { sizeText } from '@/src/lib/size-text';

type Segment = 'overview' | 'albums' | 'members';

// Albums first: they are what a workspace is opened for (Round 5, board
// 295). It opened on Overview, with the albums a tap away.
const SEGMENTS: { key: Segment; label: string }[] = [
  { key: 'albums', label: 'Albums' },
  { key: 'overview', label: 'Overview' },
  { key: 'members', label: 'Members' },
];

/** "Private", "Shared with 2", "Offered to 1": who can open an album. */
function sharingLabel(album: Album): string {
  if ((album.shared_with ?? 0) > 0) return `Shared with ${album.shared_with}`;
  if ((album.offered_to ?? 0) > 0) return `Offered to ${album.offered_to}`;
  return 'Private';
}

/** When an invitation went out, in the middle of a line: "3h ago", "yesterday", "Sat, Dec 19". */
function sentWhen(iso: string): string {
  const said = agoLabel(iso);
  return said === 'Yesterday' ? 'yesterday' : said;
}

/** A list on its way. The skeleton brings the page's margin and the space above it. */
function ListLoading({ count }: { count: number }) {
  return (
    <View className="-mx-5 -mt-3">
      <CardListSkeleton count={count} />
    </View>
  );
}

/** A heading, and what is under it. */
function Section({
  title,
  action,
  children,
}: {
  title: string;
  action?: { label: string; onPress: () => void; accessibilityLabel?: string };
  children: ReactNode;
}) {
  return (
    <View className="gap-2.5">
      <SectionHeading action={action}>{title}</SectionHeading>
      {children}
    </View>
  );
}

/**
 * A row with a button of its own. ListRow is pressed as a whole, and a screen
 * reader cannot reach a button inside one.
 */
function RowWithButton({
  lead,
  title,
  note,
  children,
}: {
  lead: ReactNode;
  title: string;
  note: string;
  children: ReactNode;
}) {
  return (
    <View className="min-h-[52px] flex-row items-center gap-3 px-4 py-2.5">
      {lead}
      <View className="flex-1 min-w-0">
        <Text className="text-foreground text-body font-semibold">{title}</Text>
        <Text className="text-muted-foreground text-meta">{note}</Text>
      </View>
      {children}
    </View>
  );
}

/** A round button that sits on the cover photograph: dark in both themes, over any picture. */
function OnCover({ icon, label, onPress }: { icon: LucideIcon; label: string; onPress: () => void }) {
  return (
    <View className="rounded-full bg-scrim/55">
      <IconButton icon={icon} label={label} onPress={onPress} color="#FFFFFF" />
    </View>
  );
}

/**
 * The top of a workspace: a photograph from it, then its name, what it holds
 * and whose it is.
 *
 * It was a band tinted with the workspace's colour, a letter on a square, and
 * three tiles of counts. A workspace is a client's photographs; the one thing
 * its own page did not show was any of them.
 */
function Hero({
  workspace,
  whose,
  onMore,
}: {
  workspace: Workspace;
  /** "Yours · 3 members", or who shared it and as what. */
  whose: string;
  onMore?: () => void;
}) {
  const { width } = useWindowDimensions();
  const holds = [
    workspace.album_count > 0 ? plural(workspace.album_count, 'album') : 'No albums yet',
    workspace.media_count > 0 ? plural(workspace.media_count, 'file') : null,
    // Its size only for the owner: the API keeps a member's share of
    // somebody else's storage to itself.
    workspace.storage_bytes ? sizeText(workspace.storage_bytes) : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <View>
      <View>
        <WorkspaceCover workspace={workspace} width={width} height={Math.round(width * 0.5)} radius={0} />
        {/* Where a ScreenHeader has them, so Back stays put as the page loads. */}
        <View className="absolute left-5 right-5 top-3 flex-row justify-between">
          <OnCover icon={ArrowLeftIcon} label="Go back" onPress={() => goBackOr('/(app)/(tabs)/workspaces')} />
          {onMore ? <OnCover icon={MoreHorizontalIcon} label="Workspace options" onPress={onMore} /> : null}
        </View>
      </View>
      <View className="px-5 pt-4">
        <Text
          accessibilityRole="header"
          className="text-foreground text-title font-bold tracking-tight"
          numberOfLines={2}
        >
          {workspace.name}
        </Text>
        <Text className="text-secondary-foreground text-body mt-1">{holds}</Text>
        <Text className="text-muted-foreground text-meta mt-0.5">
          {workspace.archived_at ? 'Archived · ' : ''}
          {whose}
        </Text>
        {workspace.description ? (
          <Text className="text-secondary-foreground text-body mt-2.5" numberOfLines={3}>
            {workspace.description}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

function EventRow({ event, first }: { event: ScheduleEvent; first: boolean }) {
  const date = new Date(`${event.event_date}T00:00:00`);
  const when = [event.event_time ? clockTime(`${event.event_date}T${event.event_time}`) : 'All day', event.location]
    .filter(Boolean)
    .join(' · ');
  return (
    <ListRow
      first={first}
      // The tile every dated row starts with, so dates line up here as they
      // do on Home and the Schedule.
      lead={
        <DateTile
          small={date.toLocaleDateString('en-US', { weekday: 'short' }).toUpperCase()}
          large={date.getDate()}
        />
      }
      title={event.title}
      note={when}
      accessibilityLabel={`${event.title}, ${dayLabel(event.event_date)}, ${when}`}
      onPress={() => router.push(`/schedule/${event.id}`)}
    />
  );
}

/**
 * A workspace's albums as pictures, two across.
 *
 * They were rows with a 56pt thumbnail and a chevron: a list of names in the
 * one place where the covers are what tell the albums apart. A private album
 * wears a lock on its cover; for the others the line under the name is who it
 * is shared with, or what you may do in it.
 */
function AlbumGrid({
  albums,
  showSharing = false,
  showAccess = false,
  onNewAlbum,
}: {
  albums: Album[];
  /** The owner's view: say which albums nobody else can open. */
  showSharing?: boolean;
  /** A member's view: say what they may do in each. */
  showAccess?: boolean;
  /** The owner's view: a last tile that makes another album here. */
  onNewAlbum?: () => void;
}) {
  const { width, fontScale } = useWindowDimensions();
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const tile = Math.floor((width - 2 * PAGE_MARGIN - CARD_GAP) / 2);
  // As tall as an AlbumCard with a note: its cover, then three lines. Beside a
  // card it stretches to match by itself; this is for a row of its own.
  const cardHeight = Math.round(tile * 0.75 + 2 * CARD_PADDING + 2 * 3.5 + (21 + 18 + 18) * fontScale);

  return (
    <View className="flex-row flex-wrap" style={{ gap: CARD_GAP }}>
      {albums.map((album) => {
        const sharing = showSharing ? sharingLabel(album) : null;
        const access =
          showAccess && album.my_access && album.my_access !== 'owner'
            ? `Can ${ACCESS_LABEL[album.my_access].toLowerCase()}`
            : null;
        return (
          <AlbumCard
            key={album.id}
            album={album}
            width={tile}
            note={sharing ?? access ?? ''}
            locked={sharing === 'Private'}
          />
        );
      })}
      {onNewAlbum ? (
        <Pressable
          onPress={onNewAlbum}
          accessibilityRole="button"
          accessibilityLabel="New album"
          className="rounded-[20px] border border-dashed border-border items-center justify-center gap-2 active:opacity-60"
          style={{ width: tile, minHeight: cardHeight }}
        >
          <FolderPlusIcon size={20} color={palette.primary} />
          <Text className="text-primary text-body font-semibold">New album</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** The owner's workspace: what is in it, what needs doing, and who is here. */
function OwnerView({
  workspace,
  initialSegment,
}: {
  workspace: Workspace;
  initialSegment: Segment;
}) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const pageBottom = usePageBottom();
  const confirm = useConfirm();
  const { guardAlbumCreate } = usePlanLimits();
  const [segment, setSegment] = useState<Segment>(initialSegment);
  const [refreshing, setRefreshing] = useState(false);
  const [options, setOptions] = useState(false);

  const id = workspace.id;
  const albumsQuery = useAlbums({ workspace_id: id, orderBy: 'created_at', direction: 'desc', limit: 100 });
  const membersQuery = useWorkspaceMembers(id);
  // Latest-dated first, so the future is what fits in the page. Oldest
  // first, a workspace with fifty past events showed nothing coming up.
  const {
    events,
    isLoading: eventsLoading,
    loadFailed: eventsFailed,
    refetch: refetchEvents,
  } = useScheduleEvents({
    workspace_id: id,
    orderBy: 'event_date',
    direction: 'desc',
    limit: 100,
  });
  const update = useUpdateWorkspace();
  const remove = useDeleteWorkspace();
  const resend = useResendInvitation();
  const cancelInvite = useDeleteCollaborator();

  const albums = albumsQuery.albums;
  const members = membersQuery.members;
  const present = members.filter((m) => m.status === 'owner' || m.status === 'accepted');
  const invites = members.filter((m) => m.status === 'pending' || m.status === 'declined');
  const waiting = members.filter((m) => m.status === 'pending');
  const waitingIds = useMemo(
    () =>
      new Set(members.flatMap((m) => (m.status === 'pending' && m.user_id ? [m.user_id] : []))),
    [members],
  );
  const hasPeople = workspace.collaborator_count + workspace.pending_count > 0;
  const unshared = hasPeople
    ? albums.filter((a) => (a.shared_with ?? 0) === 0 && (a.offered_to ?? 0) === 0)
    : [];
  // Compared against the moment, not the date — a 9am event is not upcoming
  // that evening.
  const upcoming = events
    .filter((e) => isEventUpcoming(e.event_date, e.event_time))
    .sort((a, b) => `${a.event_date} ${a.event_time ?? ''}`.localeCompare(`${b.event_date} ${b.event_time ?? ''}`))
    .slice(0, 2);

  const onRefresh = async () => {
    setRefreshing(true);
    await Promise.all([albumsQuery.refetch(), membersQuery.refetch(), refetchEvents()]);
    setRefreshing(false);
  };

  const newAlbum = guardAlbumCreate(() => router.push(`/albums/create?workspaceId=${id}`), workspace);

  // Upload stays in this workspace: its albums only, then the picker.
  const { user } = useAuth();
  const upload = useAlbumUploadTo({ albums, userId: user?.id, onNoAlbum: newAlbum });

  // Each invitation being sent again, so only its own button says so.
  const [sending, setSending] = useState<ReadonlySet<string>>(new Set());
  const sendAgain = async (member: WorkspaceMember) => {
    const invite = member.id!;
    setSending((now) => new Set(now).add(invite));
    try {
      await resend.mutateAsync(invite);
      toast(`Sent again — ${firstName(member.name)} has the invitation`);
    } catch (err) {
      toastError('Not sent', err, () => void sendAgain(member));
    }
    setSending((now) => new Set([...now].filter((other) => other !== invite)));
  };

  const confirmCancel = (member: WorkspaceMember) =>
    confirm.ask({
      title: `Cancel the invitation to ${firstName(member.name)}?`,
      message: 'It disappears from their Workspaces. You can invite them again whenever you like.',
      cancelLabel: 'Keep it',
      // "Cancel invitation" in full is cut short on half a card.
      confirmLabel: 'Cancel it',
      busyLabel: 'Cancelling…',
      onConfirm: () => cancelInvite.mutateAsync(member.id!),
    });

  const toggleArchive = () => {
    const archiving = !workspace.archived_at;
    update.mutate(
      { id, archived: archiving },
      {
        onSuccess: () => {
          if (archiving) {
            toast(`${workspace.name} is archived. Find it under Archived, at the bottom of your workspaces.`);
            router.back();
          } else {
            toast(`${workspace.name} is back in your workspaces`);
          }
        },
        onError: (err: Error) => toastError('Couldn’t change that', err, toggleArchive),
      },
    );
  };

  const confirmDelete = () =>
    confirm.ask({
      title: `Delete ${workspace.name}?`,
      message: deleteConsequence(workspace),
      onConfirm: () => remove.mutateAsync({ id }),
      onDone: () => {
        toast(`${workspace.name} is in Recently deleted`);
        router.dismissTo('/(app)/(tabs)/workspaces');
      },
    });

  return (
    <ScrollView
      className="flex-1"
      showsVerticalScrollIndicator={false}
      contentContainerStyle={{ paddingBottom: pageBottom }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={palette.primary} />}
    >
      <Hero workspace={workspace} whose={ownerLine(workspace)} onMore={() => setOptions(true)} />
      <OfflineStrip className="mt-4" />

      <View className="px-5 pt-4 gap-4">
        {/* One filled button, and the rest quiet beside it. They were four
            equal chips, so nothing said which one the screen is for. */}
        <View className="flex-row gap-2">
          <Button
            icon={UploadIcon}
            label="Upload"
            busy={upload.busy && 'Preparing…'}
            onPress={upload.start}
            className="flex-1"
          />
          <IconButton filled icon={PlusIcon} label="New album" onPress={newAlbum} />
          <IconButton
            filled
            icon={UserPlusIcon}
            label="Invite someone"
            onPress={() => router.push(`/workspaces/${id}/invite`)}
          />
          <IconButton
            filled
            icon={CalendarPlusIcon}
            label="Add to the schedule"
            onPress={() => router.push(`/schedule/create?workspaceId=${id}`)}
          />
        </View>

        {/* The workspace's pages, as your own page's and Jobs' are. Out to
            the screen edges, so the rule under them runs the full width. */}
        <View className="-mx-5">
          <PageTabs<Segment> tabs={SEGMENTS} value={segment} onChange={setSegment} />
        </View>

        {segment === 'overview' && (
          <View className="gap-5">
            {unshared.length > 0 || waiting.length > 0 ? (
              <View className="gap-4">
                {unshared.length > 0 && (
                  <FormCard>
                    <RowWithButton
                      lead={<LockIcon size={20} color={palette.warning} />}
                      title={
                        unshared.length === 1
                          ? `${unshared[0].name} isn’t shared yet`
                          : `${unshared.length} albums aren’t shared yet`
                      }
                      note="New albums start private."
                    >
                      <Button
                        size="sm"
                        label="Share"
                        accessibilityHint="Opens Members"
                        onPress={() => setSegment('members')}
                      />
                    </RowWithButton>
                  </FormCard>
                )}
                {waiting.length > 0 && (
                  <FormCard>
                    <RowWithButton
                      lead={<RefreshCwIcon size={20} color={palette.secondaryForeground} />}
                      title={
                        waiting.length === 1
                          ? `${firstName(waiting[0].name)} hasn’t answered yet`
                          : `${waiting.length} invitations waiting`
                      }
                      note={
                        waiting.length === 1
                          ? `Sent ${sentWhen(waiting[0].invited_at)}, as ${roleInSentence(waiting[0].role)}.`
                          : 'Resend or cancel them from Members.'
                      }
                    >
                      {waiting.length === 1 ? (
                        <Button
                          size="sm"
                          label="Resend"
                          accessibilityLabel={`Resend the invitation to ${firstName(waiting[0].name)}`}
                          busy={sending.has(waiting[0].id!) && 'Sending…'}
                          onPress={() => void sendAgain(waiting[0])}
                        />
                      ) : (
                        <Button
                          size="sm"
                          label="See"
                          accessibilityHint="Opens Members"
                          onPress={() => setSegment('members')}
                        />
                      )}
                    </RowWithButton>
                  </FormCard>
                )}
              </View>
            ) : null}

            <Section title="What’s been happening">
              <WorkspaceActivity workspaceId={id} waiting={waitingIds} limit={6} />
            </Section>

            <Section
              title="Coming up"
              action={{
                label: 'Add',
                accessibilityLabel: 'Add to the schedule',
                onPress: () => router.push(`/schedule/create?workspaceId=${id}`),
              }}
            >
              {eventsLoading ? (
                <ListLoading count={1} />
              ) : (
                <FormCard>
                  {eventsFailed && events.length === 0 ? (
                    <LoadFailed what="the schedule" onRetry={() => void refetchEvents()} compact />
                  ) : upcoming.length === 0 ? (
                    <Text className="text-muted-foreground text-meta p-4">Nothing scheduled for this workspace.</Text>
                  ) : (
                    upcoming.map((event, i) => <EventRow key={event.id} event={event} first={i === 0} />)
                  )}
                </FormCard>
              )}
            </Section>
          </View>
        )}

        {segment === 'albums' &&
          (albumsQuery.isLoading ? (
            <ListLoading count={3} />
          ) : albumsQuery.loadFailed && albums.length === 0 ? (
            <FormCard>
              <LoadFailed what="these albums" onRetry={() => albumsQuery.refetch()} compact />
            </FormCard>
          ) : albums.length === 0 ? (
            <FormCard>
              <EmptyState
                compact
                icon={LayersIcon}
                title="No albums yet"
                body="An album holds one shoot or one delivery."
                action={{ label: 'Create the first album', onPress: newAlbum }}
              />
            </FormCard>
          ) : (
            <AlbumGrid albums={albums} showSharing={hasPeople} onNewAlbum={newAlbum} />
          ))}

        {segment === 'members' && (
          <View className="gap-5">
            <View className="gap-4">
              <View className="flex-row items-center gap-3">
                <Text className="text-muted-foreground text-meta flex-1">Everyone here can see who else is.</Text>
                <Button
                  icon={UserPlusIcon}
                  label="Invite"
                  onPress={() => router.push(`/workspaces/${id}/invite`)}
                />
              </View>
              {membersQuery.isLoading ? (
                <ListLoading count={3} />
              ) : (
                <FormCard>
                  {membersQuery.loadFailed && members.length === 0 ? (
                    <LoadFailed what="who is here" onRetry={() => membersQuery.refetch()} compact />
                  ) : (
                    present.map((member, i) => (
                      <ListRow
                        key={member.id ?? `owner-${member.user_id}`}
                        first={i === 0}
                        lead={<PersonFace name={member.name} url={member.avatar_url} size={40} />}
                        title={`${member.name}${member.is_you ? ' (you)' : ''}`}
                        note={
                          member.status === 'owner'
                            ? 'Owner · everything'
                            : `${ROLE_LABEL[member.role]} · ${accessPhrase(member, workspace.album_total)}`
                        }
                        // The owner's own row opens nothing: theirs is everything.
                        onPress={
                          member.status === 'owner'
                            ? undefined
                            : () => router.push(`/workspaces/${id}/member/${member.id}`)
                        }
                        accessibilityHint={
                          member.status === 'owner' ? undefined : 'Change their role and what they can do in each album'
                        }
                      />
                    ))
                  )}
                </FormCard>
              )}
            </View>

            {invites.length > 0 && (
              <Section title="Invites">
                <FormCard>
                  {invites.map((member, i) => {
                    const face = <PersonFace name={member.name} url={member.avatar_url} size={40} />;
                    const name = firstName(member.name);
                    const note = `${ROLE_LABEL[member.role]} · ${
                      member.status === 'pending' ? `invited ${sentWhen(member.invited_at)}` : 'declined'
                    }`;
                    return (
                      <View key={member.id} className={i > 0 ? 'border-t border-border/40' : ''}>
                        {member.status === 'pending' ? (
                          <>
                            <ListRow
                              first
                              lead={face}
                              title={member.name}
                              note={note}
                              trailing={
                                <View className="flex-row items-center gap-2">
                                  <Pill tone="warning">Waiting</Pill>
                                  <ChevronRightIcon size={16} color={palette.mutedForeground} />
                                </View>
                              }
                              onPress={() => router.push(`/workspaces/${id}/member/${member.id}`)}
                              accessibilityLabel={`${member.name}, ${note}, waiting`}
                              accessibilityHint="Choose their role and what they see once they accept"
                            />
                            {/* Under the name, past the face. */}
                            <View className="flex-row flex-wrap gap-2 pl-[64px] pr-4 pb-3">
                              <Button
                                size="sm"
                                tone="quiet"
                                label="Cancel invitation"
                                accessibilityLabel={`Cancel the invitation to ${name}`}
                                onPress={() => confirmCancel(member)}
                              />
                              <Button
                                size="sm"
                                label="Resend"
                                accessibilityLabel={`Resend the invitation to ${name}`}
                                busy={sending.has(member.id!) && 'Sending…'}
                                onPress={() => void sendAgain(member)}
                              />
                            </View>
                          </>
                        ) : (
                          <RowWithButton lead={face} title={member.name} note={note}>
                            <Button
                              size="sm"
                              label="Invite again"
                              accessibilityLabel={`Invite ${name} again`}
                              onPress={() => router.push(`/workspaces/${id}/invite?person=${member.user_id ?? ''}`)}
                            />
                          </RowWithButton>
                        )}
                      </View>
                    );
                  })}
                </FormCard>
              </Section>
            )}
          </View>
        )}
      </View>

      <ActionSheet
        visible={options}
        title={workspace.name}
        onClose={() => setOptions(false)}
        actions={[
          // Named as the screen it opens is, and the other two as they are there.
          { label: 'Workspace settings', onPress: () => router.push(`/workspaces/${id}/edit`) },
          { label: workspace.archived_at ? 'Bring back from archive' : 'Archive workspace', onPress: toggleArchive },
          { label: 'Delete workspace', destructive: true, onPress: confirmDelete },
        ]}
      />
      <AlbumUploadToSheet
        {...upload.sheet}
        workspaceName={workspace.name}
        onNewAlbum={() => {
          upload.sheet.onClose();
          newAlbum();
        }}
      />
      {confirm.element}
    </ScrollView>
  );
}

/**
 * A workspace someone else owns: the albums shared with you and what you can
 * do in each, who else is here, what has been happening in your albums, and a
 * way out. Nothing that is the owner's to decide.
 */
function SharedView({ workspace }: { workspace: Workspace }) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const pageBottom = usePageBottom();
  const confirm = useConfirm();
  const [refreshing, setRefreshing] = useState(false);
  const id = workspace.id;
  const albumsQuery = useAlbums({ workspace_id: id, orderBy: 'created_at', direction: 'desc', limit: 100 });
  const membersQuery = useWorkspaceMembers(id);
  const leave = useLeaveWorkspace();

  const albums = albumsQuery.albums;
  const owner = firstName(workspace.owner.name);
  const hidden = Math.max(0, workspace.album_total - workspace.album_count);
  const uploadable = albums.filter((a) => a.my_access === 'upload' || a.my_access === 'manage');
  const { user } = useAuth();
  const upload = useAlbumUploadTo({ albums: uploadable, userId: user?.id });

  const onRefresh = async () => {
    setRefreshing(true);
    await Promise.all([albumsQuery.refetch(), membersQuery.refetch()]);
    setRefreshing(false);
  };

  const confirmLeave = () =>
    confirm.ask({
      title: `Leave ${workspace.name}?`,
      message: `You lose access to its albums straight away, and ${owner} is told. Anything you uploaded stays in ${owner}’s albums. ${owner} can invite you again.`,
      cancelLabel: 'Stay',
      confirmLabel: 'Leave',
      busyLabel: 'Leaving…',
      onConfirm: () => leave.mutateAsync(id),
      onDone: () => router.dismissTo('/(app)/(tabs)/workspaces'),
    });

  return (
    <ScrollView
      className="flex-1"
      showsVerticalScrollIndicator={false}
      contentContainerStyle={{ paddingBottom: pageBottom }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={palette.primary} />}
    >
      <Hero
        workspace={workspace}
        whose={`Shared by ${workspace.owner.name} · you’re ${roleInSentence(workspace.my_role, true)}`}
      />
      <OfflineStrip className="mt-4" />

      <View className="px-5 pt-4 gap-5">
        <View className="flex-row gap-2">
          {uploadable.length > 0 && (
            <Button
              icon={UploadIcon}
              label="Upload"
              busy={upload.busy && 'Preparing…'}
              onPress={upload.start}
              className="flex-1"
            />
          )}
          <IconButton
            filled
            icon={CalendarPlusIcon}
            label="Open the schedule"
            onPress={() => goToTab('/(app)/(tabs)/schedule')}
          />
        </View>

        <Section title="Albums shared with you">
          {albumsQuery.isLoading ? (
            <ListLoading count={2} />
          ) : albumsQuery.loadFailed && albums.length === 0 ? (
            <FormCard>
              <LoadFailed what="these albums" onRetry={() => albumsQuery.refetch()} compact />
            </FormCard>
          ) : albums.length === 0 ? (
            <FormCard>
              <EmptyState
                compact
                icon={LayersIcon}
                title="No albums shared with you yet"
                body={`They appear here as soon as ${owner} shares one.`}
              />
            </FormCard>
          ) : (
            <AlbumGrid albums={albums} showAccess />
          )}
          {hidden > 0 && (
            <Text className="text-muted-foreground text-meta">
              {hidden === 1
                ? `${owner}’s other album isn’t shared with you.`
                : `${owner}’s other ${hidden} albums aren’t shared with you.`}
            </Text>
          )}
        </Section>

        <Section title="What’s been happening">
          <WorkspaceActivity workspaceId={id} limit={6} />
        </Section>

        <Section title="Who’s here">
          {membersQuery.isLoading ? (
            <ListLoading count={3} />
          ) : (
            <FormCard>
              {membersQuery.loadFailed && membersQuery.members.length === 0 ? (
                <LoadFailed what="who is here" onRetry={() => membersQuery.refetch()} compact />
              ) : (
                membersQuery.members.map((member, i) => (
                  <ListRow
                    key={member.id ?? `owner-${member.user_id}`}
                    first={i === 0}
                    lead={<PersonFace name={member.name} url={member.avatar_url} size={40} />}
                    title={`${member.name}${member.is_you ? ' (you)' : ''}`}
                    note={ROLE_LABEL[member.role]}
                  />
                ))
              )}
            </FormCard>
          )}
        </Section>

        <TextButton tone="danger" icon={LogOutIcon} label="Leave workspace" onPress={confirmLeave} />
      </View>
      {/* Only the albums you may add to; a new album here is the owner's to make. */}
      <AlbumUploadToSheet {...upload.sheet} workspaceName={workspace.name} />
      {confirm.element}
    </ScrollView>
  );
}

export default function WorkspaceDetailScreen() {
  const { id, tab } = useLocalSearchParams<{ id: string; tab?: string }>();
  const { data: workspace, error, isError, isPaused, refetch } = useWorkspace(id);
  const initialSegment: Segment = tab === 'members' || tab === 'overview' ? tab : 'albums';

  // Deleted, left, removed, or never there: one answer, since the server gives
  // one, and only for a 404 or 403. Offline, or a server having a bad minute,
  // it told people their workspace might be gone.
  if (!workspace) {
    return (
      <DetailFallback
        title="Workspace"
        what="this workspace"
        gone="It may have been deleted, or you are no longer a member."
        icon={FolderXIcon}
        fallback="/(app)/(tabs)/workspaces"
        error={error}
        failed={isError || isPaused}
        onRetry={() => void refetch()}
      />
    );
  }

  return (
    <SafeAreaView edges={['top']} className="flex-1 bg-background">
      {workspace.is_owner ? (
        <OwnerView workspace={workspace} initialSegment={initialSegment} />
      ) : (
        <SharedView workspace={workspace} />
      )}
    </SafeAreaView>
  );
}
