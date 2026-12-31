import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import {
  SAVING_ICONS,
  isoDay,
  minorToPesos,
  pesosToMinor,
  type SavingIcon,
} from '@/src/api';
import {
  useCreateMoneySaving,
  useDeleteMoneySaving,
  useMoneySaving,
  useTheme,
  useUpdateMoneySaving,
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
  FormInput,
  FormSaveError,
} from '@/components/Form';
import { FormHeader } from '@/components/FormHeader';
import { InsetFrame } from '@/components/InsetFrame';
import { KeyboardFrame, KeyboardScroll } from '@/components/KeyboardForm';
import { goBackOr } from '@/components/ScreenHeader';
import { SAVING_STARTS, savingGlyph } from '@/components/money/SavingBits';
import { useDiscardGuard } from '@/src/lib/discard-guard';
import { KEYBOARD_DONE } from '@/src/lib/keyboard-done';
import { PAGE_MARGIN, SECTION_GAP } from '@/src/lib/layout';
import { useHoldUpdates } from '@/src/lib/ota-updates';
import { PALETTES } from '@/theme';

/** Where the form closes to when nothing is behind it. */
const SAVINGS = '/money?tab=savings';

const ICON_NAMES: Record<SavingIcon, string> = {
  gear: 'Gear',
  tax: 'Tax',
  safety: 'Safety net',
  slow: 'Slow months',
  trip: 'A trip',
  home: 'Home',
  family: 'Family',
  other: 'Something else',
};

/** "2027-03-31" as a local date, without passing through UTC. */
function dateOf(day: string): Date {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d);
}

const Peso = () => <Text className="text-muted-foreground text-control font-semibold">₱</Text>;

/**
 * A new saving, or one being changed (`?edit=<id>`).
 *
 * Only the name is asked for. A goal, a date and where the money is kept each
 * make the saving say more, and each can be left for later.
 */
export default function SavingFormScreen() {
  // A form half filled is not restarted under: see useHoldUpdates.
  useHoldUpdates();
  const { edit } = useLocalSearchParams<{ edit?: string }>();
  const isEdit = !!edit;
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const confirm = useConfirm();
  const { saving: existing, error: existingError, loadFailed, refetch } = useMoneySaving(edit);
  const create = useCreateMoneySaving();
  const update = useUpdateMoneySaving();
  const remove = useDeleteMoneySaving();

  const [name, setName] = useState('');
  const [icon, setIcon] = useState<SavingIcon>('other');
  const [goal, setGoal] = useState('');
  const [by, setBy] = useState<Date | null>(null);
  const [keptIn, setKeptIn] = useState('');
  const [starting, setStarting] = useState('');
  const [loaded, setLoaded] = useState(!isEdit);
  // Why the last save failed, said above the button rather than in an alert.
  const [saveError, setSaveError] = useState<unknown>(null);

  useEffect(() => {
    if (!existing || loaded) return;
    setName(existing.name);
    setIcon(existing.icon);
    setGoal(existing.goalMinor ? minorToPesos(existing.goalMinor) : '');
    setBy(existing.targetDate ? dateOf(existing.targetDate) : null);
    setKeptIn(existing.keptIn ?? '');
    setLoaded(true);
  }, [existing, loaded]);

  const { allowLeave } = useDiscardGuard({ name, icon, goal, by: by?.getTime() ?? null, keptIn, starting }, loaded);
  const leave = () => {
    allowLeave();
    goBackOr(SAVINGS);
  };

  const goalMinor = goal.trim() ? pesosToMinor(goal) : null;
  const startingMinor = starting.trim() ? pesosToMinor(starting) : null;
  const goalWrong = goal.trim().length > 0 && goalMinor === null;
  const startingWrong = starting.trim().length > 0 && startingMinor === null;
  const busy = create.isPending || update.isPending;
  const canSave = loaded && name.trim().length > 0 && !goalWrong && !startingWrong;
  // Said under the button while it waits.
  const stillNeeds = !name.trim()
    ? 'Still needs a name.'
    : goalWrong
      ? 'Check how much you need.'
      : startingWrong
        ? 'Check how much you already have.'
        : undefined;

  const save = () => {
    if (!canSave || busy) return;
    setSaveError(null);
    const fields = {
      name: name.trim(),
      icon,
      goalMinor,
      targetDate: by ? isoDay(by) : null,
      keptIn: keptIn.trim() || null,
    };
    if (isEdit && edit) {
      update.mutate(
        { id: edit, ...fields },
        { onSuccess: leave, onError: (error) => setSaveError(error) },
      );
      return;
    }
    create.mutate(
      { ...fields, ...(startingMinor ? { startingMinor } : {}) },
      {
        onSuccess: (saving) => {
          allowLeave();
          router.replace(`/money/savings/${saving.id}`);
        },
        onError: (error) => setSaveError(error),
      },
    );
  };

  const askDelete = () =>
    confirm.ask({
      title: 'Delete this saving?',
      message: 'The saving and its history go. Your money is wherever you keep it: Virgo never held it.',
      onConfirm: () => remove.mutateAsync(edit as string),
      onDone: () => {
        allowLeave();
        // Past the saving's own screen, which has nothing to show now.
        router.dismissTo(SAVINGS);
      },
    });

  // Until it is there: the form was empty, with a Save that stayed grey.
  // Once filled it stays, whatever happens to the saving behind it.
  if (isEdit && !existing && !loaded) {
    return (
      <DetailFallback
        form
        title="Edit saving"
        what="this saving"
        gone="It was deleted."
        fallback={SAVINGS}
        error={existingError}
        failed={loadFailed}
        onRetry={() => void refetch()}
      />
    );
  }

  return (
    <InsetFrame edges={['top']}>
      <FormHeader title={isEdit ? 'Edit saving' : 'New saving'} onClose={() => goBackOr(SAVINGS)} />
      <KeyboardFrame>
        <KeyboardScroll
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          className="flex-1"
          contentContainerStyle={{ padding: PAGE_MARGIN, paddingBottom: 32, gap: SECTION_GAP }}
        >
          <FormField label="What is it for?">
            <FormInput
              value={name}
              onChangeText={setName}
              placeholder="New lens, 70–200"
              maxLength={80}
              autoFocus={!isEdit}
              returnKeyType="done"
            />
            {!isEdit ? (
              // The usual ones, a tap each: the name and its picture together.
              <ChoiceChips>
                {SAVING_STARTS.map((start) => (
                  <ChoiceChip
                    key={start.label}
                    label={start.label}
                    selected={name === start.label}
                    onPress={() => {
                      setName(start.label);
                      setIcon(start.icon);
                    }}
                  />
                ))}
              </ChoiceChips>
            ) : null}
          </FormField>

          <FormField label="Picture">
            <View className="flex-row flex-wrap gap-2" accessibilityRole="radiogroup">
              {SAVING_ICONS.map((value) => {
                const Glyph = savingGlyph(value);
                const on = icon === value;
                return (
                  <Pressable
                    key={value}
                    onPress={() => setIcon(value)}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: on }}
                    accessibilityLabel={ICON_NAMES[value]}
                    className={`w-[44px] h-[44px] rounded-[14px] items-center justify-center active:opacity-60 ${
                      on ? 'bg-foreground' : 'bg-muted'
                    }`}
                  >
                    <Glyph size={20} color={on ? palette.background : palette.foreground} />
                  </Pressable>
                );
              })}
            </View>
          </FormField>

          <FormField
            label="How much do you need?"
            optional
            wrong={goalWrong}
            hint={goalWrong ? 'Enter an amount in pesos, like 85000.' : 'Leave it empty to keep a running total.'}
          >
            <FormInput
              value={goal}
              onChangeText={setGoal}
              placeholder="0"
              keyboardType="decimal-pad"
              inputAccessoryViewButtonLabel={KEYBOARD_DONE}
              lead={<Peso />}
              wrong={goalWrong}
              accessibilityLabel="Goal in pesos"
            />
          </FormField>

          <FormCard>
            <DateTimeField
              row
              first
              label="By when"
              mode="date"
              value={by}
              onChange={setBy}
              minimumDate={new Date()}
              emptyLabel="No date"
              clearable
            />
          </FormCard>

          <FormField label="Where you keep it" optional hint="GCash, a bank, an envelope. Only a note for you.">
            <FormInput value={keptIn} onChangeText={setKeptIn} placeholder="GCash" maxLength={60} returnKeyType="done" />
          </FormField>

          {!isEdit ? (
            <FormField
              label="Already have some?"
              optional
              wrong={startingWrong}
              hint={startingWrong ? 'Enter an amount in pesos, like 5000.' : undefined}
            >
              <FormInput
                value={starting}
                onChangeText={setStarting}
                placeholder="0"
                keyboardType="decimal-pad"
                inputAccessoryViewButtonLabel={KEYBOARD_DONE}
                lead={<Peso />}
                wrong={startingWrong}
                accessibilityLabel="Already put aside, in pesos"
              />
            </FormField>
          ) : (
            <TextButton tone="danger" label="Delete saving" onPress={askDelete} />
          )}
        </KeyboardScroll>

        <FormFooter
          label={busy ? 'Saving…' : isEdit ? 'Save changes' : 'Create saving'}
          onPress={save}
          disabled={!canSave}
          note={stillNeeds}
          busy={busy}
          notice={
            saveError ? (
              <FormSaveError
                error={saveError}
                title={isEdit ? 'Couldn’t save it' : 'Couldn’t create it'}
                thing="saving"
              />
            ) : undefined
          }
        />
      </KeyboardFrame>
      {confirm.element}
    </InsetFrame>
  );
}
