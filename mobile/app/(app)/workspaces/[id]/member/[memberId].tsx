import { View, Text, ScrollView } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { UserMinusIcon, UsersIcon } from 'lucide-react-native';
import {
  useCollaboratorAlbums,
  useDeleteCollaborator,
  useSetCollaboratorAlbums,
  useUpdateCollaborator,
  useWorkspace,
  useWorkspaceMembers,
} from '@/src/hooks';
import type { CollaboratorRole, MediaAccess } from '@/src/api';
import {
  ACCESS_HINT,
  ACCESS_LABEL,
  ACCESS_LEVELS,
  INVITE_ROLES,
  ROLE_LABEL,
  albumContents,
  firstName,
} from '@/src/lib/workspaces';
import { TextButton } from '@/components/Button';
import { useConfirm } from '@/components/ConfirmSheet';
import { DetailFallback } from '@/components/DetailFallback';
import { EmptyState } from '@/components/EmptyState';
import { ChoiceChip, ChoiceChips, FormCard, FormFooter, FormSaveError, FormSection } from '@/components/Form';
import { FormHeader } from '@/components/FormHeader';
import { InsetFrame } from '@/components/InsetFrame';
import { ListRow } from '@/components/ListRow';
import { LoadFailed } from '@/components/LoadFailed';
import { PersonFace } from '@/components/PersonFace';
import { goBackOr } from '@/components/ScreenHeader';
import { CardListSkeleton } from '@/components/Skeleton';
import { ChoiceSheet } from '@/components/WorkspaceBits';
import { shortDate } from '@/src/lib/dates';
import { useDiscardGuard } from '@/src/lib/discard-guard';
import { PAGE_MARGIN, SECTION_GAP } from '@/src/lib/layout';
import { toast } from '@/src/lib/toast';

/** No grant, then the levels. */
type Level = MediaAccess | 'none';

/**
 * One member of your workspace: their role, what they can do in each album,
 * and what albums you add later give them.
 *
 * Save waits for the albums to load. The sheet that did this before let Save
 * go first — and a selection is the whole list, so an early tap removed every
 * album the person had.
 */
export default function MemberAccessScreen() {
  const { id, memberId } = useLocalSearchParams<{ id: string; memberId: string }>();

  const { data: workspace } = useWorkspace(id);
  const {
    members,
    isLoading: loadingMembers,
    loadFailed: membersFailed,
    error: membersError,
    refetch: refetchMembers,
  } = useWorkspaceMembers(id);
  // Someone still invited too. "Isn't shared yet → Share" brought you to
  // Members, where an invitee offered only Resend and Cancel: no way to say
  // what they should see. The API takes it either way; it applies once they
  // accept.
  const member = members.find(
    (m) => m.id === memberId && (m.status === 'accepted' || m.status === 'pending'),
  );
  const invited = member?.status === 'pending';
  const albumsQuery = useCollaboratorAlbums(memberId ?? null);
  const albums = albumsQuery.albums;

  const updateRole = useUpdateCollaborator();
  const saveAlbums = useSetCollaboratorAlbums();
  const remove = useDeleteCollaborator();
  const confirm = useConfirm();

  // What they have today is where every choice starts: derived, so it is right
  // from the render the data arrives, and only copied once something changes.
  const current: Record<string, Level> = {};
  for (const album of albums) current[album.id] = album.shared ? (album.media_access ?? 'view') : 'none';
  const [picked, setPicked] = useState<Record<string, Level> | null>(null);
  const levels = picked ?? current;
  const [role, setRole] = useState<CollaboratorRole | null>(null);
  const [later, setLater] = useState<Level | null>(null);
  const [choosing, setChoosing] = useState<{ albumId: string | null } | null>(null);
  // Why the last Save failed, said above the button.
  const [saveError, setSaveError] = useState<unknown>(null);
  // Save is two steps, the role and then the albums. The role that has gone
  // through already, so a second try sends only what is left, and what is said
  // about a failure is true: it said nothing was saved.
  const [savedRole, setSavedRole] = useState<CollaboratorRole | null>(null);
  // A role or an album's access changed and not saved: Back asks first
  // (board 333). Null until something is tapped, so looking asks nothing.
  const { allowLeave } = useDiscardGuard({ picked, role, later });

  const leave = () => goBackOr(`/workspaces/${id}`);

  // A list that did not load has nobody in it; that is not "they left".
  if (!member && (loadingMembers || (membersFailed && members.length === 0))) {
    return (
      <DetailFallback
        form
        title="Member"
        what="this member"
        gone="The workspace was deleted, or you no longer have access to it."
        error={membersError}
        failed={!loadingMembers}
        onRetry={() => void refetchMembers()}
      />
    );
  }

  if (!member) {
    return (
      <InsetFrame edges={['top']}>
        <FormHeader title="Member" onClose={leave} />
        <View className="flex-1 justify-center pb-12">
          <EmptyState
            icon={UsersIcon}
            title="Not in this workspace any more"
            body="They may have left, or been removed."
            action={{ label: 'Go back', onPress: leave }}
          />
        </View>
      </InsetFrame>
    );
  }

  const name = firstName(member.name);
  const currentRole = savedRole ?? member.role;
  const currentLater: Level = member.access?.new_albums ?? 'none';
  const roleNow = role ?? currentRole;
  const laterNow = later ?? currentLater;
  const albumsChanged = picked !== null && albums.some((a) => (picked[a.id] ?? 'none') !== current[a.id]);
  const dirty = albumsChanged || roleNow !== currentRole || laterNow !== currentLater;
  const saving = updateRole.isPending || saveAlbums.isPending;
  const ready = albumsQuery.isSuccess && dirty && !saving;

  const save = async () => {
    setSaveError(null);
    try {
      if (roleNow !== currentRole) {
        await updateRole.mutateAsync({ id: member.id!, role: roleNow });
        setSavedRole(roleNow);
      }
      if (albumsChanged || laterNow !== currentLater) {
        await saveAlbums.mutateAsync({
          id: member.id!,
          albums: albums
            .filter((a) => levels[a.id] && levels[a.id] !== 'none')
            .map((a) => ({ album_id: a.id, media_access: levels[a.id] as MediaAccess })),
          newAlbumAccess: laterNow === 'none' ? null : laterNow,
        });
      }
      allowLeave();
      leave();
      toast('Saved');
    } catch (err) {
      setSaveError(err);
    }
  };

  const confirmRemove = () =>
    confirm.ask({
      title: `Remove ${name} from ${workspace?.name ?? 'this workspace'}?`,
      message: `${name} loses access to this workspace and all of its albums. Anything ${name} uploaded stays in your albums, and ${name} stays in your connections.`,
      confirmLabel: 'Remove',
      busyLabel: 'Removing…',
      onConfirm: () => remove.mutateAsync(member.id!),
      onDone: () => {
        allowLeave();
        leave();
        toast(`Removed ${name}`);
      },
    });

  const levelOptions = (includeNone: string) => [
    { value: 'none' as Level, label: includeNone },
    ...ACCESS_LEVELS.map((level) => ({
      value: level as Level,
      label: ACCESS_LABEL[level],
      description: ACCESS_HINT[level],
    })),
  ];

  const choosingAlbum = choosing?.albumId ? albums.find((a) => a.id === choosing.albumId) : null;
  const since = member.responded_at ? shortDate(member.responded_at) : null;

  return (
    <InsetFrame edges={['top']}>
      {/* The person's name leads the page, so the bar only says what this is. */}
      <FormHeader title="Member" onClose={leave} />
      <ScrollView
        className="flex-1"
        contentContainerStyle={{ padding: PAGE_MARGIN, paddingBottom: 32, gap: SECTION_GAP }}
        showsVerticalScrollIndicator={false}
      >
        <View className="flex-row items-center gap-3">
          <PersonFace name={member.name} url={member.avatar_url} size={52} />
          <View className="flex-1 min-w-0">
            <Text accessibilityRole="header" className="text-foreground text-title font-bold" numberOfLines={1}>
              {member.name}
            </Text>
            <Text className="text-muted-foreground text-meta mt-0.5" numberOfLines={2}>
              {invited
                ? 'Invited, hasn’t joined yet. What you choose here is theirs when they accept.'
                : `${workspace ? `In ${workspace.name}` : 'In this workspace'}${since ? ` since ${since}` : ''}`}
            </Text>
          </View>
        </View>

        <FormSection title="Role">
          <View accessibilityRole="radiogroup">
            <ChoiceChips>
              {INVITE_ROLES.map((r) => (
                <ChoiceChip key={r} label={ROLE_LABEL[r]} selected={r === roleNow} onPress={() => setRole(r)} />
              ))}
            </ChoiceChips>
          </View>
          <Text className="text-muted-foreground text-meta">
            A role is a label. What {name} can do is set album by album below.
          </Text>
        </FormSection>

        <FormSection title={`What ${name} can do in each album`}>
          {albumsQuery.isLoading ? (
            // The skeleton keeps a page's margin; it is inside one here.
            <View className="-mx-5 -mt-3">
              <CardListSkeleton count={3} />
            </View>
          ) : (
            <FormCard>
              {albumsQuery.loadFailed && !albumsQuery.isSuccess ? (
                <LoadFailed what="the albums" onRetry={() => void albumsQuery.refetch()} inline />
              ) : albums.length === 0 ? (
                <Text className="text-muted-foreground text-meta p-4">
                  No albums yet. Choose below what {name} gets when you add one.
                </Text>
              ) : (
                albums.map((album, i) => {
                  const value = levels[album.id] ?? 'none';
                  return (
                    <ListRow
                      key={album.id}
                      first={i === 0}
                      title={album.name}
                      note={albumContents(album)}
                      value={value === 'none' ? 'Can’t see' : ACCESS_LABEL[value]}
                      onPress={() => setChoosing({ albumId: album.id })}
                    />
                  );
                })
              )}
            </FormCard>
          )}
        </FormSection>

        <FormCard>
          <ListRow
            first
            title="Albums you add later"
            note={laterNow === 'none' ? `Stay private until you share them with ${name}` : `Shared with ${name} straight away`}
            value={laterNow === 'none' ? 'Don’t share' : ACCESS_LABEL[laterNow]}
            onPress={() => setChoosing({ albumId: null })}
          />
        </FormCard>

        <TextButton tone="danger" icon={UserMinusIcon} label="Remove from workspace" onPress={confirmRemove} />
      </ScrollView>

      <FormFooter
        label={saving ? 'Saving…' : 'Save'}
        onPress={() => void save()}
        disabled={!ready}
        busy={saving}
        notice={
          saveError ? (
            <FormSaveError
              error={saveError}
              title="Couldn’t save"
              partly={savedRole && savedRole === roleNow ? 'The role was saved, but not the albums.' : undefined}
            />
          ) : undefined
        }
      />

      <ChoiceSheet<Level>
        visible={!!choosing}
        title={
          choosingAlbum
            ? `What ${name} can do in ${choosingAlbum.name}`
            : `Albums you add later`
        }
        hint={choosingAlbum ? undefined : `What ${name} gets in each album you make from now on.`}
        options={levelOptions(choosingAlbum ? 'Can’t see it' : 'Don’t share')}
        value={choosingAlbum ? (levels[choosingAlbum.id] ?? 'none') : laterNow}
        onChoose={(value) => {
          if (choosingAlbum) setPicked({ ...levels, [choosingAlbum.id]: value });
          else setLater(value);
        }}
        onClose={() => setChoosing(null)}
      />
      {confirm.element}
    </InsetFrame>
  );
}
