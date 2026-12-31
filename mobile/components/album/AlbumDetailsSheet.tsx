import { useRef, useState } from 'react';
import { Alert, ScrollView, View } from 'react-native';
import { BottomSheet } from '@/components/BottomSheet';
import { Button } from '@/components/Button';
import { FormField, FormInput, FormSaveError } from '@/components/Form';
import { SheetHeader } from '@/components/SheetHeader';
import { CARD_GAP, PAGE_MARGIN } from '@/src/lib/layout';

/**
 * The album's name and description.
 *
 * It was a card pinned to the top of the screen with nothing in it that
 * scrolled, so on a small phone, or at a large text size, Save went under the
 * keyboard; and a tap beside it threw away what had been typed. A sheet rises
 * with the keyboard, its fields scroll, its button does not, and it asks first.
 *
 * Give it a new `key` for each opening, so the fields start from the album as
 * it is now.
 */
export function AlbumDetailsSheet({
  visible,
  initialName,
  initialDescription,
  saving,
  error,
  onClose,
  onSave,
}: {
  visible: boolean;
  initialName: string;
  initialDescription: string;
  saving: boolean;
  /** Why the last save failed, said above the button. */
  error: unknown;
  onClose: () => void;
  onSave: (name: string, description: string) => void;
}) {
  const [name, setName] = useState(initialName);
  const [description, setDescription] = useState(initialDescription);
  const changed = name.trim() !== initialName || description.trim() !== initialDescription;
  const ready = name.trim().length > 0 && changed;

  // With the keyboard up the fields have less room, and the description is the
  // last of them, so the end is what stays in sight while it is typed in.
  const fields = useRef<ScrollView>(null);
  const describing = useRef(false);

  const close = () => {
    if (!changed) {
      onClose();
      return;
    }
    // The forms' own question (useDiscardGuard), and an alert as theirs is: a
    // card over this sheet would still be leaving as the sheet left under it.
    Alert.alert('Discard your changes?', 'What you have typed here will be lost.', [
      { text: 'Keep editing', style: 'cancel' },
      { text: 'Discard', style: 'destructive', onPress: onClose },
    ]);
  };

  return (
    <BottomSheet visible={visible} onClose={close} dismissible={!saving}>
      <SheetHeader title="Edit album" />
      <ScrollView
        ref={fields}
        alwaysBounceVertical={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingHorizontal: PAGE_MARGIN, gap: CARD_GAP }}
        onLayout={() => {
          if (describing.current) fields.current?.scrollToEnd({ animated: true });
        }}
      >
        <FormField label="Name">
          <FormInput
            value={name}
            onChangeText={setName}
            autoFocus
            maxLength={200}
            placeholder="Santos wedding"
            returnKeyType="done"
          />
        </FormField>
        <FormField label="Description" optional>
          <FormInput
            value={description}
            onChangeText={setDescription}
            maxLength={2000}
            multiline
            placeholder="The venue, the date, anything worth remembering."
            // A long one scrolls inside itself, or it would push the name away.
            style={{ maxHeight: 160 }}
            onFocus={() => {
              describing.current = true;
            }}
            onBlur={() => {
              describing.current = false;
            }}
          />
        </FormField>
      </ScrollView>
      <View className="px-5 pt-5 pb-3 gap-3">
        {error ? <FormSaveError error={error} title="Couldn’t save the album" thing="album" /> : null}
        <Button
          size="lg"
          label="Save"
          busy={saving && 'Saving…'}
          disabled={!ready}
          onPress={() => onSave(name.trim(), description.trim())}
        />
      </View>
    </BottomSheet>
  );
}
