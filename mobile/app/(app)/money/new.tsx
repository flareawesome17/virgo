import { useEffect, useRef, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { onlineManager } from '@tanstack/react-query';
import { CircleCheckIcon, CloudOffIcon, RepeatIcon } from 'lucide-react-native';
import {
  ApiError,
  dateOfIso,
  isoDay,
  minorToPesos,
  MONEY_CATEGORIES,
  MONEY_METHODS,
  pesosToMinor,
  todayIso,
  type MoneyEntryInput,
  type MoneyKind,
  type MoneyMethod,
  bookingLabel,
  dayOfMonthLabel,
} from '@/src/api';
import {
  useCreateMoneyEntry,
  useDeleteMoneyEntry,
  useMoneyEntry,
  useMoneyForBooking,
  useMoneyPackage,
  useRepeatMoneyEntry,
  useUpdateMoneyEntry,
} from '@/src/hooks';
import { TextButton } from '@/components/Button';
import { useConfirm } from '@/components/ConfirmSheet';
import { DateTimeField } from '@/components/DateTimeField';
import { DetailFallback } from '@/components/DetailFallback';
import {
  ChoiceChip,
  ChoiceChips,
  FormCard,
  FormField,
  FormFooter,
  FormHint,
  FormInput,
  FormNotice,
  FormSaveError,
  FormSwitchRow,
} from '@/components/Form';
import { FormHeader } from '@/components/FormHeader';
import { InsetFrame } from '@/components/InsetFrame';
import { KeyboardFrame, KeyboardScroll } from '@/components/KeyboardForm';
import { ListRow } from '@/components/ListRow';
import { goBackOr } from '@/components/ScreenHeader';
import { SegmentedTabs } from '@/components/SegmentedTabs';
import { AmountInput } from '@/components/money/AmountInput';
import { categoryIcon } from '@/components/money/icons';
import { refusedReason } from '@/components/money/RefusedEntrySheet';
import { ReceiptField, draftOf, receiptBusy, type ReceiptDraft } from '@/components/money/ReceiptField';
import { useDiscardGuard } from '@/src/lib/discard-guard';
import { KEYBOARD_DONE } from '@/src/lib/keyboard-done';
import { PAGE_MARGIN, SECTION_GAP } from '@/src/lib/layout';
import { useHoldUpdates } from '@/src/lib/ota-updates';
import { discardQueuedMoneyEntry, queuedMoneyEntry, queueMoneyEntry } from '@/src/lib/money-outbox';
import { setAsidePrompt } from '@/src/lib/set-aside-prompt';
import { newClientId } from '@/src/lib/outbox';
import { serverWords } from '@/src/lib/say-error';
import { toast } from '@/src/lib/toast';

/** Asked to fix one that is no longer waiting here: sent since, or discarded. */
const NOT_QUEUED = new ApiError(404, 'It is no longer on this phone.');

/** Where the form closes to when nothing is behind it. */
const MONEY = '/money';

const RECEIPT_FAILED = 'The receipt didn’t upload. Remove it and add it again, or save without it.';

/** The fields Save can find wrong. */
type WrongField = 'amount' | 'category' | 'paid' | 'withheld' | 'receipt';

/**
 * A money entry: new (?kind=income|expense), new from an agreed booking
 * (?booking=<id>, filled in from it), a payment toward a package
 * (?package=<id>) or a cost of one (?package=<id>&kind=expense), an edit
 * (?edit=<id>), or one the server turned down, to put right and send again
 * (?queued=<id>).
 *
 * Built for the venue: amount, a category, Save — the rest is there when it
 * matters and can be skipped when it doesn't. A new entry with no signal is
 * kept on the phone and sent when there is one (money-outbox), under the id
 * made for it here, so it can never be saved twice.
 */
export default function MoneyEntryScreen() {
  // A form half filled is not restarted under: see useHoldUpdates.
  useHoldUpdates();
  const {
    kind: kindParam,
    edit: editId,
    booking: bookingParam,
    package: packageParam,
    queued: queuedId,
  } = useLocalSearchParams<{ kind?: string; edit?: string; booking?: string; package?: string; queued?: string }>();
  const isEdit = Boolean(editId);
  const scrollRef = useRef<ScrollView>(null);
  const confirm = useConfirm();
  // As it was when the form opened: saving takes it off the phone's own list.
  const [refused] = useState(() => queuedMoneyEntry(queuedId));
  const { entry: existing, error: existingError, loadFailed, refetch } = useMoneyEntry(editId);
  // The booking's offer, when opened from one. Once recorded or turned down
  // there is none, and this is an ordinary new entry.
  const offerQuery = useMoneyForBooking(isEdit ? undefined : bookingParam);
  const offer = offerQuery.suggestion;
  // A payment toward a package, when opened from one: filled in with what is
  // left, and linked to it.
  const packageQuery = useMoneyPackage(isEdit ? undefined : (packageParam ?? refused?.input.packageId ?? undefined));
  const toward = packageQuery.pkg;

  // Made once, before the first attempt, and kept across every retry.
  const [id] = useState(() => editId ?? refused?.input.id ?? newClientId());
  const [kind, setKind] = useState<MoneyKind>(kindParam === 'income' ? 'income' : 'expense');
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState<string | null>(kindParam === 'income' ? 'job' : null);
  const [date, setDate] = useState(() => dateOfIso(todayIso()));
  const [paid, setPaid] = useState(true);
  // Null: paid on the entry's own date. Set when it was paid another day.
  const [paidOn, setPaidOn] = useState<Date | null>(null);
  const [method, setMethod] = useState<MoneyMethod | null>(null);
  const [counterparty, setCounterparty] = useState('');
  const [reference, setReference] = useState('');
  const [withheld, setWithheld] = useState('');
  const [note, setNote] = useState('');
  const [receipt, setReceipt] = useState<ReceiptDraft | null>(null);
  const savedReceiptId = useRef<string | null>(null);
  // What Save found wrong, said under its field rather than in an alert that
  // left the form looking fine (board 265).
  const [wrong, setWrong] = useState<{ field: WrongField; text: string } | null>(null);
  const fieldY = useRef<Partial<Record<WrongField, number>>>({});
  // Why the last save failed, said above the button; and what it needed a
  // connection for, when there was none to try with.
  const [saveError, setSaveError] = useState<unknown>(null);
  const [offline, setOffline] = useState<string | null>(null);
  // Repeat every month: made into a repeating entry once this one is saved.
  const [repeat, setRepeat] = useState(false);

  // Editing: filled once from the entry, then the form is theirs.
  const filled = useRef(false);
  useEffect(() => {
    if (!existing || filled.current) return;
    filled.current = true;
    setKind(existing.kind);
    setAmount(minorToPesos(existing.amountMinor));
    setCategory(existing.category);
    setDate(dateOfIso(existing.occurredOn));
    setPaid(existing.paidOn !== null);
    setPaidOn(
      existing.paidOn && existing.paidOn !== existing.occurredOn ? dateOfIso(existing.paidOn) : null,
    );
    setMethod(existing.method);
    setCounterparty(existing.counterparty ?? '');
    setReference(existing.reference ?? '');
    setWithheld(existing.withheldMinor > 0 ? minorToPesos(existing.withheldMinor) : '');
    setNote(existing.note ?? '');
    setReceipt(draftOf(existing.receipt));
    savedReceiptId.current = existing.receipt?.id ?? null;
  }, [existing]);

  // Turned down: everything as it was typed, so only what was wrong is retyped.
  useEffect(() => {
    if (!refused || filled.current) return;
    filled.current = true;
    const { input } = refused;
    setKind(input.kind);
    setAmount(minorToPesos(input.amountMinor));
    setCategory(input.category);
    setDate(dateOfIso(input.occurredOn));
    setPaid(!!input.paidOn);
    setPaidOn(input.paidOn && input.paidOn !== input.occurredOn ? dateOfIso(input.paidOn) : null);
    setMethod(input.method ?? null);
    setCounterparty(input.counterparty ?? '');
    setReference(input.reference ?? '');
    setWithheld(input.withheldMinor ? minorToPesos(input.withheldMinor) : '');
    setNote(input.note ?? '');
    // Only its id was kept: the picture is already with the server.
    if (input.receiptId) {
      setReceipt({
        id: input.receiptId, name: 'Receipt', contentType: '', sizeBytes: 0, previewUri: null, progress: 1, error: null,
      });
    }
  }, [refused]);

  // From a booking: filled once from its offer, then the form is theirs. The
  // first answer settles it, offer or not, so one that changes behind an open
  // form never types over it.
  const answered = !!offerQuery.data;
  useEffect(() => {
    if (!answered || filled.current) return;
    filled.current = true;
    if (!offer) return;
    setKind(offer.kind);
    setAmount(offer.amountMinor !== null ? minorToPesos(offer.amountMinor) : '');
    setCategory(offer.category);
    setDate(dateOfIso(offer.occurredOn));
    setPaid(offer.paid);
    setCounterparty(offer.counterparty);
    setNote(offer.note);
  }, [answered, offer]);

  useEffect(() => {
    if (!toward || filled.current) return;
    filled.current = true;
    if (kindParam === 'expense') {
      // A cost of the job — the second shooter, the venue, the transport — so
      // the package can say what the job really earned.
      setKind('expense');
      setCategory(null);
      setNote(`${toward.title} · Cost`);
      return;
    }
    setKind('income');
    const amountLeft = toward.unscheduledMinor > 0 ? toward.unscheduledMinor : toward.balanceMinor;
    setAmount(amountLeft > 0 ? minorToPesos(amountLeft) : '');
    setCategory('job');
    setCounterparty(toward.clientName ?? '');
    setNote(`${toward.title} · Payment`);
  }, [toward, kindParam]);

  // What the form held once it was filled — or, from a booking with nothing
  // left to offer, once that was known — is what "changed" is measured from.
  const ready =
    filled.current || (!isEdit && !queuedId && !packageParam && (!bookingParam || (answered && !offer)));
  const { allowLeave } = useDiscardGuard(
    {
      kind, amount, category, date: date.getTime(), paid, paidOn: paidOn?.getTime() ?? null,
      method, counterparty, reference, withheld, note, receipt: receipt?.name ?? null, repeat,
    },
    ready,
  );

  const create = useCreateMoneyEntry();
  const update = useUpdateMoneyEntry();
  const remove = useDeleteMoneyEntry();
  const repeatEntry = useRepeatMoneyEntry();
  const saving = create.isPending || update.isPending || repeatEntry.isPending;

  const switchKind = (next: MoneyKind) => {
    if (next === kind) return;
    setKind(next);
    if (!category || !MONEY_CATEGORIES[next].some((c) => c.slug === category)) {
      setCategory(next === 'income' ? 'job' : null);
    }
    // The amount is the same amount either way; the rest is asked anew.
    setWrong((current) => (current?.field === 'amount' ? current : null));
  };

  const leave = () => {
    allowLeave();
    goBackOr(MONEY);
  };

  /** Marks a field, scrolls to it; FormHint reads it out. */
  const markWrong = (field: WrongField, text: string) => {
    setWrong({ field, text });
    const y = fieldY.current[field];
    if (y !== undefined) {
      scrollRef.current?.scrollTo({ y: Math.max(0, y - 16), animated: true });
    }
  };
  const fixed = (field: WrongField) => setWrong((current) => (current?.field === field ? null : current));

  const save = () => {
    if (saving) return;
    setWrong(null);
    setSaveError(null);
    setOffline(null);
    const amountMinor = pesosToMinor(amount);
    if (!amountMinor) {
      markWrong('amount', 'Type it in pesos, like 1500 or 350.50.');
      return;
    }
    if (!category) {
      markWrong('category', 'Pick a category, so it lands in the right total.');
      return;
    }
    let withheldMinor = 0;
    if (kind === 'income' && withheld.trim()) {
      const parsed = pesosToMinor(withheld);
      if (!parsed) {
        markWrong('withheld', 'Type it in pesos, or leave it empty if the client kept nothing back.');
        return;
      }
      if (parsed > amountMinor) {
        markWrong('withheld', "It can't be more than the amount.");
        return;
      }
      withheldMinor = parsed;
    }
    if (receiptBusy(receipt)) {
      markWrong('receipt', 'The receipt is still uploading. Save once it is done.');
      return;
    }
    if (receipt?.error) {
      markWrong('receipt', RECEIPT_FAILED);
      return;
    }
    const occurredOn = isoDay(date);
    const paidDay = paid ? isoDay(paidOn ?? date) : null;
    if (paidDay && paidDay > todayIso()) {
      markWrong(
        'paid',
        kind === 'income'
          ? "That day is still ahead. Turn off Received — it's money you're still waiting for, due that day."
          : "That day is still ahead. Turn off Paid — it's a bill still to pay, due that day.",
      );
      return;
    }

    const fields = {
      kind,
      amountMinor,
      withheldMinor,
      category,
      occurredOn,
      paidOn: paidDay,
      method,
      reference: reference.trim() || null,
      counterparty: counterparty.trim() || null,
      note: note.trim() || null,
    };
    if (repeat && !onlineManager.isOnline()) {
      setOffline('Repeating every month needs a connection. Turn off Repeat to keep it on this phone for now.');
      return;
    }
    // Said over the screen the form closed onto.
    const repeatFailed = (error: unknown) =>
      toast({
        text: `Saved, but it won’t repeat yet. ${serverWords(error) ?? 'Open the entry and turn on Repeat to try again.'}`,
        icon: 'failed',
      });
    // Saved; then, when asked, made to repeat. The entry stays saved whatever
    // that second step does.
    const saved = () => {
      if (!repeat) {
        leave();
        return;
      }
      repeatEntry.mutate(id, {
        onSuccess: (result) => {
          leave();
          toast(result.note);
        },
        onError: (error) => {
          leave();
          repeatFailed(error);
        },
      });
    };

    if (isEdit) {
      const receiptId = receipt?.id ?? null;
      if (!onlineManager.isOnline()) {
        setOffline('Changes to an entry need a connection. New entries can be added offline.');
        return;
      }
      update.mutate(
        { id, ...fields, ...(receiptId !== savedReceiptId.current ? { receiptId } : {}) },
        { onSuccess: saved, onError: (error) => setSaveError(error) },
      );
      return;
    }

    const bookingId = offer?.bookingId ?? refused?.input.bookingId;
    const packageId = toward?.id ?? refused?.input.packageId;
    const input: MoneyEntryInput & { id: string } = {
      id,
      ...fields,
      ...(receipt?.id ? { receiptId: receipt.id } : {}),
      ...(bookingId ? { bookingId } : {}),
      ...(packageId ? { packageId } : {}),
    };
    // This goes in its place, whichever way it is sent.
    if (refused) discardQueuedMoneyEntry(id);
    // No signal: kept on the phone, and sent when there is one.
    if (!onlineManager.isOnline()) {
      queueMoneyEntry(input);
      leave();
      return;
    }
    // Income that has arrived: Money asks, once this form has closed, whether
    // some of it should be set aside.
    const offerSetAside = () => {
      if (input.kind === 'income' && input.paidOn) {
        setAsidePrompt.offer({
          amountMinor: input.amountMinor - (input.withheldMinor ?? 0),
          from: input.counterparty ?? null,
        });
      }
    };

    // Repeating needs the saved entry to exist first. The form does not wait
    // for either: the entry is on the list on the tap like any other, and the
    // repeat is set up behind it once the save has landed. What comes of that
    // is said when it is known, as it was.
    if (repeat) {
      create
        .mutateAsync(input)
        .then(() => repeatEntry.mutateAsync(id).then((result) => toast(result.note), repeatFailed))
        .catch((error: unknown) => {
          // Offline was ruled out above, so this is the server saying no.
          queueMoneyEntry(input, error instanceof ApiError ? error.message : 'It couldn’t be saved.');
        });
      offerSetAside();
      leave();
      return;
    }

    // Everything else closes on the tap. The entry is already on the list
    // (useCreateMoneyEntry draws it at once), and the form used to stay open
    // with a spinner until the server answered. If the save does not go
    // through, the entry is not lost: with no connection it is kept on this
    // phone and sent later; refused, it is kept with the reason, under "Saved
    // on this phone", to be discarded or entered again.
    //
    // The promise, not mutate's own onError: this form is gone by the time the
    // server answers, and callbacks given to mutate are dropped with the
    // component that gave them.
    create.mutateAsync(input).catch((error: unknown) => {
      const unreached = error instanceof ApiError && error.status === 0;
      queueMoneyEntry(
        input,
        unreached ? null : error instanceof ApiError ? error.message : 'It couldn’t be saved.',
      );
    });
    offerSetAside();
    leave();
  };

  const askDelete = () =>
    confirm.ask({
      title: 'Delete this entry?',
      message: 'It comes out of your totals, and its receipt is deleted too.',
      onConfirm: () => remove.mutateAsync(id),
      onDone: leave,
    });

  // Once filled it stays: deleting takes the entry away while the form closes.
  if (isEdit && !existing && !filled.current) {
    return (
      <DetailFallback
        form
        title="Edit entry"
        what="this entry"
        gone="It was deleted."
        fallback={MONEY}
        error={existingError}
        failed={loadFailed}
        onRetry={() => void refetch()}
      />
    );
  }

  if (queuedId && !refused) {
    return (
      <DetailFallback
        form
        title="Edit entry"
        what="this entry"
        gone="It was saved or discarded."
        fallback={MONEY}
        error={NOT_QUEUED}
        failed
        onRetry={() => goBackOr(MONEY)}
      />
    );
  }

  // Opened from a booking or a package, the form waits for it. It could be
  // typed in at once, and then the amount, the client and the note were
  // written over when the offer came; when none came, it was saved without
  // its link and without a word.
  if (!isEdit && !filled.current && ((bookingParam && !answered) || (packageParam && !toward))) {
    const from = packageParam ? packageQuery : offerQuery;
    return (
      <DetailFallback
        form
        title={!packageParam ? 'New entry' : kindParam === 'expense' ? 'New expense' : 'New income'}
        what={packageParam ? 'this package' : 'this booking'}
        gone={packageParam ? 'It was deleted.' : 'It may have been removed along with its job post.'}
        fallback={MONEY}
        error={from.error}
        failed={from.loadFailed}
        onRetry={() => void from.refetch()}
      />
    );
  }

  const income = kind === 'income';
  const title = isEdit || refused ? 'Edit entry' : income ? 'New income' : 'New expense';
  // The booking it is for, or came from.
  const fromBooking = isEdit ? (existing?.booking ?? null) : offer;
  // The package it is a payment toward, or a cost of.
  const inPackage = isEdit ? (existing?.package ?? null) : (toward ?? null);
  // A one-off by nature — a booking, a package payment — never repeats; one
  // that already does says so instead.
  const repeats = isEdit && (existing?.recurringId ?? null) !== null;
  const canRepeat = !repeats && !inPackage && !fromBooking && !refused?.input.bookingId && !refused?.input.packageId;
  const repeatDay = dayOfMonthLabel(Math.min(date.getDate(), 28));
  const paidHint = paid
    ? income
      ? 'The money is in'
      : 'It has been paid'
    : income
      ? 'The client still owes this — due on the date above'
      : 'Still to pay — due on the date above';

  // The receipt says so itself once it has failed; while it is on its way up,
  // only when Save was pressed too soon.
  const receiptLine = receipt?.error
    ? RECEIPT_FAILED
    : wrong?.field === 'receipt' && receiptBusy(receipt)
      ? wrong.text
      : null;

  return (
    <InsetFrame edges={['top']}>
      <FormHeader
        title={title}
        subtitle={
          inPackage
            ? `${income ? 'Payment for' : 'Cost of'} ${inPackage.title}`
            : fromBooking
              ? bookingLabel(fromBooking)
              : undefined
        }
        onClose={() => goBackOr(MONEY)}
      />
      <KeyboardFrame>
        <KeyboardScroll
          scrollRef={scrollRef}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          className="flex-1"
          contentContainerStyle={{ padding: PAGE_MARGIN, paddingBottom: 32, gap: SECTION_GAP }}
        >
          <SegmentedTabs<MoneyKind>
            segments={[
              { key: 'expense', label: 'Expense' },
              { key: 'income', label: 'Income' },
            ]}
            value={kind}
            onChange={switchKind}
          />

          <View onLayout={(e) => (fieldY.current.amount = e.nativeEvent.layout.y)}>
            <FormField
              label="Amount"
              wrong={wrong?.field === 'amount'}
              hint={wrong?.field === 'amount' ? wrong.text : undefined}
            >
              <AmountInput
                value={amount}
                onChangeText={(next) => {
                  setAmount(next);
                  fixed('amount');
                }}
                income={income}
                wrong={wrong?.field === 'amount'}
                autoFocus={!isEdit && !refused}
              />
            </FormField>
          </View>

          <View onLayout={(e) => (fieldY.current.category = e.nativeEvent.layout.y)}>
            <FormField
              label="Category"
              wrong={wrong?.field === 'category'}
              hint={wrong?.field === 'category' ? wrong.text : undefined}
            >
              <ChoiceChips>
                {MONEY_CATEGORIES[kind].map((c) => (
                  <ChoiceChip
                    key={c.slug}
                    label={c.label}
                    icon={categoryIcon(kind, c.slug)}
                    selected={category === c.slug}
                    onPress={() => {
                      setCategory(c.slug);
                      fixed('category');
                    }}
                  />
                ))}
              </ChoiceChips>
            </FormField>
          </View>

          <View className="gap-2" onLayout={(e) => (fieldY.current.paid = e.nativeEvent.layout.y)}>
            <FormCard>
              <DateTimeField
                row
                first
                label={paid ? 'Date' : 'Due'}
                mode="date"
                value={date}
                onChange={(next) => {
                  if (!next) return;
                  setDate(next);
                  fixed('paid');
                }}
              />
              <FormSwitchRow
                icon={CircleCheckIcon}
                label={income ? 'Received' : 'Paid'}
                hint={paidHint}
                value={paid}
                onValueChange={(next) => {
                  setPaid(next);
                  setPaidOn(null);
                  fixed('paid');
                }}
              />
              {paid && paidOn ? (
                <DateTimeField
                  row
                  label={income ? 'Received on' : 'Paid on'}
                  mode="date"
                  value={paidOn}
                  onChange={(next) => {
                    setPaidOn(next);
                    fixed('paid');
                  }}
                  clearable
                />
              ) : null}
            </FormCard>
            {wrong?.field === 'paid' ? (
              <FormHint wrong field={paidOn ? (income ? 'Received on' : 'Paid on') : 'Date'}>
                {wrong.text}
              </FormHint>
            ) : null}
            {paid && !paidOn ? (
              <TextButton
                small
                label={income ? 'Received on a different day?' : 'Paid on a different day?'}
                onPress={() => {
                  setPaidOn(dateOfIso(todayIso()));
                  fixed('paid');
                }}
                // 44 to the finger, without the room of a line that tall.
                className="self-start -mt-2 -mb-3"
              />
            ) : null}
          </View>

          <FormField label={income ? 'Client' : 'Paid to'} optional>
            <FormInput
              value={counterparty}
              onChangeText={setCounterparty}
              placeholder={income ? 'e.g. Reyes–Santos wedding' : 'e.g. Grab, Lazada, your assistant'}
              maxLength={120}
            />
          </FormField>

          <FormField label="How" optional>
            <ChoiceChips>
              {MONEY_METHODS.map((m) => (
                <ChoiceChip
                  key={m.slug}
                  label={m.label}
                  selected={method === m.slug}
                  onPress={() => setMethod((current) => (current === m.slug ? null : m.slug))}
                />
              ))}
            </ChoiceChips>
          </FormField>

          <FormField label="Reference no." optional>
            <FormInput
              value={reference}
              onChangeText={setReference}
              placeholder="GCash, bank or invoice number"
              autoCapitalize="characters"
              autoCorrect={false}
              maxLength={80}
            />
          </FormField>

          {income ? (
            <View onLayout={(e) => (fieldY.current.withheld = e.nativeEvent.layout.y)}>
              <FormField
                label="Tax withheld"
                optional
                wrong={wrong?.field === 'withheld'}
                hint={
                  wrong?.field === 'withheld'
                    ? wrong.text
                    : 'When a company client keeps part of your fee as tax and gives you a BIR Form 2307. Enter the full fee above, and what they kept here.'
                }
              >
                <FormInput
                  value={withheld}
                  onChangeText={(next) => {
                    setWithheld(next);
                    fixed('withheld');
                  }}
                  placeholder="0"
                  keyboardType="decimal-pad"
                  inputAccessoryViewButtonLabel={KEYBOARD_DONE}
                  lead={<Text className="text-muted-foreground text-control font-semibold">₱</Text>}
                  wrong={wrong?.field === 'withheld'}
                  accessibilityLabel="Tax withheld in pesos"
                />
              </FormField>
            </View>
          ) : null}

          <View onLayout={(e) => (fieldY.current.receipt = e.nativeEvent.layout.y)}>
            <FormField label="Receipt" optional wrong={!!receiptLine} hint={receiptLine}>
              <ReceiptField
                value={receipt}
                onChange={(next) => {
                  setReceipt(next);
                  // Its progress comes through here too, and changes nothing.
                  if (!receiptBusy(next)) fixed('receipt');
                }}
                disabled={saving}
              />
            </FormField>
          </View>

          <FormField label="Note" optional>
            <FormInput
              value={note}
              onChangeText={setNote}
              placeholder="Anything worth remembering…"
              multiline
              maxLength={1000}
            />
          </FormField>

          {canRepeat ? (
            <FormCard>
              <FormSwitchRow
                first
                icon={RepeatIcon}
                label="Repeat every month"
                hint={
                  repeat
                    ? `Added for you on ${repeatDay} of each month, ${income ? 'as due' : 'as paid'}`
                    : 'A subscription, your rent, a retainer'
                }
                value={repeat}
                onValueChange={(next) => {
                  setRepeat(next);
                  setOffline(null);
                }}
              />
            </FormCard>
          ) : repeats ? (
            <FormCard>
              <ListRow
                first
                icon={RepeatIcon}
                title="Repeats every month"
                note="Change the amount or stop it"
                onPress={() => router.push('/money/recurring')}
              />
            </FormCard>
          ) : null}

          {isEdit && existing?.booking?.cancelled ? (
            <FormHint>
              The booking this came from was cancelled. Keep it only if money actually moved — a reservation fee you
              kept, say. Otherwise delete it.
            </FormHint>
          ) : null}

          {isEdit ? <TextButton tone="danger" label="Delete entry" onPress={askDelete} /> : null}
        </KeyboardScroll>

        <FormFooter
          label={saving ? 'Saving…' : isEdit ? 'Save changes' : income ? 'Save income' : 'Save expense'}
          onPress={save}
          busy={saving}
          notice={
            offline ? (
              <FormNotice tone="error" icon={CloudOffIcon} title="No connection" body={offline} />
            ) : saveError ? (
              <FormSaveError error={saveError} title="Couldn’t save it" thing="entry" />
            ) : refused ? (
              <FormNotice
                tone="error"
                title="This couldn’t be saved"
                body={refusedReason(refused) ?? 'Check what’s filled in, then save it again.'}
              />
            ) : undefined
          }
        />
      </KeyboardFrame>
      {confirm.element}
    </InsetFrame>
  );
}
