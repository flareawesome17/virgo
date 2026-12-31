import { View, Text, Pressable } from 'react-native';
import { KeyboardFrame, KeyboardScroll } from '@/components/KeyboardForm';
import { InsetFrame } from '@/components/InsetFrame';
import { ROLE_DEFAULT_ACCESS, type CollaboratorRole, type MediaAccess } from '@/src/api';
import {
  useAlbums,
  useCreateCollaborator,
  useFriends,
  useWorkspace,
  useWorkspaceMembers,
} from '@/src/hooks';
import { useLocalSearchParams } from 'expo-router';
import { goToTab } from '@/src/lib/navigation';
import { useMemo, useState } from 'react';
import { UsersIcon } from 'lucide-react-native';
import { EmptyState } from '@/components/EmptyState';
import { FormCard, FormFooter, FormSaveError, FormSection, FormSwitchRow } from '@/components/Form';
import { FormHeader } from '@/components/FormHeader';
import { ListRow } from '@/components/ListRow';
import { LoadFailed } from '@/components/LoadFailed';
import { PersonFace } from '@/components/PersonFace';
import { PickMark } from '@/components/PickMark';
import { PickRow } from '@/components/PickRow';
import { goBackOr } from '@/components/ScreenHeader';
import { SearchField } from '@/components/SearchField';
import { CardListSkeleton } from '@/components/Skeleton';
import { ChoiceSheet } from '@/components/WorkspaceBits';
import {
  ACCESS_HINT,
  ACCESS_LABEL,
  ACCESS_LEVELS,
  INVITE_ROLES,
  ROLE_BLURB,
  ROLE_LABEL,
  firstName,
  plural,
} from '@/src/lib/workspaces';
import { useDiscardGuard } from '@/src/lib/discard-guard';
import { PAGE_MARGIN, SECTION_GAP } from '@/src/lib/layout';
import { toast } from '@/src/lib/toast';

type Level = MediaAccess | 'none';

/**
 * Invites a connection onto a workspace, saying exactly what they will get.
 *
 * The role says what it gives — "Upload by default" — and the albums are
 * chosen here, at the one moment you know what this person is for, along with
 * whether albums made later reach them too.
 *
 * Send waits for the album list. It did not: "every album" was sent as
 * whatever had loaded by then, which on a slow connection was none of them.
 * Someone who declined can be asked again from here (`?person=`).
 */
export default function InviteCollaboratorsScreen() {
  const { id, person } = useLocalSearchParams<{ id: string; person?: string }>();

  const { data: workspace } = useWorkspace(id);
  const { friends, isLoading: loadingFriends, loadFailed, refetch } = useFriends({ status: 'accepted', limit: 100 });
  const { members } = useWorkspaceMembers(id);
  const albumsQuery = useAlbums({ workspace_id: id, orderBy: 'created_at', direction: 'desc', limit: 100 }, { enabled: !!id });
  const albums = albumsQuery.albums;
  const create = useCreateCollaborator();

  const [search, setSearch] = useState('');
  const [friendId, setFriendId] = useState<string | null>(person || null);
  const [role, setRole] = useState<CollaboratorRole>('photographer');
  const [mode, setMode] = useState<'all' | 'choose'>('all');
  const [chosen, setChosen] = useState<Record<string, Level>>({});
  const [later, setLater] = useState(true);
  const [choosing, setChoosing] = useState<string | null>(null);
  // Why the last send failed, said above the button.
  const [sendError, setSendError] = useState<unknown>(null);
  // The person, the role and each album's level were lost on Back without a
  // word. Not the search, which is only a way to find them.
  const { allowLeave } = useDiscardGuard({ friendId, role, mode, chosen, later });

  /** Where each connection stands with this workspace already. */
  const standing = useMemo(() => {
    const map = new Map<string, 'here' | 'invited' | 'declined'>();
    for (const m of members) {
      if (!m.user_id) continue;
      map.set(m.user_id, m.status === 'declined' ? 'declined' : m.status === 'pending' ? 'invited' : 'here');
    }
    return map;
  }, [members]);

  const q = search.trim().toLowerCase();
  const people = friends
    .filter((f) => f.friend_user_id)
    .filter(
      (f) => !q || f.friend_name.toLowerCase().includes(q) || (f.friend_email ?? '').toLowerCase().includes(q),
    );
  const friend = friends.find((f) => f.friend_user_id === friendId) ?? null;
  const who = friend ? firstName(friend.friend_name) : 'they';
  const level = ROLE_DEFAULT_ACCESS[role];

  const grants =
    mode === 'all'
      ? albums.map((a) => ({ album_id: a.id, media_access: level }))
      : Object.entries(chosen)
          .filter((entry): entry is [string, MediaAccess] => entry[1] !== 'none')
          .map(([album_id, media_access]) => ({ album_id, media_access }));

  const ready = !!friend && albumsQuery.isSuccess && !create.isPending;

  const send = () => {
    if (!friend?.friend_user_id || !ready) return;
    setSendError(null);
    create.mutate(
      {
        workspace_id: id,
        collaborator_user_id: friend.friend_user_id,
        name: friend.friend_name,
        avatar_url: friend.friend_avatar_url,
        role,
        albums: grants,
        new_album_access: later ? level : null,
      },
      {
        onSuccess: () => {
          allowLeave();
          goBackOr(`/workspaces/${id}`);
          toast(`Invitation sent to ${firstName(friend.friend_name)}`);
        },
        onError: (err: Error) => setSendError(err),
      },
    );
  };

  const choosingAlbum = choosing ? albums.find((a) => a.id === choosing) : null;

  return (
    <InsetFrame edges={['top']}>
      <FormHeader title="Invite" subtitle={workspace?.name} onClose={() => goBackOr(`/workspaces/${id}`)} />
      {/* Lifts the search above the keyboard on iOS. */}
      <KeyboardFrame>
        <KeyboardScroll
          className="flex-1"
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ padding: PAGE_MARGIN, paddingBottom: 32, gap: SECTION_GAP }}
        >
          <View className="gap-2.5">
            <Text className="text-muted-foreground text-meta">
              Connections only. Nothing is shared until they accept.
            </Text>
            <SearchField
              value={search}
              onChangeText={setSearch}
              placeholder="Search your connections"
              autoCapitalize="none"
            />
            {loadingFriends ? (
              <LoadingRows count={3} />
            ) : (
              <FormCard>
                {loadFailed && friends.length === 0 ? (
                  <LoadFailed what="your connections" onRetry={() => refetch()} compact />
                ) : friends.length === 0 ? (
                  <EmptyState
                    compact
                    icon={UsersIcon}
                    title="No connections yet"
                    body="You can invite people you’re connected with. Find them in Messages › People first."
                    action={{ label: 'Find people', onPress: () => goToTab('/(app)/(tabs)/connect?view=people') }}
                  />
                ) : people.length === 0 ? (
                  <Text className="text-muted-foreground text-meta text-center p-4">
                    No connections match “{search.trim()}”.
                  </Text>
                ) : (
                  <View accessibilityRole="radiogroup">
                    {people.map((f, i) => {
                      const state = standing.get(f.friend_user_id!);
                      const picked = friendId === f.friend_user_id;
                      const note =
                        state === 'here'
                          ? 'Already here'
                          : state === 'invited'
                            ? 'Invited already'
                            : state === 'declined'
                              ? 'Declined last time — you can ask again'
                              : (f.friend_email ?? undefined);
                      return (
                        <PickRow
                          key={f.id}
                          first={i === 0}
                          lead={<PersonFace name={f.friend_name} url={f.friend_avatar_url} size={36} />}
                          title={f.friend_name}
                          note={note}
                          on={picked}
                          disabled={state === 'here' || state === 'invited'}
                          onPress={() => setFriendId(picked ? null : f.friend_user_id)}
                        />
                      );
                    })}
                  </View>
                )}
              </FormCard>
            )}
          </View>

          <FormSection title="Role">
            <View className="flex-row flex-wrap gap-2.5" accessibilityRole="radiogroup">
              {INVITE_ROLES.map((r) => {
                const on = r === role;
                return (
                  <Pressable
                    key={r}
                    onPress={() => setRole(r)}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: on }}
                    className={`rounded-[20px] p-4 border-[1.5px] bg-card active:opacity-60 ${on ? 'border-foreground' : 'border-border/40'}`}
                    // Two to a line, each taking half of what is left.
                    style={{ flexBasis: '40%', flexGrow: 1 }}
                  >
                    <View className="flex-row items-center gap-2">
                      <Text className="flex-1 text-foreground text-body font-semibold">{ROLE_LABEL[r]}</Text>
                      <PickMark on={on} />
                    </View>
                    <Text className="text-muted-foreground text-meta mt-0.5">{ROLE_BLURB[r]}</Text>
                    <Text className="text-secondary-foreground text-meta font-semibold mt-1">
                      {ACCESS_LABEL[ROLE_DEFAULT_ACCESS[r]]} by default
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </FormSection>

          <FormSection title="Albums">
            {albumsQuery.isLoading ? (
              <LoadingRows count={2} />
            ) : albumsQuery.loadFailed && albums.length === 0 ? (
              // Not "no albums yet": that invited somebody to a workspace with
              // no albums picked, because the list of them had failed.
              <FormCard>
                <LoadFailed what="the albums" onRetry={() => void albumsQuery.refetch()} inline />
              </FormCard>
            ) : albums.length === 0 ? (
              <Text className="text-muted-foreground text-meta">This workspace has no albums yet.</Text>
            ) : (
              <FormCard>
                <View accessibilityRole="radiogroup">
                  <PickRow
                    first
                    title={
                      albums.length === 1
                        ? `${albums[0].name}, at ${ACCESS_LABEL[level]}`
                        : `All ${plural(albums.length, 'album')}, at ${ACCESS_LABEL[level]}`
                    }
                    on={mode === 'all'}
                    onPress={() => setMode('all')}
                  />
                  <PickRow
                    title={`Choose albums and what ${who} can do in each`}
                    on={mode === 'choose'}
                    onPress={() => setMode('choose')}
                  />
                </View>
                {mode === 'choose' &&
                  albums.map((album) => {
                    const value = chosen[album.id] ?? 'none';
                    return (
                      <ListRow
                        key={album.id}
                        title={album.name}
                        value={value === 'none' ? 'Can’t see' : ACCESS_LABEL[value]}
                        onPress={() => setChoosing(album.id)}
                      />
                    );
                  })}
              </FormCard>
            )}
            <FormCard>
              <FormSwitchRow
                first
                label="Also share albums I add later"
                hint={later ? `At ${ACCESS_LABEL[level]}, as soon as you make them` : 'They stay private until you share them'}
                value={later}
                onValueChange={setLater}
              />
            </FormCard>
          </FormSection>

          <Text className="text-muted-foreground text-meta">
            {friend
              ? `${who} gets a notification and an email, and sees exactly what you are sharing before accepting.`
              : 'They get a notification and an email, and see exactly what you are sharing before accepting.'}
          </Text>
        </KeyboardScroll>

        <FormFooter
          label={create.isPending ? 'Sending…' : 'Send invite'}
          onPress={send}
          disabled={!ready}
          busy={create.isPending}
          notice={sendError ? <FormSaveError error={sendError} title="Couldn’t send the invite" /> : undefined}
        />
      </KeyboardFrame>

      <ChoiceSheet<Level>
        visible={!!choosingAlbum}
        title={choosingAlbum ? `What ${who} can do in ${choosingAlbum.name}` : ''}
        options={[
          { value: 'none', label: 'Can’t see it' },
          ...ACCESS_LEVELS.map((l) => ({ value: l as Level, label: ACCESS_LABEL[l], description: ACCESS_HINT[l] })),
        ]}
        value={choosingAlbum ? (chosen[choosingAlbum.id] ?? 'none') : null}
        onChoose={(value) => choosingAlbum && setChosen((prev) => ({ ...prev, [choosingAlbum.id]: value }))}
        onClose={() => setChoosing(null)}
      />
    </InsetFrame>
  );
}

/** Rows on their way. The skeleton keeps a page's margin; it is inside one here. */
function LoadingRows({ count }: { count: number }) {
  return (
    <View className="-mx-5 -mt-3">
      <CardListSkeleton count={count} />
    </View>
  );
}
