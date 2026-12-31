import { useState } from 'react';
import { Text, View } from 'react-native';
import { Button } from '@/components/Button';
import { DialogCard } from '@/components/DialogCard';
import { FormInput } from '@/components/Form';

/**
 * A name, typed. Alert.prompt would do, but it exists on iOS only — on
 * Android there is no prompt at all, so this is the one way that works on both.
 *
 * A card at the top of the screen (DialogCard), not a bottom sheet like the
 * others. The field focuses as it opens, and the keyboard comes up over the
 * bottom of the screen: a bottom sheet ended up entirely behind it, leaving
 * nothing but a keyboard and no way to reach Cancel.
 */
export function NameSheet({
  visible,
  initial,
  title,
  hint,
  placeholder,
  label,
  onCancel,
  onSave,
}: {
  visible: boolean;
  initial: string;
  title: string;
  hint?: string;
  placeholder?: string;
  /** What a screen reader calls the field. */
  label: string;
  onCancel: () => void;
  onSave: (name: string) => void;
}) {
  const [value, setValue] = useState(initial);
  const ready = value.trim().length > 0;

  return (
    <DialogCard
      visible={visible}
      title={title}
      onClose={onCancel}
      buttons={
        <>
          <Button tone="quiet" label="Cancel" onPress={onCancel} className="flex-1" />
          <Button label="Save" disabled={!ready} onPress={() => onSave(value)} className="flex-1" />
        </>
      }
    >
      <View className="gap-2">
        <FormInput
          value={value}
          onChangeText={setValue}
          autoFocus
          maxLength={60}
          placeholder={placeholder}
          returnKeyType="done"
          onSubmitEditing={() => ready && onSave(value)}
          accessibilityLabel={label}
        />
        {hint ? <Text className="text-muted-foreground text-meta">{hint}</Text> : null}
      </View>
    </DialogCard>
  );
}
