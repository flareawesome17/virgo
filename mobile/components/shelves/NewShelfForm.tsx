import { useState } from 'react';
import { View } from 'react-native';
import { GlobeIcon, LockIcon } from 'lucide-react-native';
import { Button } from '@/components/Button';
import { FormCard, FormField, FormInput, FormLabel } from '@/components/Form';
import { PickRow } from '@/components/PickRow';
import { SheetHeader } from '@/components/SheetHeader';

/**
 * Making a shelf: its name, and who sees it.
 *
 * Who sees it is asked here rather than left for later. A shelf was always
 * made public, and one meant for a client's eyes only sat on the profile until
 * its owner found the menu that hides it.
 *
 * It fills a sheet and leaves the making to whoever shows it: the Keep sheet
 * goes on to choose the new shelf, the Taste tab only closes.
 */
export function NewShelfForm({
  onCancel,
  onSubmit,
  pending,
  error,
  onFocus,
  onBlur,
}: {
  onCancel: () => void;
  onSubmit: (shelf: { name: string; isPublic: boolean }) => void;
  /** While the shelf is being made. */
  pending: boolean;
  /** Why the last try was refused. Said under the name until that changes. */
  error?: string | null;
  onFocus?: () => void;
  onBlur?: () => void;
}) {
  const [name, setName] = useState('');
  const [isPublic, setIsPublic] = useState(true);
  /** The name last sent, so what was wrong with it is not said of the next. */
  const [sent, setSent] = useState<string | null>(null);
  const ready = name.trim().length > 0 && !pending;
  const refused = error && !pending && sent === name.trim() ? error : null;
  const submit = () => {
    if (!ready) return;
    setSent(name.trim());
    onSubmit({ name: name.trim(), isPublic });
  };

  return (
    <View className="pb-3">
      <SheetHeader title="New shelf" />

      <View className="px-5 gap-5">
        <FormField
          label="Name"
          wrong={!!refused}
          hint={refused ?? 'Name it for what it teaches you.'}
        >
          <FormInput
            value={name}
            onChangeText={setName}
            wrong={!!refused}
            autoFocus
            maxLength={60}
            returnKeyType="done"
            onSubmitEditing={submit}
            onFocus={onFocus}
            onBlur={onBlur}
            accessibilityLabel="Shelf name"
          />
        </FormField>

        <View className="gap-2">
          <FormLabel>Who sees the shelf</FormLabel>
          <View accessibilityRole="radiogroup">
            <FormCard>
              <PickRow
                first
                icon={GlobeIcon}
                title="Public"
                note="On your profile, under Kept"
                on={isPublic}
                onPress={() => setIsPublic(true)}
                locked={pending}
              />
              <PickRow
                icon={LockIcon}
                title="Private"
                note="Only you"
                on={!isPublic}
                onPress={() => setIsPublic(false)}
                locked={pending}
              />
            </FormCard>
          </View>
        </View>

        <View className="flex-row gap-3">
          <Button size="lg" tone="quiet" label="Cancel" onPress={onCancel} disabled={pending} className="flex-1" />
          <Button
            size="lg"
            label="Add shelf"
            busy={pending && 'Adding…'}
            onPress={submit}
            disabled={!ready}
            className="flex-1"
          />
        </View>
      </View>
    </View>
  );
}
