import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import { Button } from '@/components/Button';
import { DialogCard, DialogError } from '@/components/DialogCard';
import { announce } from '@/src/lib/announce';
import { errorLine } from '@/src/lib/say-error';

/**
 * "Delete X?", and nothing more: what it does, Cancel, and the button.
 *
 * For what a restore undoes, and for what has to be asked first because
 * nothing undoes it. Changing where a client's money goes still asks for the
 * password, through DeleteConfirmSheet, which looks the same.
 *
 * It stays open while `onConfirm` runs, so a refusal is said here rather than
 * after it closed; `onDone` follows once it went through.
 */
export function ConfirmSheet({
  visible,
  title,
  message,
  confirmLabel = 'Delete',
  busyLabel = 'Deleting…',
  cancelLabel = 'Cancel',
  tone = 'danger',
  onCancel,
  onConfirm,
  onDone,
  explain = errorLine,
  children,
}: {
  visible: boolean;
  title: string;
  /** What it does, in a sentence or two. */
  message: string;
  confirmLabel?: string;
  /** What the button says while it works. Give it with `confirmLabel`. */
  busyLabel?: string;
  cancelLabel?: string;
  /** 'main' for a question whose answer loses nothing: "Send it to 12 people?" */
  tone?: 'danger' | 'main';
  onCancel: () => void;
  /** The thing itself. */
  onConfirm: () => Promise<unknown> | void;
  /** After it went through. */
  onDone: () => void;
  /** What a failure says, where the usual line would not fit. */
  explain?: (err: unknown) => string;
  /** Something to fill in or read before the buttons: a reason, a switch. */
  children?: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Each opening starts clean: no error left over from the last one.
  useEffect(() => {
    if (visible) {
      setBusy(false);
      setError(null);
    }
  }, [visible]);

  const confirm = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await onConfirm();
    } catch (err) {
      const line = explain(err);
      setError(line);
      announce(line);
      setBusy(false);
      return;
    }
    setBusy(false);
    onDone();
  };

  const cancel = () => {
    if (!busy) onCancel();
  };

  return (
    <DialogCard
      visible={visible}
      title={title}
      message={message}
      onClose={cancel}
      buttons={
        <>
          <Button tone="quiet" label={cancelLabel} onPress={cancel} disabled={busy} className="flex-1" />
          <Button tone={tone} label={confirmLabel} busy={busy && busyLabel} onPress={() => void confirm()} className="flex-1" />
        </>
      }
    >
      {children || error ? (
        <View className="gap-3">
          {children}
          {error ? <DialogError>{error}</DialogError> : null}
        </View>
      ) : null}
    </DialogCard>
  );
}

/** What `ask` is given: a ConfirmSheet's own words and work. */
export interface Question {
  title: string;
  message: string;
  confirmLabel?: string;
  busyLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'main';
  onConfirm: () => Promise<unknown> | void;
  /** After it went through and the card has closed: a toast, a way back. */
  onDone?: () => void;
  onCancel?: () => void;
  explain?: (err: unknown) => string;
}

/**
 * The same card, asked for from a handler rather than kept in a screen's
 * state: `const confirm = useConfirm()`, `confirm.ask({ … })`, and
 * `{confirm.element}` once in what the screen draws.
 *
 * In place of an Alert with a red button. An Alert closes before the work has
 * begun, so a delete that failed was a second alert over a screen that had
 * already moved on, and Android draws its red button like any other.
 */
export function useConfirm() {
  const [question, setQuestion] = useState<Question | null>(null);
  const [visible, setVisible] = useState(false);
  const ask = useCallback((next: Question) => {
    setQuestion(next);
    setVisible(true);
  }, []);
  const element = question ? (
    <ConfirmSheet
      visible={visible}
      title={question.title}
      message={question.message}
      confirmLabel={question.confirmLabel}
      busyLabel={question.busyLabel}
      cancelLabel={question.cancelLabel}
      tone={question.tone}
      onConfirm={question.onConfirm}
      explain={question.explain}
      onCancel={() => {
        setVisible(false);
        question.onCancel?.();
      }}
      onDone={() => {
        setVisible(false);
        question.onDone?.();
      }}
    />
  ) : null;
  return { ask, element };
}
