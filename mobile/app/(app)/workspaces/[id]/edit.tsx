import { View, Text } from 'react-native';
import { KeyboardFrame, KeyboardScroll } from '@/components/KeyboardForm';
import { InsetFrame } from '@/components/InsetFrame';
import { useLocalSearchParams, router } from 'expo-router';
import { useState } from 'react';
import { ArchiveIcon } from 'lucide-react-native';
import { useAlbums, useDeleteWorkspace, useTheme, useUpdateWorkspace, useWorkspace } from '@/src/hooks';
import { deleteConsequence } from '@/src/lib/workspaces';
import { Button, TextButton } from '@/components/Button';
import { DetailFallback } from '@/components/DetailFallback';
import { ListRow } from '@/components/ListRow';
import { RemoteImage } from '@/components/RemoteImage';
import { ChoiceSheet } from '@/components/WorkspaceBits';
import { WorkspaceColors } from '@/components/WorkspaceColors';
import { useConfirm } from '@/components/ConfirmSheet';
import { PALETTES, softFill } from '@/theme';
import { toast, toastError } from '@/src/lib/toast';
import { useDiscardGuard } from '@/src/lib/discard-guard';
import { PAGE_MARGIN, SECTION_GAP } from '@/src/lib/layout';
import { FormCard, FormField, FormFooter, FormInput, FormSaveError } from '@/components/Form';
import { FormHeader } from '@/components/FormHeader';
import { goBackOr } from '@/components/ScreenHeader';

/** The cover choice for "no album chosen". */
const NEWEST = 'newest';

/**
 * Everything about a workspace that is its owner's to change: its name,
 * description, colour and cover; archiving it; deleting it.
 *
 * The colour could only be chosen when the workspace was made, and there was
 * no way to rename one on the phone at all.
 */
export default function EditWorkspaceScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const { data: workspace, error, isError, isPaused, refetch } = useWorkspace(id);
  const { albums } = useAlbums({ workspace_id: id, orderBy: 'created_at', direction: 'desc', limit: 100 }, { enabled: !!id });
  const update = useUpdateWorkspace();
  const remove = useDeleteWorkspace();
  const confirm = useConfirm();

  // Null until edited: the workspace's own values show until then, so the
  // form is right from the render the workspace arrives.
  const [name, setName] = useState<string | null>(null);
  const [description, setDescription] = useState<string | null>(null);
  const [color, setColor] = useState<string | null>(null);
  const [cover, setCover] = useState<string | null>(null);
  const [choosingCover, setChoosingCover] = useState(false);
  // Why the last Save failed, said above the button (boards 262, 263).
  const [saveError, setSaveError] = useState<unknown>(null);
  // Back, the swipe and Android's back left a half-edited workspace without a
  // word (board 333). Null until edited, so opening and closing asks nothing.
  const { allowLeave } = useDiscardGuard({ name, description, color, cover });

  // With a header and a way back in every state: "isn't available" used to
  // sit alone on the screen, and offline read as the workspace being gone.
  if (!workspace) {
    return (
      <DetailFallback
        form
        title="Workspace settings"
        what="this workspace"
        gone="It was deleted, or you no longer have access to it."
        error={error}
        failed={isError || isPaused}
        onRetry={() => void refetch()}
      />
    );
  }

  const nameNow = name ?? workspace.name;
  const descriptionNow = description ?? workspace.description ?? '';
  const colorNow = color ?? workspace.accent_color;
  const coverNow = cover ?? workspace.cover_album_id ?? NEWEST;
  const withCovers = albums.filter((a) => a.cover_url);
  const coverUrl =
    coverNow === NEWEST ? withCovers[0]?.cover_url : albums.find((a) => a.id === coverNow)?.cover_url;
  const coverLabel =
    coverNow === NEWEST ? 'The newest album’s' : `From ${albums.find((a) => a.id === coverNow)?.name ?? 'an album'}`;
  const dirty =
    nameNow.trim() !== workspace.name ||
    descriptionNow.trim() !== (workspace.description ?? '') ||
    colorNow !== workspace.accent_color ||
    coverNow !== (workspace.cover_album_id ?? NEWEST);
  // Save and Archive are the same request with different things in it: only
  // the button that was pressed says it is working.
  const archiving = update.isPending && update.variables?.archived !== undefined;
  const saving = update.isPending && !archiving;
  const ready = dirty && nameNow.trim().length > 0 && !update.isPending;
  const archived = !!workspace.archived_at;

  const save = () => {
    setSaveError(null);
    update.mutate(
      {
        id: workspace.id,
        name: nameNow.trim(),
        description: descriptionNow.trim() || null,
        accent_color: colorNow,
        cover_album_id: coverNow === NEWEST ? null : coverNow,
      },
      {
        onSuccess: () => {
          allowLeave();
          goBackOr(`/workspaces/${id}`);
          toast('Saved');
        },
        onError: (err: Error) => setSaveError(err),
      },
    );
  };

  const leaveArchived = () => {
    allowLeave();
    router.dismissTo('/(app)/(tabs)/workspaces');
    toast(`${workspace.name} is archived. Find it under Archived, at the bottom of your workspaces.`);
  };
  const toggleArchive = () => {
    // Archiving leaves this screen, and took what was typed here with it
    // without a word. Bringing it back stays, so it has nothing to ask.
    if (!archived && dirty) {
      confirm.ask({
        title: `Archive ${workspace.name} without saving?`,
        message: 'What you changed here will be lost.',
        cancelLabel: 'Keep editing',
        confirmLabel: 'Archive',
        busyLabel: 'Archiving…',
        onConfirm: () => update.mutateAsync({ id: workspace.id, archived: true }),
        onDone: leaveArchived,
      });
      return;
    }
    update.mutate(
      { id: workspace.id, archived: !archived },
      {
        onSuccess: () => {
          if (archived) toast(`${workspace.name} is back in your workspaces`);
          else leaveArchived();
        },
        onError: (err: Error) =>
          toastError(archived ? 'Couldn’t bring it back' : 'Couldn’t archive it', err, toggleArchive),
      },
    );
  };

  const confirmDelete = () =>
    confirm.ask({
      title: `Delete ${workspace.name}?`,
      message: deleteConsequence(workspace),
      onConfirm: () => remove.mutateAsync({ id: workspace.id }),
      onDone: () => {
        allowLeave();
        router.dismissTo('/(app)/(tabs)/workspaces');
        toast(`${workspace.name} is in Recently deleted`);
      },
    });

  return (
    <InsetFrame edges={['top']}>
      <FormHeader title="Workspace settings" onClose={() => goBackOr(`/workspaces/${id}`)} />
      <KeyboardFrame>
        <KeyboardScroll
          className="flex-1"
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ padding: PAGE_MARGIN, paddingBottom: 32, gap: SECTION_GAP }}
          showsVerticalScrollIndicator={false}
        >
          <FormField label="Name">
            <FormInput value={nameNow} onChangeText={setName} maxLength={200} returnKeyType="done" />
          </FormField>

          {/* The same words as New workspace, which asks for the same thing. */}
          <FormField label="About it" optional>
            <FormInput
              value={descriptionNow}
              onChangeText={setDescription}
              placeholder="December wedding at Carcar. Two shooters, same-day edit."
              maxLength={2000}
              multiline
            />
          </FormField>

          <FormField label="Colour">
            <WorkspaceColors value={colorNow} onChange={setColor} />
          </FormField>

          <FormField label="Cover">
            <FormCard>
              <ListRow
                first
                lead={
                  <View
                    className="w-20 h-12 rounded-xl overflow-hidden"
                    style={{ backgroundColor: coverUrl ? palette.muted : softFill(colorNow) }}
                  >
                    {coverUrl ? <RemoteImage source={{ uri: coverUrl }} style={{ width: 80, height: 48 }} /> : null}
                  </View>
                }
                title={coverLabel}
                accessibilityLabel={`Cover, ${coverLabel}`}
                onPress={() => setChoosingCover(true)}
              />
            </FormCard>
          </FormField>

          <FormCard>
            <View className="flex-row items-center gap-3 p-4">
              <ArchiveIcon size={20} color={palette.secondaryForeground} />
              <View className="flex-1 min-w-0">
                <Text className="text-foreground text-body font-semibold">
                  {archived ? 'Archived' : 'Archive workspace'}
                </Text>
                <Text className="text-muted-foreground text-meta">
                  {archived
                    ? 'Out of your list since the job finished. Bring it back to work in it again.'
                    : 'Moves it out of your list when the job is done. Albums and sharing stay as they are.'}
                </Text>
              </View>
              <Button
                size="sm"
                tone="quiet"
                label={archived ? 'Bring back' : 'Archive'}
                accessibilityLabel={archived ? 'Bring back from the archive' : 'Archive workspace'}
                busy={archiving && (archived ? 'Bringing back…' : 'Archiving…')}
                disabled={saving}
                onPress={toggleArchive}
              />
            </View>
          </FormCard>

          <View>
            <TextButton tone="danger" label="Delete workspace" onPress={confirmDelete} />
            <Text className="text-muted-foreground text-meta text-center">{deleteConsequence(workspace)}</Text>
          </View>
        </KeyboardScroll>

        <FormFooter
          label={saving ? 'Saving…' : 'Save'}
          onPress={save}
          disabled={!ready}
          busy={saving}
          notice={
            saveError ? (
              <FormSaveError
                error={saveError}
                title="Couldn’t save"
                thing="workspace"
                onReload={() => {
                  setSaveError(null);
                  void refetch();
                }}
              />
            ) : undefined
          }
        />
      </KeyboardFrame>

      <ChoiceSheet<string>
        visible={choosingCover}
        title="Cover"
        hint="The picture on this workspace’s card."
        options={[
          { value: NEWEST, label: 'The newest album’s' },
          ...withCovers.map((album) => ({ value: album.id, label: `From ${album.name}` })),
        ]}
        value={coverNow}
        onChoose={setCover}
        onClose={() => setChoosingCover(false)}
      />
      {confirm.element}
    </InsetFrame>
  );
}
