import { useRef, useState } from 'react';
import { Platform, View } from 'react-native';
import DateTimePicker, { type DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { dateOfIso, formatMoney, isoDay, todayIso, type MoneyEntry } from '@/src/api';
import { useTheme, useUpdateMoneyEntry } from '@/src/hooks';
import { BottomSheet } from '@/components/BottomSheet';
import { Button } from '@/components/Button';
import { nameOf, netOf } from '@/components/money/MoneyRow';
import { PickRow } from '@/components/PickRow';
import { SheetHeader } from '@/components/SheetHeader';
import { shortDate } from '@/src/lib/dates';
import { setAsidePrompt } from '@/src/lib/set-aside-prompt';
import { toast, toastError } from '@/src/lib/toast';
import { PALETTES } from '@/theme';

/**
 * "Mark paid", the one way (board 382): which day, with today picked, then a
 * line with Undo wherever you are.
 *
 * Owed asked the day and could be undone; Home, a booking, a package and Show
 * QR marked it today, each in its own way, and three of them for good.
 *
 * Put `element` on the screen, not in the row: the row leaves its list the
 * moment the payment is in. Promises rather than mutate's callbacks for the
 * same reason, since a component that has gone is never told its save failed.
 */
export function useMarkPaid({
  onMarked,
  offerSetAside = false,
}: {
  /** Once it is marked and the sheet has gone, before the server has answered. */
  onMarked?: () => void;
  /** Ask, once it is saved, whether some of it should be put aside. */
  offerSetAside?: boolean;
} = {}) {
  const update = useUpdateMoneyEntry();
  const [asking, setAsking] = useState<MoneyEntry | null>(null);
  const marked = useRef(false);
  // Undone from the toast: the late answer to one of these offers no set-aside.
  const undone = useRef(new Set<string>());

  const mark = (entry: MoneyEntry, day: string) => {
    undone.current.delete(entry.id);
    const saved = update.mutateAsync({ id: entry.id, paidOn: day }).then(
      () => {
        // Money that has just arrived is the moment to put some aside.
        if (offerSetAside && entry.kind === 'income' && !undone.current.has(entry.id)) {
          setAsidePrompt.offer({ amountMinor: netOf(entry), from: entry.counterparty ?? null });
        }
        return true;
      },
      (error: unknown) => {
        toastError('Couldn’t mark it paid', error, () => mark(entry, day));
        return false;
      },
    );
    toast({
      text: `${nameOf(entry)} marked paid`,
      action: {
        label: 'Undo',
        onPress: async () => {
          undone.current.add(entry.id);
          if (offerSetAside) setAsidePrompt.clear();
          // After the save it undoes, or the two could land the wrong way round.
          if (!(await saved)) return;
          await update
            .mutateAsync({ id: entry.id, paidOn: null })
            .catch((error: unknown) => toastError('Couldn’t undo that', error));
        },
      },
    });
  };

  return {
    /** Asks which day, then marks it. */
    markPaid: setAsking,
    element: (
      <PaidWhenSheet
        entry={asking}
        onClose={() => setAsking(null)}
        onConfirm={(entry, day) => {
          setAsking(null);
          marked.current = true;
          mark(entry, day);
        }}
        onClosed={() => {
          if (marked.current) onMarked?.();
          marked.current = false;
        }}
      />
    ),
  };
}

/** The day before `day`, both YYYY-MM-DD. */
function dayBefore(day: string): string {
  const date = dateOfIso(day);
  date.setDate(date.getDate() - 1);
  return isoDay(date);
}

/**
 * "When did Ana pay?" (board 303). Paid used to mark a client paid today,
 * even when they paid last week, with no way back. Today is picked, so one
 * tap and Mark still does it; Another day… opens the date picker the forms
 * use. Nothing later than today: a payment that has not happened is not paid.
 */
function PaidWhenSheet({
  entry,
  onClose,
  onClosed,
  onConfirm,
}: {
  entry: MoneyEntry | null;
  onClose: () => void;
  onClosed: () => void;
  onConfirm: (entry: MoneyEntry, day: string) => void;
}) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const today = todayIso();
  const yesterday = dayBefore(today);
  const [choice, setChoice] = useState<'today' | 'yesterday' | 'other'>('today');
  const [other, setOther] = useState<string | null>(null);
  const [androidPicker, setAndroidPicker] = useState(false);
  // Fresh for each payment asked about: reset as it opens on a new one.
  const [askedFor, setAskedFor] = useState<string | null>(null);
  if (entry && entry.id !== askedFor) {
    setAskedFor(entry.id);
    setChoice('today');
    setOther(null);
    setAndroidPicker(false);
  } else if (!entry && askedFor !== null) {
    setAskedFor(null);
  }

  const day = choice === 'today' ? today : choice === 'yesterday' ? yesterday : other;
  const name = entry ? nameOf(entry) : '';
  const income = entry?.kind === 'income';

  const pickOther = () => {
    setChoice('other');
    if (Platform.OS === 'android') setAndroidPicker(true);
    // iOS shows the wheel in the sheet, and the wheel only reports a change
    // once it moves: what it opens on is the answer until then.
    else if (!other) setOther(dayBefore(yesterday));
  };

  const picked = (event: DateTimePickerEvent, selected?: Date) => {
    if (Platform.OS === 'android') {
      setAndroidPicker(false);
      if (event.type === 'set' && selected) setOther(isoDay(selected));
      else if (!other) setChoice('today');
      return;
    }
    if (selected) setOther(isoDay(selected));
  };

  return (
    <BottomSheet visible={entry !== null} onClose={onClose} onClosed={onClosed}>
      <SheetHeader title={income ? `When did ${name} pay?` : `When did you pay ${name}?`} />
      <View className="px-5 pb-3 gap-4">
        <View accessibilityRole="radiogroup">
          <PickRow
            bare
            title="Today"
            note={shortDate(today)}
            on={choice === 'today'}
            onPress={() => setChoice('today')}
          />
          <PickRow
            bare
            title="Yesterday"
            note={shortDate(yesterday)}
            on={choice === 'yesterday'}
            onPress={() => setChoice('yesterday')}
          />
          <PickRow
            bare
            title="Another day…"
            note={choice === 'other' && other ? shortDate(other) : undefined}
            on={choice === 'other'}
            onPress={pickOther}
          />
        </View>
        {Platform.OS === 'ios' && choice === 'other' && other ? (
          <DateTimePicker
            value={dateOfIso(other)}
            mode="date"
            display="spinner"
            maximumDate={dateOfIso(today)}
            onChange={picked}
            themeVariant={isDark ? 'dark' : 'light'}
            textColor={palette.foreground}
            accentColor={palette.primary}
          />
        ) : null}
        {androidPicker ? (
          <DateTimePicker
            value={dateOfIso(other ?? yesterday)}
            mode="date"
            display="default"
            maximumDate={dateOfIso(today)}
            onChange={picked}
          />
        ) : null}
        <Button
          size="lg"
          label={day && entry ? `Mark ${formatMoney(netOf(entry))} paid` : 'Choose the day'}
          disabled={!day}
          onPress={() => entry && day && onConfirm(entry, day)}
        />
      </View>
    </BottomSheet>
  );
}
