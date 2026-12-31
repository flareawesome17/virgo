import { useRef, useState } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import DateTimePicker, { type DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { PencilIcon, Trash2Icon } from 'lucide-react-native';
import {
  dateOfIso,
  formatMoney,
  isoDay,
  minorToPesos,
  pesosToMinor,
  todayIso,
  type MoneySaving,
  type MoneySavingMove,
} from '@/src/api';
import { useTheme, useUpdateMoneySavingMove } from '@/src/hooks';
import { BottomSheet } from '@/components/BottomSheet';
import { Button } from '@/components/Button';
import { FormField, FormInput } from '@/components/Form';
import { AmountInput } from '@/components/money/AmountInput';
import { moneyDay } from '@/components/money/MoneyRow';
import { ListRow } from '@/components/ListRow';
import { SheetHeader } from '@/components/SheetHeader';
import { shortDate } from '@/src/lib/dates';
import { toastError } from '@/src/lib/toast';
import { PALETTES } from '@/theme';

/**
 * One line of a saving, tapped (board 384): put it right, or take it out. It
 * could only be deleted, by holding it, so a wrong amount meant losing the
 * line and typing it again.
 *
 * Editing is the second step of the same sheet, so nothing has to close
 * before the next thing opens. Deleting asks first, once this has gone.
 */
export function SavingLineSheet({
  saving,
  line,
  onClose,
  onDelete,
}: {
  saving: MoneySaving;
  line: MoneySavingMove | null;
  onClose: () => void;
  /** After the sheet has gone: the page asks before anything is deleted. */
  onDelete: (line: MoneySavingMove) => void;
}) {
  const [editing, setEditing] = useState(false);
  const deleting = useRef<MoneySavingMove | null>(null);
  const added = (line?.amountMinor ?? 0) > 0;
  const word = added ? 'Added' : 'Taken out';

  return (
    <BottomSheet
      visible={line !== null}
      onClose={onClose}
      onClosed={() => {
        setEditing(false);
        const gone = deleting.current;
        deleting.current = null;
        if (gone) onDelete(gone);
      }}
    >
      {!line ? null : editing ? (
        <EditLine saving={saving} line={line} onDone={onClose} />
      ) : (
        <View className="pb-3">
          <SheetHeader
            title={line.note ?? word}
            note={`${word} ${formatMoney(Math.abs(line.amountMinor))} · ${moneyDay(line.movedOn)}`}
          />
          <ListRow sheet icon={PencilIcon} title="Edit" onPress={() => setEditing(true)} />
          <ListRow
            sheet
            danger
            icon={Trash2Icon}
            title="Delete this line"
            onPress={() => {
              deleting.current = line;
              onClose();
            }}
          />
          <Button size="lg" tone="quiet" label="Cancel" onPress={onClose} className="mx-5 mt-2" />
        </View>
      )}
    </BottomSheet>
  );
}

function EditLine({ saving, line, onDone }: { saving: MoneySaving; line: MoneySavingMove; onDone: () => void }) {
  const update = useUpdateMoneySavingMove();
  const out = line.amountMinor < 0;
  const [amount, setAmount] = useState(() => minorToPesos(Math.abs(line.amountMinor)));
  const [note, setNote] = useState(line.note ?? '');
  const [day, setDay] = useState(line.movedOn);

  const minor = pesosToMinor(amount);
  const signed = minor === null ? null : out ? -minor : minor;
  // What it would hold with this line as it now reads.
  const left = signed === null ? null : saving.balanceMinor - line.amountMinor + signed;
  const short = left !== null && left < 0;
  const ready = !!minor && !short;

  const save = () => {
    if (!ready || signed === null || update.isPending) return;
    update.mutate(
      { id: saving.id, moveId: line.id, amountMinor: signed, note: note.trim() || null, movedOn: day },
      { onSuccess: onDone, onError: (error) => toastError('Couldn’t save it', error) },
    );
  };

  return (
    <View>
      <SheetHeader title="Edit this line" note={`${saving.name} holds ${formatMoney(saving.balanceMinor)} now.`} />
      <View className="px-5 pb-3 gap-4">
        <FormField
          label="Amount"
          wrong={short}
          hint={short ? (out ? 'That is more than it holds.' : 'Money taken out since then depends on it.') : undefined}
        >
          <AmountInput value={amount} onChangeText={setAmount} income={!out} wrong={short} />
        </FormField>
        <FormField label="What for" optional>
          <FormInput
            value={note}
            onChangeText={setNote}
            placeholder={out ? 'What it went on' : 'Where it came from'}
            maxLength={200}
            returnKeyType="done"
          />
        </FormField>
        <FormField label="Day">
          <DayField value={day} onChange={setDay} />
        </FormField>
        <Button size="lg" label="Save" onPress={save} disabled={!ready} busy={update.isPending && 'Saving…'} />
      </View>
    </View>
  );
}

/**
 * A day inside a sheet. The forms' own field opens its picker in a second
 * sheet on iOS, so here the wheel opens under the field instead, as "When did
 * they pay?" does.
 */
function DayField({ value, onChange }: { value: string; onChange: (day: string) => void }) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const [open, setOpen] = useState(false);
  const picked = (event: DateTimePickerEvent, selected?: Date) => {
    if (Platform.OS === 'android') setOpen(false);
    if (event.type !== 'dismissed' && selected) onChange(isoDay(selected));
  };
  return (
    <View>
      <Pressable
        onPress={() => setOpen((now) => !now)}
        accessibilityRole="button"
        accessibilityLabel={`Day, ${shortDate(value)}`}
        accessibilityState={{ expanded: open }}
        className="min-h-[52px] justify-center rounded-[14px] border border-input bg-card px-4 active:opacity-60"
      >
        <Text className="text-foreground text-control">{shortDate(value)}</Text>
      </Pressable>
      {open ? (
        <DateTimePicker
          value={dateOfIso(value)}
          mode="date"
          display={Platform.OS === 'ios' ? 'spinner' : 'default'}
          maximumDate={dateOfIso(todayIso())}
          onChange={picked}
          themeVariant={isDark ? 'dark' : 'light'}
          textColor={palette.foreground}
          accentColor={palette.primary}
        />
      ) : null}
    </View>
  );
}
