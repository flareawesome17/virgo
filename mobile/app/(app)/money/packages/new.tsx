import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { CircleCheckIcon } from 'lucide-react-native';
import {
  dateOfIso,
  formatMoney,
  isoDay,
  minorToPesos,
  pesosToMinor,
  todayIso,
} from '@/src/api';
import { useCreateMoneyPackage, useMoneyPackage, useUpdateMoneyPackage } from '@/src/hooks';
import { DateTimeField } from '@/components/DateTimeField';
import { DetailFallback } from '@/components/DetailFallback';
import {
  FormCard, FormField, FormFooter, FormHint, FormInput, FormSaveError, FormSection, FormSwitchRow,
} from '@/components/Form';
import { FormHeader } from '@/components/FormHeader';
import { InsetFrame } from '@/components/InsetFrame';
import { KeyboardFrame, KeyboardScroll } from '@/components/KeyboardForm';
import { goBackOr } from '@/components/ScreenHeader';
import { useDiscardGuard } from '@/src/lib/discard-guard';
import { joinBlockers } from '@/src/lib/job-form';
import { KEYBOARD_DONE } from '@/src/lib/keyboard-done';
import { PAGE_MARGIN, SECTION_GAP } from '@/src/lib/layout';
import { useHoldUpdates } from '@/src/lib/ota-updates';
import { newClientId } from '@/src/lib/outbox';

/** Where the form closes to when nothing is behind it. */
const MONEY = '/money';

const Peso = () => <Text className="text-muted-foreground text-control font-semibold">₱</Text>;

/**
 * A package — what a client agreed to pay for a job — new, or an edit
 * (?edit=<id>).
 *
 * New, it takes the plan as well: the down payment, received or due, and
 * when the balance is due. Those become payments in the ledger, made with
 * the package. An edit changes the package's own details; its payments are
 * changed one by one on its screen.
 */
export default function MoneyPackageForm() {
  // A form half filled is not restarted under: see useHoldUpdates.
  useHoldUpdates();
  const { edit: editId } = useLocalSearchParams<{ edit?: string }>();
  const isEdit = Boolean(editId);
  const { pkg: existing, error, loadFailed, refetch } = useMoneyPackage(editId);

  const [id] = useState(() => editId ?? newClientId());
  const [title, setTitle] = useState('');
  const [client, setClient] = useState('');
  const [total, setTotal] = useState('');
  const [eventDate, setEventDate] = useState<Date | null>(null);
  const [note, setNote] = useState('');
  const [deposit, setDeposit] = useState('');
  const [depositReceived, setDepositReceived] = useState(true);
  const [depositDate, setDepositDate] = useState(() => dateOfIso(todayIso()));
  const [balanceDue, setBalanceDue] = useState<Date | null>(null);
  // Follows the event date until somebody picks one of their own.
  const balanceTouched = useRef(false);
  // Why the last save failed, said above the button rather than in an alert.
  const [saveError, setSaveError] = useState<unknown>(null);

  const filled = useRef(false);
  useEffect(() => {
    if (!existing || filled.current) return;
    filled.current = true;
    setTitle(existing.title);
    setClient(existing.clientName ?? '');
    setTotal(minorToPesos(existing.totalMinor));
    setEventDate(existing.eventDate ? dateOfIso(existing.eventDate) : null);
    setNote(existing.note ?? '');
  }, [existing]);

  const { allowLeave } = useDiscardGuard(
    {
      title, client, total, event: eventDate?.getTime() ?? null, note, deposit, depositReceived,
      depositDate: depositDate.getTime(), balanceDue: balanceDue?.getTime() ?? null,
    },
    !isEdit || filled.current,
  );

  const create = useCreateMoneyPackage();
  const update = useUpdateMoneyPackage();
  const saving = create.isPending || update.isPending;

  const totalMinor = pesosToMinor(total);
  const depositMinor = deposit.trim() ? pesosToMinor(deposit) : 0;
  const rest = totalMinor && depositMinor !== null ? totalMinor - depositMinor : null;

  // What is wrong is said under its field as it is typed, never at an empty
  // one; what is still missing, under the button that waits for it. Each was
  // an alert of its own on Save, one at a time.
  const totalWrong = total.trim().length > 0 && !totalMinor;
  const depositWrong = isEdit
    ? null
    : depositMinor === null
      ? 'Type it in pesos, or leave it empty.'
      : totalMinor && depositMinor > totalMinor
        ? "It can't be more than the total."
        : null;
  const depositAhead = !isEdit && !!depositMinor && depositReceived && isoDay(depositDate) > todayIso();
  const missing = [...(title.trim() ? [] : ['a name for the job']), ...(totalMinor ? [] : ['the total'])];
  const ready = missing.length === 0 && !depositWrong && !depositAhead;
  const stillNeeds =
    missing.length > 0
      ? `Still needs ${joinBlockers(missing)}.`
      : depositWrong
        ? 'Check the down payment.'
        : depositAhead
          ? 'Check the day of the down payment.'
          : undefined;

  const pickEvent = (next: Date | null) => {
    setEventDate(next);
    if (!balanceTouched.current) setBalanceDue(next);
  };

  const leave = () => {
    allowLeave();
    goBackOr(MONEY);
  };

  const save = () => {
    if (saving || !ready || !totalMinor) return;
    setSaveError(null);
    const fields = {
      title: title.trim(),
      clientName: client.trim() || null,
      totalMinor,
      eventDate: eventDate ? isoDay(eventDate) : null,
      note: note.trim() || null,
    };
    if (isEdit && editId) {
      update.mutate({ id: editId, ...fields }, { onSuccess: leave, onError: (err) => setSaveError(err) });
      return;
    }
    if (depositMinor === null) return;
    const depositDay = isoDay(depositDate);
    create.mutate(
      {
        id,
        ...fields,
        deposit:
          depositMinor > 0
            ? depositReceived
              ? { amountMinor: depositMinor, paidOn: depositDay }
              : { amountMinor: depositMinor, paidOn: null, dueOn: depositDay }
            : null,
        balanceDueOn: balanceDue ? isoDay(balanceDue) : null,
      },
      {
        onSuccess: (made) => {
          allowLeave();
          router.replace(`/money/packages/${made.package.id}`);
        },
        onError: (err) => setSaveError(err),
      },
    );
  };

  if (isEdit && !existing) {
    return (
      <DetailFallback
        form
        title="Edit package"
        what="this package"
        gone="It was deleted."
        fallback={MONEY}
        error={error}
        failed={loadFailed}
        onRetry={() => void refetch()}
      />
    );
  }

  return (
    <InsetFrame edges={['top']}>
      <FormHeader title={isEdit ? 'Edit package' : 'New package'} onClose={() => goBackOr(MONEY)} />
      <KeyboardFrame>
        <KeyboardScroll
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          className="flex-1"
          contentContainerStyle={{ padding: PAGE_MARGIN, paddingBottom: 32, gap: SECTION_GAP }}
        >
          <FormField label="Job">
            <FormInput
              value={title}
              onChangeText={setTitle}
              placeholder="e.g. Garcia–Lim wedding"
              maxLength={120}
              autoFocus={!isEdit}
            />
          </FormField>

          <FormField label="Client" optional>
            <FormInput value={client} onChangeText={setClient} placeholder="Who is paying" maxLength={120} />
          </FormField>

          <FormField
            label="Total"
            wrong={totalWrong}
            hint={totalWrong ? 'Type it in pesos, like 45000.' : 'What the client agreed to pay.'}
          >
            <FormInput
              value={total}
              onChangeText={setTotal}
              placeholder="0"
              keyboardType="decimal-pad"
              inputAccessoryViewButtonLabel={KEYBOARD_DONE}
              lead={<Peso />}
              wrong={totalWrong}
              accessibilityLabel="Total in pesos"
            />
          </FormField>

          <FormCard>
            <DateTimeField
              row
              first
              label="Event date"
              mode="date"
              value={eventDate}
              onChange={pickEvent}
              emptyLabel="Not set"
              clearable
            />
          </FormCard>

          {!isEdit ? (
            <FormSection title="Payment plan">
              <FormHint>
                The down payment or reservation fee, and when the rest is due. You can add or change payments later.
              </FormHint>

              <View className="gap-4">
                <FormField label="Down payment" optional wrong={!!depositWrong} hint={depositWrong}>
                  <FormInput
                    value={deposit}
                    onChangeText={setDeposit}
                    placeholder="0"
                    keyboardType="decimal-pad"
                    inputAccessoryViewButtonLabel={KEYBOARD_DONE}
                    lead={<Peso />}
                    wrong={!!depositWrong}
                    accessibilityLabel="Down payment in pesos"
                  />
                </FormField>

                {depositMinor ? (
                  <View className="gap-2">
                    <FormCard>
                      <FormSwitchRow
                        first
                        icon={CircleCheckIcon}
                        label="Received"
                        hint={depositReceived ? 'The down payment is in' : 'Still to come — due on the date below'}
                        value={depositReceived}
                        onValueChange={setDepositReceived}
                      />
                      <DateTimeField
                        row
                        label={depositReceived ? 'Received on' : 'Due'}
                        mode="date"
                        value={depositDate}
                        onChange={(next) => next && setDepositDate(next)}
                      />
                    </FormCard>
                    {depositAhead ? (
                      <FormHint wrong field="Received on">
                        That day is still ahead. Turn off Received — it is a down payment still to come, due that day.
                      </FormHint>
                    ) : null}
                  </View>
                ) : null}

                <View className="gap-2">
                  <FormCard>
                    <DateTimeField
                      row
                      first
                      label="Balance due"
                      mode="date"
                      value={balanceDue}
                      onChange={(next) => {
                        balanceTouched.current = true;
                        setBalanceDue(next);
                      }}
                      emptyLabel="Not decided yet"
                      clearable
                    />
                  </FormCard>
                  {rest !== null && rest > 0 ? <FormHint>The balance is {formatMoney(rest)}.</FormHint> : null}
                </View>
              </View>
            </FormSection>
          ) : null}

          <FormField label="Note" optional>
            <FormInput
              value={note}
              onChangeText={setNote}
              placeholder="What the package covers…"
              multiline
              maxLength={1000}
            />
          </FormField>
        </KeyboardScroll>

        <FormFooter
          label={saving ? 'Saving…' : isEdit ? 'Save changes' : 'Create package'}
          onPress={save}
          disabled={!ready}
          note={stillNeeds}
          busy={saving}
          notice={
            saveError ? (
              <FormSaveError
                error={saveError}
                title={isEdit ? 'Couldn’t save it' : 'Couldn’t create it'}
                thing="package"
              />
            ) : undefined
          }
        />
      </KeyboardFrame>
    </InsetFrame>
  );
}
