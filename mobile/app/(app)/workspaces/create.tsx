import { View, Pressable } from 'react-native';
import { KeyboardFrame, KeyboardScroll } from '@/components/KeyboardForm';
import { InsetFrame } from '@/components/InsetFrame';
import { useCreateWorkspace, usePlanLimits } from '@/src/hooks';
import { router, useLocalSearchParams } from 'expo-router';
import { ImageIcon } from 'lucide-react-native';
import { toast } from '@/src/lib/toast';
import { useDiscardGuard } from '@/src/lib/discard-guard';
import { FormHeader } from '@/components/FormHeader';
import { useState } from 'react';
import { FormField, FormFooter, FormInput, FormNotice, FormSaveError } from '@/components/Form';
import { useShowsPlans } from '@/src/lib/apple-purchases';

const ACCENT_COLORS = [
  { name: 'Copper', hex: '#B66A40' },
  { name: 'Bronze', hex: '#C17745' },
  { name: 'Espresso', hex: '#8B5E3C' },
  { name: 'Terracotta', hex: '#C76B4A' },
  { name: 'Sage', hex: '#7A8B6E' },
  { name: 'Slate Blue', hex: '#5B7B9A' },
  { name: 'Plum', hex: '#8B5B7A' },
  { name: 'Charcoal', hex: '#54433C' },
];

export default function CreateWorkspaceScreen() {
  // Plans only where one can be bought: see useShowsPlans.
  const showsPlans = useShowsPlans();
  // `then=album`: sent here from New album, which had no workspace to put it
  // in (boards 271, 272). Made, it goes straight back there with this one
  // chosen; it used to land in the new workspace, and the album was started
  // all over again from the + button.
  const { then } = useLocalSearchParams<{ then?: string }>();
  const forAlbum = then === 'album';
  const { atWorkspaceLimit, workspaceLimit, plan } = usePlanLimits();
  const [name, setName] = useState('');
  // Why the last save failed, said above the button rather than in an alert.
  const [saveError, setSaveError] = useState<unknown>(null);
  const [description, setDescription] = useState('');
  const [accentColor, setAccentColor] = useState('#B66A40');
  const { allowLeave } = useDiscardGuard({ name, description, accentColor });

  // The API owns id generation and the created_at / updated_at timestamps, so
  // none of them are sent from here any more.
  const createWorkspace = useCreateWorkspace();

  const handleCreate = () => {
    createWorkspace.mutate(
      {
        name: name.trim(),
        description: description.trim() || null,
        accent_color: accentColor,
      },
      {
        onSuccess: (workspace) => {
          allowLeave();
          if (forAlbum) {
            router.dismissTo({ pathname: '/albums/create', params: { workspaceId: workspace.id } });
            toast(`${workspace.name} is ready`);
            return;
          }
          router.replace(`/workspaces/${workspace.id}`);
        },
        // Said above the button. A 403 here is the workspace limit (the count
        // on this screen was stale), and its message is written for people, so
        // it is shown as is; a validator's wording is replaced (say-error.ts).
        onError: (err) => setSaveError(err),
      },
    );
  };

  // Blocked before the form can be submitted rather than after: the API
  // rejects it either way, but discovering that at the end wastes the effort.
  const canSave = name.trim().length > 0 && !atWorkspaceLimit;

  return (
    <InsetFrame edges={['top']}>
      <FormHeader title="New workspace" />
      {/* Lifts the form above the keyboard. Without this the fields nearest
          the bottom sat underneath it on iOS with no way to scroll to them. */}
      <KeyboardFrame>
        <KeyboardScroll
          keyboardDismissMode="on-drag"
          className="flex-1"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ padding: 20, paddingBottom: 32, gap: 24 }}
          keyboardShouldPersistTaps="handled"
        >
          {forAlbum && !atWorkspaceLimit ? (
            <FormNotice
              icon={ImageIcon}
              title="For your new album"
              body="Make the workspace, and you’ll go straight back to the album with it chosen."
            />
          ) : null}

          {/* Explains the disabled Create button. Without this the form simply
              refuses to submit with no stated reason. */}
          {atWorkspaceLimit && (
            <FormNotice
              title="You have every workspace your plan includes."
              body={`The ${plan} plan includes ${workspaceLimit} workspace${workspaceLimit === 1 ? '' : 's'}. Archived ones count too, so delete one you have finished with to add another.`}
              // Only where a plan can be bought: see useShowsPlans.
              action={showsPlans ? { label: 'Plans', onPress: () => router.push('/settings/storage/plans') } : undefined}
            />
          )}

          <FormField label="Name" hint="Usually the client or the shoot. You can change it later.">
            <FormInput
              value={name}
              onChangeText={setName}
              placeholder="Ana & Marco Wedding"
              autoFocus
              returnKeyType="done"
            />
          </FormField>

          <FormField label="About it" optional>
            <FormInput
              value={description}
              onChangeText={setDescription}
              placeholder="December wedding at Carcar. Two shooters, same-day edit."
              multiline
            />
          </FormField>

          {/* The swatch alone, ringed when chosen. Each had its name under it
              in ten-point type, and a preview card below repeated the choice. */}
          <FormField label="Colour" hint="Shown on its tile until it has a cover photo.">
            <View className="flex-row flex-wrap gap-3.5 py-1" accessibilityRole="radiogroup">
              {ACCENT_COLORS.map((c) => {
                const on = accentColor === c.hex;
                return (
                  <Pressable
                    key={c.hex}
                    onPress={() => setAccentColor(c.hex)}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: on }}
                    accessibilityLabel={c.name}
                    hitSlop={4}
                    className={`w-11 h-11 rounded-full items-center justify-center border-2 active:opacity-80 ${
                      on ? 'border-foreground' : 'border-transparent'
                    }`}
                  >
                    <View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: c.hex }} />
                  </Pressable>
                );
              })}
            </View>
          </FormField>
        </KeyboardScroll>

        <FormFooter
          label={forAlbum ? 'Create and go back to the album' : 'Create workspace'}
          onPress={() => {
            setSaveError(null);
            handleCreate();
          }}
          notice={saveError ? <FormSaveError error={saveError} title={'Couldn’t create the workspace'} /> : undefined}
          disabled={!canSave}
          busy={createWorkspace.isPending}
        />
      </KeyboardFrame>
    </InsetFrame>
  );
}
