import { useEffect } from 'react';
import { Text, View } from 'react-native';
import type { DeleteProof } from '@/src/api';
import { useDeleteProof } from '@/src/hooks/useDeleteProof';
import { PasswordInput } from '@/components/auth/AuthFields';
import { Button, TextButton } from '@/components/Button';
import { DialogCard, DialogError } from '@/components/DialogCard';
import { FormInput } from '@/components/Form';

/**
 * "Delete X?", with the password — and, with two-factor on, the code emailed
 * for it — before anything goes.
 *
 * An Alert used to be the whole of it, and one tap on it deleted a workspace
 * from a session a stranger had signed in to (2026-10-25). Alert.prompt would
 * take a password on iOS only, so this is a card like NameSheet: at the top of
 * the screen, where the keyboard cannot cover it or its buttons.
 *
 * `onConfirm` is the delete itself, given what the server asks for; the
 * steps between are useDeleteProof's. A refusal — a wrong password, an
 * expired code — stays on the card, with the field still filled.
 */
export function DeleteConfirmSheet({
  visible,
  title,
  message,
  confirmLabel = 'Delete',
  busyLabel = 'Deleting…',
  purpose = 'delete',
  tone = 'destructive',
  onCancel,
  onConfirm,
  onDone,
}: {
  visible: boolean;
  title: string;
  /** What deleting it does, in a sentence or two. */
  message: string;
  confirmLabel?: string;
  /** What the button says while it works. Give it with `confirmLabel`. */
  busyLabel?: string;
  /**
   * 'pay_details': the same two steps before a way clients pay is added,
   * changed or removed. The emailed code is asked for that.
   */
  purpose?: 'delete' | 'pay_details';
  /** 'action' for a save, which is not a loss: the app's own button colour. */
  tone?: 'destructive' | 'action';
  onCancel: () => void;
  onConfirm: (proof: DeleteProof) => Promise<unknown>;
  /** After the delete went through; the card is closed by then. */
  onDone: () => void;
}) {
  const form = useDeleteProof(purpose);

  // A fresh, empty field each time it opens: a password must not wait in
  // memory for the next delete.
  const { reset } = form;
  useEffect(() => {
    if (visible) {
      reset();
    }
  }, [visible, reset]);

  const value = form.step === 'password' ? form.password : form.code;
  const ready = value.trim().length > 0 && !form.busy;
  const label =
    form.step === 'password' && form.twoFactor ? 'Continue' : confirmLabel;

  const submit = async () => {
    if (!ready) return;
    if (await form.submit(onConfirm)) onDone();
  };

  const cancel = () => {
    if (form.busy) return;
    onCancel();
  };

  const note = form.notice ?? (form.step === 'password' && form.twoFactor ? 'Two-factor is on, so we will email you a code next.' : null);

  return (
    <DialogCard
      visible={visible}
      title={title}
      message={message}
      onClose={cancel}
      buttons={
        <>
          <Button tone="quiet" label="Cancel" onPress={cancel} disabled={form.busy} className="flex-1" />
          <Button
            tone={tone === 'action' ? 'main' : 'danger'}
            label={label}
            busy={form.busy && (label === confirmLabel ? busyLabel : 'Checking…')}
            disabled={!ready}
            onPress={() => void submit()}
            className="flex-1"
          />
        </>
      }
    >
      <View className="gap-2">
        {form.step === 'password' ? (
          <PasswordInput
            value={form.password}
            onChangeText={form.setPassword}
            autoFocus
            autoCorrect={false}
            autoComplete="current-password"
            textContentType="password"
            placeholder="Your Virgo password"
            returnKeyType="go"
            onSubmitEditing={() => void submit()}
            accessibilityLabel="Your password"
          />
        ) : (
          <FormInput
            value={form.code}
            onChangeText={form.setCode}
            autoFocus
            autoCapitalize="characters"
            autoCorrect={false}
            textContentType="oneTimeCode"
            autoComplete="one-time-code"
            placeholder="Email or recovery code"
            returnKeyType="go"
            onSubmitEditing={() => void submit()}
            accessibilityLabel="The code from the email"
          />
        )}
        {note ? <Text className="text-muted-foreground text-meta">{note}</Text> : null}
        {form.step === 'code' ? (
          <TextButton small label="Send a new code" onPress={() => void form.resend()} disabled={form.busy} className="self-start" />
        ) : null}
        {form.error ? <DialogError>{form.error}</DialogError> : null}
      </View>
    </DialogCard>
  );
}
