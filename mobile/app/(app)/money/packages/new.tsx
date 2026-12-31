import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { ToggleLeftIcon, ToggleRightIcon } from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import {
  ApiError,
  dateOfIso,
  formatMoney,
  isoDay,
  minorToPesos,
  pesosToMinor,
  todayIso,
} from '@/src/api';
import { useCreateMoneyPackage, useMoneyPackage, useUpdateMoneyPackage } from '@/src/hooks';
import { DateTimeField } from '@/components';
import { DetailFallback } from '@/components/DetailFallback';
import { usePlaceholderColor } from '@/components/Form';
import { FormHeader } from '@/components/FormHeader';
import { InsetFrame } from '@/components/InsetFrame';
import { KEYBOARD_DONE } from '@/src/lib/keyboard-done';
import { CARD_SHADOW, Label, FormSaveBar } from '@/components/money/FormBits';
import { useDiscardGuard } from '@/src/lib/discard-guard';
import { useKeyboardAwareScroll } from '@/src/lib/keyboard';
import { newClientId } from '@/src/lib/outbox';
import { alertError } from '@/src/lib/toast';

for (const Icon of [ToggleLeftIcon, ToggleRightIcon]) {
  cssInterop(Icon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
}

function MoneyInput({
  value,
  onChangeText,
  label,
  large,
  autoFocus,
  onFocus,
}: {
  value: string;
  onChangeText: (text: string) => void;
  label: string;
  large?: boolean;
  autoFocus?: boolean;
  onFocus?: () => void;
}) {
  const placeholder = usePlaceholderColor();
  return (
    <View className="bg-card rounded-2xl px-4 flex-row items-center gap-2" style={CARD_SHADOW}>
      <Text className={`font-bold text-muted-foreground ${large ? 'text-title' : 'text-control'}`}>₱</Text>
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder="0"
        placeholderTextColor={placeholder}
        keyboardType="decimal-pad"
        inputAccessoryViewButtonLabel={KEYBOARD_DONE}
        autoFocus={autoFocus}
        onFocus={onFocus}
        accessibilityLabel={label}
        className={`flex-1 min-w-0 text-foreground ${large ? 'text-display font-bold py-3' : 'text-control py-3.5'}`}
      />
    </View>
  );
}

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
  const { edit: editId } = useLocalSearchParams<{ edit?: string }>();
  const isEdit = Boolean(editId);
  const keyboard = useKeyboardAwareScroll();
  const placeholder = usePlaceholderColor();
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

  const pickEvent = (next: Date | null) => {
    setEventDate(next);
    if (!balanceTouched.current) setBalanceDue(next);
  };

  const leave = () => {
    allowLeave();
    router.back();
  };

  const failed = (err: unknown) =>
    alertError("Couldn't save it", err);

  const save = () => {
    if (saving) return;
    if (!title.trim()) {
      Alert.alert('Name the package', 'The job it is for — "Garcia–Lim wedding", say.');
      return;
    }
    if (!totalMinor) {
      Alert.alert('Enter the total', 'What the client agreed to pay, in pesos.');
      return;
    }
    const fields = {
      title: title.trim(),
      clientName: client.trim() || null,
      totalMinor,
      eventDate: eventDate ? isoDay(eventDate) : null,
      note: note.trim() || null,
    };
    if (isEdit && editId) {
      update.mutate({ id: editId, ...fields }, { onSuccess: leave, onError: failed });
      return;
    }
    if (depositMinor === null) {
      Alert.alert('Check the down payment', 'Type it in pesos, or leave it empty.');
      return;
    }
    if (depositMinor > totalMinor) {
      Alert.alert('Check the down payment', "It can't be more than the total.");
      return;
    }
    const depositDay = isoDay(depositDate);
    if (depositMinor > 0 && depositReceived && depositDay > todayIso()) {
      Alert.alert('That day is still ahead', 'Turn off Received — it is a down payment still to come, due that day.');
      return;
    }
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
        onError: failed,
      },
    );
  };

  if (isEdit && !existing) {
    return (
      <DetailFallback
        title="Edit package"
        what="this package"
        gone="It was deleted."
        error={error}
        failed={loadFailed}
        onRetry={() => void refetch()}
      />
    );
  }

  return (
    <InsetFrame>
      <FormHeader
        title={isEdit ? 'Edit package' : 'New package'}
        action={{ label: 'Save', onPress: save, busy: saving }}
      />
      <View className="flex-1">
        <ScrollView
          className="flex-1"
          ref={keyboard.scrollRef}
          onScroll={keyboard.onScroll}
          scrollEventThrottle={keyboard.scrollEventThrottle}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingBottom: 32 + keyboard.room }}
        >
          <View className="px-5 mt-5">
            <Label>Job</Label>
            <TextInput
              onFocus={keyboard.onFocus}
              value={title}
              onChangeText={setTitle}
              placeholder="e.g. Garcia–Lim wedding"
              placeholderTextColor={placeholder}
              maxLength={120}
              autoFocus={!isEdit}
              className="bg-card rounded-2xl px-4 py-3.5 text-foreground text-control"
              style={CARD_SHADOW}
            />
          </View>

          <View className="px-5 mt-4">
            <Label optional>Client</Label>
            <TextInput
              onFocus={keyboard.onFocus}
              value={client}
              onChangeText={setClient}
              placeholder="Who is paying"
              placeholderTextColor={placeholder}
              maxLength={120}
              className="bg-card rounded-2xl px-4 py-3.5 text-foreground text-control"
              style={CARD_SHADOW}
            />
          </View>

          <View className="px-5 mt-4">
            <Label>Total</Label>
            <MoneyInput value={total} onChangeText={setTotal} label="Total in pesos" large onFocus={keyboard.onFocus} />
          </View>

          <View className="px-5 mt-4 flex-row gap-3">
            <DateTimeField
              label="Event date"
              mode="date"
              value={eventDate}
              onChange={pickEvent}
              emptyLabel="Not set"
              clearable
            />
          </View>

          {!isEdit ? (
            <>
              <View className="px-5 mt-7">
                <Text className="text-foreground text-body font-bold">Payment plan</Text>
                <Text className="text-muted-foreground text-meta mt-0.5 leading-[18px]">
                  The down payment or reservation fee, and when the rest is due. You can add or
                  change payments later.
                </Text>
              </View>

              <View className="px-5 mt-4">
                <Label optional>Down payment</Label>
                <MoneyInput value={deposit} onChangeText={setDeposit} label="Down payment in pesos" onFocus={keyboard.onFocus} />
              </View>

              {depositMinor ? (
                <>
                  <View className="px-5 mt-3">
                    <Pressable
                      onPress={() => setDepositReceived((v) => !v)}
                      accessibilityRole="switch"
                      accessibilityState={{ checked: depositReceived }}
                      className="bg-card rounded-2xl px-4 py-3.5 flex-row items-center gap-3 active:scale-[0.97]"
                      style={CARD_SHADOW}
                    >
                      <View className="flex-1">
                        <Text className="text-foreground text-body font-semibold">Received</Text>
                        <Text className="text-muted-foreground text-meta mt-0.5">
                          {depositReceived ? 'The down payment is in' : 'Still to come — due on the date below'}
                        </Text>
                      </View>
                      {depositReceived ? (
                        <ToggleRightIcon size={26} className="text-primary" />
                      ) : (
                        <ToggleLeftIcon size={26} className="text-muted-foreground" />
                      )}
                    </Pressable>
                  </View>
                  <View className="px-5 mt-3 flex-row gap-3">
                    <DateTimeField
                      label={depositReceived ? 'Received on' : 'Due'}
                      mode="date"
                      value={depositDate}
                      onChange={(next) => next && setDepositDate(next)}
                    />
                  </View>
                </>
              ) : null}

              <View className="px-5 mt-4 flex-row gap-3">
                <DateTimeField
                  label={rest !== null && rest > 0 ? `Balance of ${formatMoney(rest)} due` : 'Balance due'}
                  mode="date"
                  value={balanceDue}
                  onChange={(next) => {
                    balanceTouched.current = true;
                    setBalanceDue(next);
                  }}
                  emptyLabel="Not decided yet"
                  clearable
                />
              </View>
            </>
          ) : null}

          <View className="px-5 mt-5">
            <Label optional>Note</Label>
            <TextInput
              onFocus={keyboard.onFocus}
              value={note}
              onChangeText={setNote}
              placeholder="What the package covers…"
              placeholderTextColor={placeholder}
              multiline
              numberOfLines={3}
              maxLength={1000}
              textAlignVertical="top"
              className="bg-card rounded-2xl px-4 py-3.5 text-foreground text-control"
              style={{ ...CARD_SHADOW, minHeight: 72 }}
            />
          </View>
        </ScrollView>

        <FormSaveBar
          label={saving ? 'Saving…' : isEdit ? 'Save changes' : 'Create package'}
          onPress={save}
          busy={saving}
        />
      </View>
    </InsetFrame>
  );
}
