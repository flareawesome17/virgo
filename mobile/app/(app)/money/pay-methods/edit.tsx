import { useEffect, useRef, useState } from 'react';
import { useLocalSearchParams } from 'expo-router';
import { StarIcon } from 'lucide-react-native';
import { ApiError, PAY_METHOD_KINDS, type DeleteProof, type PayMethodKind } from '@/src/api';
import {
  useCreateMoneyPayMethod,
  useDeleteMoneyPayMethod,
  useMakeMainMoneyPayMethod,
  useMoneyPayMethods,
  useUpdateMoneyPayMethod,
} from '@/src/hooks';
import { TextButton } from '@/components/Button';
import { DeleteConfirmSheet } from '@/components/DeleteConfirmSheet';
import { DetailFallback } from '@/components/DetailFallback';
import {
  ChoiceChip, ChoiceChips, FormCard, FormField, FormFooter, FormHint, FormInput,
} from '@/components/Form';
import { FormHeader } from '@/components/FormHeader';
import { InsetFrame } from '@/components/InsetFrame';
import { KeyboardFrame, KeyboardScroll } from '@/components/KeyboardForm';
import { ListRow } from '@/components/ListRow';
import { goBackOr } from '@/components/ScreenHeader';
import { ReceiptField, draftOf, receiptBusy, type ReceiptDraft } from '@/components/money/ReceiptField';
import { useDiscardGuard } from '@/src/lib/discard-guard';
import { KEYBOARD_DONE } from '@/src/lib/keyboard-done';
import { PAGE_MARGIN, SECTION_GAP } from '@/src/lib/layout';
import { useHoldUpdates } from '@/src/lib/ota-updates';
import { toastError } from '@/src/lib/toast';

/** Where the form closes to when nothing is behind it. */
const PAY_METHODS = '/money/pay-methods';

const NUMBER_HINT: Record<PayMethodKind, string> = {
  gcash: 'The GCash number, e.g. 0917 123 4567',
  maya: 'The Maya number, e.g. 0917 123 4567',
  bank: 'The account number',
  other: 'Where to send it',
};

/**
 * One way clients can pay you, new or an edit (?id=<id>): which wallet or
 * bank, the account name and number, and the QR code to scan.
 *
 * Saving or removing asks for the password first, or with two-factor on the
 * emailed code: these details decide where a client's money goes, and a
 * stranger in the account swapping in their own QR code is the harm here.
 * Making one the main way to pay asks for nothing; it moves no money.
 */
export default function PayMethodForm() {
  // A form half filled is not restarted under: see useHoldUpdates.
  useHoldUpdates();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const isEdit = Boolean(id);
  const { payMethods, data: listed, error: listError, isFetching, loadFailed, refetch } = useMoneyPayMethods();
  const existing = isEdit ? payMethods.find((m) => m.id === id) : undefined;
  const isMain = isEdit && payMethods[0]?.id === id;

  const [kind, setKind] = useState<PayMethodKind>('gcash');
  const [label, setLabel] = useState('');
  const [accountName, setAccountName] = useState('');
  const [accountNumber, setAccountNumber] = useState('');
  const [qr, setQr] = useState<ReceiptDraft | null>(null);
  const [confirm, setConfirm] = useState<'save' | 'remove' | null>(null);
  const savedQrId = useRef<string | null>(null);

  const filled = useRef(false);
  useEffect(() => {
    if (!existing || filled.current) return;
    filled.current = true;
    setKind(existing.kind);
    setLabel(existing.label ?? '');
    setAccountName(existing.accountName ?? '');
    setAccountNumber(existing.accountNumber ?? '');
    setQr(draftOf(existing.qr));
    savedQrId.current = existing.qr?.id ?? null;
  }, [existing]);

  const { allowLeave } = useDiscardGuard(
    { kind, label, accountName, accountNumber, qr: qr?.name ?? null },
    !isEdit || filled.current,
  );

  const create = useCreateMoneyPayMethod();
  const update = useUpdateMoneyPayMethod();
  const remove = useDeleteMoneyPayMethod();
  const makeMain = useMakeMainMoneyPayMethod();
  const saving = create.isPending || update.isPending;
  const needsLabel = kind === 'bank' || kind === 'other';

  const leave = () => {
    allowLeave();
    goBackOr(PAY_METHODS);
  };

  const fields = () => ({
    kind,
    label: needsLabel ? label.trim() || null : null,
    accountName: accountName.trim() || null,
    accountNumber: accountNumber.trim() || null,
  });

  /** An edit that changes nothing a client pays to needs no password: it just closes. */
  const unchanged = () => {
    if (!existing) return false;
    const f = fields();
    return (
      f.kind === existing.kind &&
      f.label === (needsLabel ? existing.label : null) &&
      f.accountName === existing.accountName &&
      f.accountNumber === existing.accountNumber &&
      (qr?.id ?? null) === savedQrId.current
    );
  };

  // Why Save waits, said under it: each was an alert of its own on the tap.
  const stillNeeds = receiptBusy(qr)
    ? 'The QR code is still uploading.'
    : qr?.error
      ? 'Check the QR code.'
      : !accountNumber.trim() && !qr?.id
        ? `Still needs the ${kind === 'bank' ? 'account number' : 'number'} or a QR code.`
        : undefined;

  const save = () => {
    if (saving || stillNeeds) return;
    if (isEdit && unchanged()) {
      leave();
      return;
    }
    setConfirm('save');
  };

  /** The save itself, once the sheet has the password or the code. */
  const performSave = (proof: DeleteProof) => {
    const qrId = qr?.id ?? null;
    if (isEdit && id) {
      return update.mutateAsync({
        id,
        ...fields(),
        ...(qrId !== savedQrId.current ? { qrReceiptId: qrId } : {}),
        proof,
      });
    }
    return create.mutateAsync({ ...fields(), ...(qrId ? { qrReceiptId: qrId } : {}), proof });
  };

  const performRemove = (proof: DeleteProof) => remove.mutateAsync({ id: id as string, proof });

  const setAsMain = () => {
    if (id) makeMain.mutate(id, { onError: (err) => toastError("Couldn't change it", err, setAsMain) });
  };

  // Until the real one is there. The form was empty meanwhile, and what was
  // typed in it was saved over the way to pay it had not shown. Once filled it
  // stays: deleting takes the way to pay away while the form closes.
  if (isEdit && !existing && !filled.current) {
    // The list came, without this one in it.
    const gone = !!listed && !isFetching && !loadFailed;
    return (
      <DetailFallback
        form
        title="Edit way to pay"
        what="this way to pay"
        gone="It was deleted."
        fallback={PAY_METHODS}
        error={gone ? new ApiError(404, 'Not found') : listError}
        failed={loadFailed}
        onRetry={() => void refetch()}
      />
    );
  }

  return (
    <InsetFrame edges={['top']}>
      <FormHeader title={isEdit ? 'Edit way to pay' : 'Add a way to pay'} onClose={() => goBackOr(PAY_METHODS)} />
      <KeyboardFrame>
        <KeyboardScroll
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          className="flex-1"
          contentContainerStyle={{ padding: PAGE_MARGIN, paddingBottom: 32, gap: SECTION_GAP }}
        >
          <FormField label="Pay with">
            <ChoiceChips>
              {PAY_METHOD_KINDS.map((k) => (
                <ChoiceChip key={k.slug} label={k.label} selected={kind === k.slug} onPress={() => setKind(k.slug)} />
              ))}
            </ChoiceChips>
          </FormField>

          {needsLabel ? (
            <FormField label={kind === 'bank' ? 'Bank' : 'What it is'}>
              <FormInput
                value={label}
                onChangeText={setLabel}
                placeholder={kind === 'bank' ? 'e.g. BPI, BDO, UnionBank' : 'e.g. PayPal'}
                maxLength={60}
              />
            </FormField>
          ) : null}

          <FormField label="Account name" optional>
            <FormInput
              value={accountName}
              onChangeText={setAccountName}
              placeholder="The name the client will see when they pay"
              maxLength={120}
            />
          </FormField>

          <FormField label={kind === 'bank' ? 'Account number' : 'Number'}>
            <FormInput
              value={accountNumber}
              onChangeText={setAccountNumber}
              placeholder={NUMBER_HINT[kind]}
              keyboardType={kind === 'other' ? 'default' : 'number-pad'}
              inputAccessoryViewButtonLabel={kind === 'other' ? undefined : KEYBOARD_DONE}
              maxLength={60}
            />
          </FormField>

          <FormField
            label="QR code"
            optional
            wrong={!!qr?.error}
            hint={qr?.error ? 'The QR code didn’t upload. Remove it and add it again, or save without it.' : undefined}
          >
            <ReceiptField
              value={qr}
              onChange={setQr}
              disabled={saving}
              label="Add QR code"
              hint="A screenshot of your GCash, Maya or bank QR"
              imagesOnly
            />
          </FormField>

          {isEdit ? (
            <FormCard>
              {isMain ? (
                <ListRow
                  first
                  icon={StarIcon}
                  title="Your main way to pay"
                  note="First on Show QR and on statements"
                />
              ) : (
                <ListRow
                  first
                  lines={2}
                  icon={StarIcon}
                  title={makeMain.isSuccess ? 'This is now your main way to pay' : 'Make this my main way to pay'}
                  onPress={makeMain.isSuccess ? undefined : setAsMain}
                  arrow={false}
                  busy={makeMain.isPending}
                />
              )}
            </FormCard>
          ) : null}

          <FormHint>
            Saving asks for your password, and we email you when these details change. Virgo never takes or holds a
            payment.
          </FormHint>

          {isEdit ? <TextButton tone="danger" label="Delete way to pay" onPress={() => setConfirm('remove')} /> : null}
        </KeyboardScroll>

        <FormFooter
          label={saving ? 'Saving…' : isEdit ? 'Save changes' : 'Save'}
          onPress={save}
          disabled={!!stillNeeds}
          note={stillNeeds}
          busy={saving}
        />
      </KeyboardFrame>

      <DeleteConfirmSheet
        visible={confirm === 'save'}
        purpose="pay_details"
        tone="action"
        title="Confirm it's you"
        message="This decides where your clients' money goes, so changing it needs your password. We'll email you when it changes."
        confirmLabel="Confirm and save"
        busyLabel="Saving…"
        onCancel={() => setConfirm(null)}
        onConfirm={performSave}
        onDone={() => {
          setConfirm(null);
          leave();
        }}
      />
      <DeleteConfirmSheet
        visible={confirm === 'remove'}
        purpose="pay_details"
        title="Delete this way to pay?"
        message="Statements stop showing it, including ones already shared. Enter your password to delete it."
        confirmLabel="Delete"
        onCancel={() => setConfirm(null)}
        onConfirm={performRemove}
        onDone={() => {
          setConfirm(null);
          leave();
        }}
      />
    </InsetFrame>
  );
}
