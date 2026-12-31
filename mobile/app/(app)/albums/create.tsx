import { View, type TextInput } from 'react-native';
import { KeyboardFrame, KeyboardScroll } from '@/components/KeyboardForm';
import { InsetFrame } from '@/components/InsetFrame';
import { RetentionPicker, retentionReady } from '@/components/RetentionPicker';
import { useAuth, useCreateAlbum, useWorkspaces, usePlanLimits } from '@/src/hooks';
import { router, useLocalSearchParams } from 'expo-router';
import { useDiscardGuard } from '@/src/lib/discard-guard';
import { retentionInput, type Retention } from '@/src/api';
import { EmptyState } from '@/components/EmptyState';
import { LoadFailed } from '@/components/LoadFailed';
import { FormHeader } from '@/components/FormHeader';
import { useEffect, useRef, useState } from 'react';
import { FolderIcon, FolderPlusIcon } from 'lucide-react-native';
import { useShowsPlans } from '@/src/lib/apple-purchases';
import { FormCard, FormField, FormFooter, FormInput, FormNotice, FormRow, FormSection, FormSaveError } from '@/components/Form';
import { ChoiceSheet } from '@/components/WorkspaceBits';
import { PAGE_MARGIN, SECTION_GAP } from '@/src/lib/layout';

export default function CreateAlbumScreen() {
  // Plans only where one can be bought: see useShowsPlans.
  const showsPlans = useShowsPlans();
  const { isAlbumLimitReached, albumLimit, plan } = usePlanLimits();
  const { workspaceId } = useLocalSearchParams<{ workspaceId?: string }>();
  const { user } = useAuth();

  const [name, setName] = useState('');
  // Why the last save failed, said above the button rather than in an alert.
  const [saveError, setSaveError] = useState<unknown>(null);
  const [description, setDescription] = useState('');
  const [retention, setRetention] = useState<Retention>({ mode: 'forever' });

  // Only your own: an album can only be made in a workspace you own, and
  // offering one shared with you ended in "Unknown workspace" at the end of
  // the form. Archived ones are left out by the list itself.
  const {
    workspaces: listed,
    isSuccess: workspacesLoaded,
    loadFailed: workspacesFailed,
    refetch: refetchWorkspaces,
  } = useWorkspaces(
    { orderBy: 'name', direction: 'asc', limit: 100 },
    { enabled: !!user?.id },
  );
  const workspaces = listed.filter((w) => w.user_id === user?.id);

  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState(workspaceId || '');
  // The one it started on: only another, chosen by hand, is a change to lose.
  const [startingWorkspaceId, setStartingWorkspaceId] = useState(workspaceId || '');
  const { allowLeave } = useDiscardGuard({
    name,
    description,
    retention,
    workspace: selectedWorkspaceId === startingWorkspaceId ? null : selectedWorkspaceId,
  });
  const [showWorkspacePicker, setShowWorkspacePicker] = useState(false);

  // Back from making a workspace for this album (board 272): that one is
  // chosen. The param arrives on the screen already open, after its state.
  // Opened from a workspace, the param is there from the start and nothing
  // changes; only a new one, from the round trip, moves the cursor.
  const nameRef = useRef<TextInput>(null);
  const firstWorkspaceId = useRef(workspaceId);
  useEffect(() => {
    if (!workspaceId || workspaceId === firstWorkspaceId.current) return;
    setSelectedWorkspaceId(workspaceId);
    setStartingWorkspaceId(workspaceId);
    // And the name next, which is what is left to do.
    const t = setTimeout(() => nameRef.current?.focus(), 450);
    return () => clearTimeout(t);
  }, [workspaceId]);

  // Auto-select first workspace if none provided
  if (!selectedWorkspaceId && workspaces.length > 0 && !showWorkspacePicker) {
    setSelectedWorkspaceId(workspaces[0].id);
    setStartingWorkspaceId(workspaces[0].id);
  }

  const selectedWs = workspaces.find((w) => w.id === selectedWorkspaceId);

  // Per workspace, as the plan counts it: this one is full, not every one.
  const atAlbumLimit = !!selectedWs && isAlbumLimitReached(selectedWs.album_total);

  // Albums hold any media type, so there is no source to choose up front.
  // Same reasoning as the workspace form: fail before the work, not after.
  // A window or a date half-chosen is not a choice: "Custom" with nothing
  // tapped used to create the album with no expiry at all.
  const canCreate =
    name.trim().length > 0 &&
    selectedWorkspaceId.length > 0 &&
    !atAlbumLimit &&
    retentionReady(retention);

  const createAlbum = useCreateAlbum();

  const handleCreate = () => {
    createAlbum.mutate(
      {
        name: name.trim(),
        description: description.trim() || null,
        workspace_id: selectedWorkspaceId,
        ...retentionInput(retention),
        status: 'draft',
      },
      {
        onSuccess: (album) => {
          allowLeave();
          router.replace(`/albums/${album.id}`);
        },
        // The server's own words when it refused (a full workspace, a name too
        // long); a generic line only when it couldn’t be reached.
        onError: (error) => setSaveError(error),
      },
    );
  };

  /*
   * No workspace of your own: say so, and offer the way out.
   *
   * New accounts, and people who only collaborate on someone else's, got an
   * empty workspace picker and a Create button that could never turn on, with
   * nothing saying why.
   */
  if (workspacesFailed && listed.length === 0) {
    return (
      <InsetFrame>
        <FormHeader title="New album" />
        <LoadFailed what="your workspaces" onRetry={() => void refetchWorkspaces()} />
      </InsetFrame>
    );
  }
  if (workspacesLoaded && workspaces.length === 0) {
    return (
      <InsetFrame>
        <FormHeader title="New album" />
        <View className="flex-1 justify-center pb-12">
          <EmptyState
            icon={FolderPlusIcon}
            title="Make a workspace first"
            body="Albums live in workspaces — one for a client, a brand, or a season of work. Albums shared with you stay in the workspace of whoever shared them."
            action={{
              label: 'Create a workspace',
              onPress: () => router.push({ pathname: '/workspaces/create', params: { then: 'album' } }),
            }}
          />
        </View>
      </InsetFrame>
    );
  }

  return (
    <InsetFrame edges={['top']}>
      <FormHeader title="New album" />
      {/* Lifts the form above the keyboard. Without this the fields nearest
          the bottom sat underneath it on iOS with no way to scroll to them. */}
      <KeyboardFrame>
        <KeyboardScroll
          keyboardDismissMode="on-drag"
          className="flex-1"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ padding: PAGE_MARGIN, paddingBottom: 32, gap: SECTION_GAP }}
          keyboardShouldPersistTaps="handled"
        >
          {/* Explains the disabled Create button. */}
          {atAlbumLimit && (
            <FormNotice
              title={`${selectedWs?.name ?? 'This workspace'} is full.`}
              body={`The ${plan} plan allows ${albumLimit} album${albumLimit === 1 ? '' : 's'} in each workspace. Choose another workspace, or delete an album you have finished with.`}
              // Only where a plan can be bought: see useShowsPlans.
              action={showsPlans ? { label: 'Plans', onPress: () => router.push('/settings/storage/plans') } : undefined}
            />
          )}

          {/* The name first. The workspace led, and it is already chosen
              whenever the form is opened from one. */}
          <FormField label="Name">
            <FormInput
              {...({ ref: nameRef } as object)}
              value={name}
              onChangeText={setName}
              placeholder="Ceremony"
              returnKeyType="done"
            />
          </FormField>

          <FormSection title="Where it goes">
            <FormCard>
              <FormRow
                first
                icon={FolderIcon}
                label="Workspace"
                value={selectedWs ? selectedWs.name : 'Choose one'}
                empty={!selectedWs}
                onPress={() => setShowWorkspacePicker(true)}
                accessibilityHint="Choose which workspace the album belongs to"
              />
            </FormCard>
          </FormSection>

          <FormField label="About it" optional>
            <FormInput
              value={description}
              onChangeText={setDescription}
              placeholder="What is in it, for whoever opens it"
              multiline
            />
          </FormField>

          <FormSection title="Keep the files">
            <RetentionPicker value={retention} onChange={setRetention} />
          </FormSection>
        </KeyboardScroll>

        {/* One button. There was a Cancel beside it, and an X above that
            already did the same thing. */}
        <FormFooter
          label={createAlbum.isPending ? 'Creating…' : 'Create album'}
          onPress={() => {
            setSaveError(null);
            handleCreate();
          }}
          notice={saveError ? <FormSaveError error={saveError} title="Couldn’t create the album" /> : undefined}
          disabled={!canCreate}
          busy={createAlbum.isPending}
        />
      </KeyboardFrame>

      <ChoiceSheet
        visible={showWorkspacePicker}
        title="Workspace"
        hint="The album lives in one of your workspaces."
        options={workspaces.map((w) => ({ value: w.id, label: w.name }))}
        value={selectedWorkspaceId ?? null}
        onChoose={setSelectedWorkspaceId}
        onClose={() => setShowWorkspacePicker(false)}
      />
    </InsetFrame>
  );
}
