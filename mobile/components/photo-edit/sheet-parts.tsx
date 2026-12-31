/**
 * What the editor's sheets share beyond the app's own parts: the two buttons
 * at the foot, and the sheet that renames a preset or a mask.
 * The sheets follow the app's theme; only the panels are always dark.
 */
import { useState } from 'react';
import { Text, View } from 'react-native';
import { BottomSheet } from '@/components/BottomSheet';
import { Button } from '@/components/Button';
import { FormInput } from '@/components/Form';
import { SheetHeader } from '@/components/SheetHeader';
import { errorLine } from '@/src/lib/say-error';

/** The foot of a sheet that makes or changes something: what is still missing, then Cancel and the button that does it. */
export function SheetButtons({
  label,
  busyLabel,
  busy,
  ready,
  missing,
  onCancel,
  onDone,
}: {
  label: string;
  busyLabel: string;
  busy: boolean;
  ready: boolean;
  /** Why the button is grey, in a line. */
  missing?: string | null;
  onCancel: () => void;
  onDone: () => void;
}) {
  return (
    <View style={{ paddingHorizontal: 20, paddingTop: 12, paddingBottom: 12, gap: 10 }}>
      {missing && !ready ? <Text className="text-muted-foreground text-meta">{missing}</Text> : null}
      <View className="flex-row gap-3">
        <Button size="lg" tone="quiet" label="Cancel" onPress={onCancel} disabled={busy} className="flex-1" />
        <Button size="lg" label={label} busy={busy && busyLabel} disabled={!ready} onPress={onDone} className="flex-1" />
      </View>
    </View>
  );
}

/** Runs it, with a line under the form when it fails and the sheet still up. */
export async function attempt(
  run: () => Promise<void> | void,
  setBusy: (busy: boolean) => void,
  setProblem: (problem: string | null) => void,
  onDone: () => void,
) {
  setBusy(true);
  setProblem(null);
  try {
    await run();
    onDone();
  } catch (err) {
    setProblem(errorLine(err));
  } finally {
    setBusy(false);
  }
}

/**
 * A new name for a preset or a mask. The app's NameSheet closes before the
 * name is saved; a preset's goes to the account first, so this one stays up
 * while it does and says why if it couldn't.
 */
export function RenameSheet<T extends { name: string }>({
  item,
  title,
  maxLength,
  onSave,
  onClose,
}: {
  /** What is being renamed; null hides the sheet. */
  item: T | null;
  title: string;
  maxLength: number;
  onSave: (item: T, name: string) => Promise<void> | void;
  onClose: () => void;
}) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // While drawing, not after: the field selects its text as it appears, so the name has to be there by then.
  const [opened, setOpened] = useState<T | null>(null);
  if (item !== opened) {
    setOpened(item);
    if (item) {
      setName(item.name);
      setProblem(null);
    }
  }
  const typed = name.trim();
  const ready = !!item && typed.length > 0 && typed !== item.name;
  const submit = () => item && ready && void attempt(() => onSave(item, typed.slice(0, maxLength)), setBusy, setProblem, onClose);
  return (
    <BottomSheet visible={!!item} onClose={onClose} dismissible={!busy}>
      <SheetHeader title={title} />
      <View style={{ paddingHorizontal: 20 }}>
        <FormInput
          value={name}
          onChangeText={setName}
          autoFocus
          selectTextOnFocus
          maxLength={maxLength}
          returnKeyType="done"
          onSubmitEditing={submit}
          accessibilityLabel="Name"
        />
        {problem && <Text className="text-destructive text-meta mt-2">Couldn’t rename it. {problem}</Text>}
      </View>
      <SheetButtons
        label="Rename"
        busyLabel="Renaming…"
        busy={busy}
        ready={ready}
        missing={typed ? 'Type a new name to rename it.' : 'Give it a name.'}
        onCancel={onClose}
        onDone={submit}
      />
    </BottomSheet>
  );
}
