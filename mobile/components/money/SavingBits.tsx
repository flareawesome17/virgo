import { useEffect, useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import {
  CameraIcon,
  CheckIcon,
  HeartIcon,
  HouseIcon,
  PiggyBankIcon,
  PlaneIcon,
  ReceiptTextIcon,
  ShieldIcon,
  UmbrellaIcon,
  type LucideIcon,
} from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import {
  formatMoney,
  minorToPesos,
  pesosToMinor,
  type MoneySaving,
  type SavingIcon,
} from '@/src/api';
import { useMoveMoneySaving } from '@/src/hooks';
import { BottomSheet } from '@/components/BottomSheet';
import { Button, TextButton } from '@/components/Button';
import { ChoiceChip, FormCard, FormField, FormHint, FormInput } from '@/components/Form';
import { AmountInput } from '@/components/money/AmountInput';
import { PickRow } from '@/components/PickRow';
import { SheetHeader } from '@/components/SheetHeader';
import { serverWords } from '@/src/lib/say-error';
import { toast, toastError } from '@/src/lib/toast';

for (const Icon of [
  CameraIcon, CheckIcon, HeartIcon, HouseIcon, PiggyBankIcon, PlaneIcon, ReceiptTextIcon, ShieldIcon, UmbrellaIcon,
]) {
  cssInterop(Icon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
}

/** The server keeps a word for a saving's picture; this is the picture. */
const GLYPHS: Record<SavingIcon, LucideIcon> = {
  gear: CameraIcon,
  tax: ReceiptTextIcon,
  safety: ShieldIcon,
  slow: UmbrellaIcon,
  trip: PlaneIcon,
  home: HouseIcon,
  family: HeartIcon,
  other: PiggyBankIcon,
};

export function savingGlyph(icon: SavingIcon): LucideIcon {
  return GLYPHS[icon] ?? PiggyBankIcon;
}

/** What a saving is usually for, to start one from: a name and its picture. */
export const SAVING_STARTS: { label: string; icon: SavingIcon }[] = [
  { label: 'New gear', icon: 'gear' },
  { label: 'Tax fund', icon: 'tax' },
  { label: 'Emergency fund', icon: 'safety' },
  { label: 'Slow months', icon: 'slow' },
  { label: 'A trip', icon: 'trip' },
];

/** A saving's picture on the neutral tile every row has; green and ticked once its goal is met. */
export function SavingTile({ saving, size = 40 }: { saving: Pick<MoneySaving, 'icon' | 'balanceMinor' | 'goalMinor'>; size?: number }) {
  const met = !!saving.goalMinor && saving.balanceMinor >= saving.goalMinor;
  const Glyph = met ? CheckIcon : savingGlyph(saving.icon);
  return (
    <View
      style={{ width: size, height: size, borderRadius: Math.round(size * 0.3) }}
      className={`items-center justify-center ${met ? 'bg-success/10' : 'bg-muted'}`}
    >
      <Glyph size={Math.round(size * 0.46)} className={met ? 'text-success' : 'text-foreground'} strokeWidth={met ? 2.6 : 2} />
    </View>
  );
}

/** The bar under a saving: how far along it is. Green once it is there. */
export function SavingBar({ progress, height = 6 }: { progress: number; height?: number }) {
  return (
    <View style={{ height }} className="rounded-full bg-muted overflow-hidden">
      <View
        className={`h-full rounded-full ${progress >= 1 ? 'bg-success' : 'bg-secondary-foreground'}`}
        style={{ width: `${Math.round(Math.min(Math.max(progress, 0), 1) * 100)}%` }}
      />
    </View>
  );
}

/**
 * Putting money into a saving, or taking it out.
 *
 * One sheet for both: the same two things are asked, how much and what for,
 * and only the word on the button changes.
 */
export function SavingMoveSheet({
  saving,
  direction,
  onClose,
  onMoved,
}: {
  saving: MoneySaving;
  /** Null is closed. */
  direction: 'in' | 'out' | null;
  onClose: () => void;
  /** After the money has moved; `out` is what was taken, to be recorded elsewhere. */
  onMoved?: (direction: 'in' | 'out', amountMinor: number, note: string | null) => void;
}) {
  const move = useMoveMoneySaving();
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  useEffect(() => {
    if (direction !== null) {
      setAmount('');
      setNote('');
    }
  }, [direction]);

  const minor = pesosToMinor(amount);
  const out = direction === 'out';
  const tooMuch = out && minor !== null && minor > saving.balanceMinor;
  const ready = minor !== null && minor > 0 && !tooMuch;

  const submit = () => {
    if (!ready || minor === null || direction === null || move.isPending) return;
    const text = note.trim() || null;
    move.mutate(
      { id: saving.id, amountMinor: out ? -minor : minor, note: text },
      {
        onSuccess: () => {
          onClose();
          onMoved?.(direction, minor, text);
        },
        onError: (error) => toastError(out ? 'Couldn’t take it out' : 'Couldn’t add it', error),
      },
    );
  };

  return (
    <BottomSheet visible={direction !== null} onClose={onClose}>
      {/* The name wraps: on one line, a long one cut off the balance. */}
      <SheetHeader
        title={out ? 'Take money out' : 'Add money'}
        note={`${saving.name} holds ${formatMoney(saving.balanceMinor)}`}
      />
      <View className="px-5 pb-3 gap-4">
        <View className="gap-2">
          <AmountInput value={amount} onChangeText={setAmount} autoFocus wrong={tooMuch} />
          {tooMuch ? (
            <FormHint wrong field="Amount">
              That is more than it holds.
            </FormHint>
          ) : null}
        </View>
        <FormInput
          value={note}
          onChangeText={setNote}
          placeholder={out ? 'What it went on, if you like' : 'Where it came from, if you like'}
          accessibilityLabel="Note"
          maxLength={200}
          returnKeyType="done"
        />
        <Button
          size="lg"
          label={
            minor && ready
              ? `${out ? 'Take out' : 'Add'} ${formatMoney(minor)}`
              : out
                ? 'Take out'
                : 'Add money'
          }
          onPress={submit}
          disabled={!ready}
          busy={move.isPending && 'Saving…'}
        />
      </View>
    </BottomSheet>
  );
}

const SHARES = [10, 20, 30] as const;

/**
 * "Set some of it aside?", asked once a payment has been recorded.
 *
 * A share of what just came in, into the savings that are ticked, split
 * evenly in whole pesos with the odd centavos to the first. It is a question,
 * not a rule: "Not this time" is as good an answer, and nothing is put aside
 * that was not chosen here.
 */
export function SetAsideSheet({
  offer,
  savings,
  onClose,
}: {
  /** The payment being asked about; null is closed. */
  offer: { amountMinor: number; from: string | null } | null;
  savings: MoneySaving[];
  onClose: () => void;
}) {
  const move = useMoveMoneySaving();
  const [share, setShare] = useState<(typeof SHARES)[number]>(20);
  // Which savings it goes into. The tax fund first, when there is one: tax on
  // what was just earned is the one thing that is certainly owed.
  const [chosen, setChosen] = useState<string[]>([]);
  const offered = offer?.amountMinor ?? 0;
  useEffect(() => {
    if (!offer) return;
    const tax = savings.find((saving) => saving.icon === 'tax');
    setChosen(tax ? [tax.id] : savings.slice(0, 1).map((saving) => saving.id));
    setShare(20);
    // Only as it opens: the list refetching must not undo what was ticked.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offer]);

  // In whole pesos, so nobody is asked to move ₱4,499.50.
  const total = Math.floor((offered * share) / 100 / 100) * 100;
  const parts = useMemo(() => {
    const into = savings.filter((saving) => chosen.includes(saving.id));
    if (into.length === 0 || total <= 0) return [];
    const each = Math.floor(total / into.length / 100) * 100;
    return into.map((saving, at) => ({
      saving,
      amountMinor: at === 0 ? total - each * (into.length - 1) : each,
    }));
  }, [savings, chosen, total]);
  const [busy, setBusy] = useState(false);
  const ready = parts.length > 0 && parts.every((part) => part.amountMinor > 0) && !busy;

  const confirm = async () => {
    if (!ready) return;
    setBusy(true);
    const note = offer?.from ? `From ${offer.from}` : 'From a payment';
    let failed: unknown = null;
    // One after another: each is its own small write, and a failure part-way
    // leaves the ones before it done, which is said below.
    let done = 0;
    for (const part of parts) {
      try {
        await move.mutateAsync({ id: part.saving.id, amountMinor: part.amountMinor, note });
        done += 1;
      } catch (error) {
        failed = error;
        break;
      }
    }
    setBusy(false);
    onClose();
    if (!failed) return;
    if (done === 0) {
      toastError('Couldn’t set it aside', failed);
      return;
    }
    // Not the usual line, which ends "Nothing was changed": some of it was.
    const why = serverWords(failed);
    toast({
      text: `Some of it was set aside: ${done} of ${parts.length} went through.${why ? ` ${why}` : ''}`,
      icon: 'failed',
    });
  };

  return (
    <BottomSheet visible={offer !== null} onClose={onClose}>
      <SheetHeader
        title="Set some of it aside?"
        note={`You just recorded ${formatMoney(offered)}${offer?.from ? ` from ${offer.from}` : ''}.`}
      />
      <View className="px-5 pb-3 gap-4">
        <View className="flex-row items-center justify-between gap-3">
          <Text
            className="text-foreground text-display font-bold tracking-tight"
            style={{ fontVariant: ['tabular-nums'] }}
            accessibilityLiveRegion="polite"
          >
            {formatMoney(total)}
          </Text>
          <View className="flex-row gap-2" accessibilityRole="radiogroup">
            {SHARES.map((value) => (
              <ChoiceChip key={value} label={`${value}%`} selected={share === value} onPress={() => setShare(value)} />
            ))}
          </View>
        </View>

        <FormField label="Into">
          <FormCard>
            {savings.map((saving, at) => {
              const on = chosen.includes(saving.id);
              const part = parts.find((p) => p.saving.id === saving.id);
              return (
                <PickRow
                  key={saving.id}
                  many
                  first={at === 0}
                  title={saving.name}
                  value={part ? formatMoney(part.amountMinor) : undefined}
                  on={on}
                  locked={busy}
                  onPress={() =>
                    setChosen((current) => (on ? current.filter((id) => id !== saving.id) : [...current, saving.id]))
                  }
                />
              );
            })}
          </FormCard>
        </FormField>

        <View className="gap-1">
          <Button
            size="lg"
            label={ready ? `Set aside ${formatMoney(total)}` : 'Choose where it goes'}
            onPress={() => void confirm()}
            disabled={!ready}
            busy={busy && 'Setting it aside…'}
          />
          <TextButton tone="quiet" label="Not this time" onPress={onClose} />
        </View>
      </View>
    </BottomSheet>
  );
}

/** Pesos as typed into a field, from centavos; empty for nothing. */
export function pesosField(minor: number | null | undefined): string {
  return minor ? minorToPesos(minor) : '';
}
