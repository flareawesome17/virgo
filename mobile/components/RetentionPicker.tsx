import { useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { KEYBOARD_DONE } from '@/src/lib/keyboard-done';
import { IconButton } from '@/components/Button';
import { ChoiceChip, ChoiceChips, FormCard, FormHint, FormInput } from '@/components/Form';
import { PickMark } from '@/components/PickMark';
import { ChevronLeftIcon, ChevronRightIcon, MinusIcon, PlusIcon } from 'lucide-react-native';
import {
  addDaysToKey,
  daysBetweenKeys,
  MAX_RETENTION_DAYS,
  RETENTION_DAY_PRESETS,
  retentionDateLabel,
  retentionDaysLabel,
  retentionReady,
  todayDateKey,
  type Retention,
} from '@/src/api';
import { DAYS, getMonthWeeks, MONTHS } from '@/src/lib/calendar';

export { retentionReady };

/** The same day `months` later, or the month's last day when it has fewer. */
function monthsLater(key: string, months: number): string {
  const [y, m, d] = key.split('-').map(Number);
  const last = new Date(Date.UTC(y, m - 1 + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + months, Math.min(d, last))).toISOString().slice(0, 10);
}

const QUICK_DATES = [
  { label: '1 month', months: 1 },
  { label: '3 months', months: 3 },
  { label: '6 months', months: 6 },
  { label: '1 year', months: 12 },
];

/**
 * How long an album keeps its files: until deleted, a window after each
 * upload, or until a date picked on a calendar.
 *
 * It offered 7 or 30 days and a "Custom" that was eight more fixed choices —
 * no number of your own, no date, and Custom with nothing tapped quietly saved
 * "no expiration". A photographer whose contract says "until 31 March" had no
 * way to say so.
 */
export function RetentionPicker({
  value,
  onChange,
}: {
  value: Retention;
  onChange: (next: Retention) => void;
}) {
  const today = todayDateKey();

  return (
    <View className="gap-4">
      <FormCard>
        <Choice
          first
          checked={value.mode === 'forever'}
          title="Until I delete them"
          detail="Nothing is removed on its own."
          onPress={() => onChange({ mode: 'forever' })}
        />
        <Choice
          checked={value.mode === 'days'}
          title="For a set time after each upload"
          detail="Each file goes that long after it was added."
          onPress={() => value.mode !== 'days' && onChange({ mode: 'days', days: 30 })}
        />
        <Choice
          checked={value.mode === 'until'}
          title="Until a date"
          detail="Everything is kept through the day you pick, then removed."
          onPress={() => value.mode !== 'until' && onChange({ mode: 'until', date: '' })}
        />
      </FormCard>

      {value.mode === 'days' && <DaysField days={value.days} onChange={(days) => onChange({ mode: 'days', days })} />}
      {value.mode === 'until' && (
        <DateField today={today} date={value.date} onChange={(date) => onChange({ mode: 'until', date })} />
      )}
    </View>
  );
}

function Choice({
  checked,
  title,
  detail,
  first,
  onPress,
}: {
  checked: boolean;
  title: string;
  detail: string;
  /** The first row of a card has no line above it. */
  first?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ checked }}
      accessibilityLabel={`${title}. ${detail}`}
      className={`min-h-[52px] flex-row items-center gap-3 px-4 py-2.5 active:opacity-60 ${
        first ? '' : 'border-t border-border/40'
      }`}
    >
      <View className="flex-1 min-w-0">
        <Text className="text-foreground text-body font-semibold">{title}</Text>
        <Text className="text-muted-foreground text-meta">{detail}</Text>
      </View>
      <PickMark on={checked} />
    </Pressable>
  );
}

/** A window in days: the usual ones, or any number up to ten years. */
function DaysField({ days, onChange }: { days: number; onChange: (days: number) => void }) {
  const preset = (RETENTION_DAY_PRESETS as readonly number[]).includes(days);
  const [typing, setTyping] = useState(!preset);
  const [text, setText] = useState(String(days));
  const problem =
    !Number.isInteger(days) || days < 1
      ? 'At least 1 day.'
      : days > MAX_RETENTION_DAYS
        ? 'At most 3,650 days (ten years).'
        : null;

  const set = (next: number) => {
    const clamped = Math.max(1, Math.min(MAX_RETENTION_DAYS, next));
    setText(String(clamped));
    onChange(clamped);
  };

  return (
    <FormCard>
      <View className="p-4 gap-3">
        <ChoiceChips>
          {RETENTION_DAY_PRESETS.map((d) => (
            <ChoiceChip
              key={d}
              label={retentionDaysLabel(d)}
              selected={!typing && days === d}
              onPress={() => {
                setTyping(false);
                set(d);
              }}
            />
          ))}
          <ChoiceChip label="Other" selected={typing} onPress={() => setTyping(true)} />
        </ChoiceChips>

        {typing && (
          <View className="gap-2">
            <View className="flex-row items-center gap-2">
              <IconButton
                filled
                icon={MinusIcon}
                label="One day fewer"
                onPress={() => set((Number.isInteger(days) ? days : 1) - 1)}
              />
              <View className="flex-1 min-w-0">
                <FormInput
                  value={text}
                  onChangeText={(t) => {
                    const digits = t.replace(/[^\d]/g, '').slice(0, 4);
                    setText(digits);
                    onChange(digits === '' ? 0 : Number(digits));
                  }}
                  keyboardType="number-pad"
                  inputAccessoryViewButtonLabel={KEYBOARD_DONE}
                  accessibilityLabel="Days after each upload"
                  wrong={!!problem}
                  style={{ textAlign: 'center' }}
                />
              </View>
              <IconButton
                filled
                icon={PlusIcon}
                label="One day more"
                onPress={() => set((Number.isInteger(days) ? days : 0) + 1)}
              />
            </View>
            <FormHint wrong={!!problem} field="Days after each upload">
              {problem ?? `Each file is removed ${retentionDaysLabel(days)} after it was uploaded.`}
            </FormHint>
          </View>
        )}
      </View>
    </FormCard>
  );
}

/**
 * The last day, on a calendar.
 *
 * The span from today to the day picked is drawn across the weeks, so how long
 * that is can be seen as well as read. Quick picks jump months ahead, since a
 * year is twelve taps of the arrow otherwise.
 */
function DateField({
  today,
  date,
  onChange,
}: {
  today: string;
  date: string;
  onChange: (date: string) => void;
}) {
  const first = addDaysToKey(today, 1);
  const last = addDaysToKey(today, MAX_RETENTION_DAYS);
  const shown = date || first;
  const [view, setView] = useState(() => {
    const [y, m] = shown.split('-').map(Number);
    return { year: y, month: m - 1 };
  });
  const weeks = useMemo(() => getMonthWeeks(view.year, view.month), [view]);

  const go = (delta: number) =>
    setView((v) => {
      const total = v.year * 12 + v.month + delta;
      return { year: Math.floor(total / 12), month: ((total % 12) + 12) % 12 };
    });
  const viewKey = `${view.year}-${String(view.month + 1).padStart(2, '0')}`;
  const canBack = viewKey > today.slice(0, 7);
  const canForward = viewKey < last.slice(0, 7);

  const pick = (key: string) => {
    onChange(key);
    const [y, m] = key.split('-').map(Number);
    setView({ year: y, month: m - 1 });
  };

  const span = date ? daysBetweenKeys(today, date) : 0;

  return (
    <FormCard>
      <View className="p-4 gap-3">
        <ChoiceChips>
          {QUICK_DATES.map((q) => {
            const key = monthsLater(today, q.months);
            return <ChoiceChip key={q.label} label={q.label} selected={date === key} onPress={() => pick(key)} />;
          })}
        </ChoiceChips>

        <View className="flex-row items-center justify-between">
          <IconButton icon={ChevronLeftIcon} label="Previous month" onPress={() => go(-1)} disabled={!canBack} />
          <Text accessibilityRole="header" className="text-foreground text-heading font-bold">
            {MONTHS[view.month]} {view.year}
          </Text>
          <IconButton icon={ChevronRightIcon} label="Next month" onPress={() => go(1)} disabled={!canForward} />
        </View>

        <View>
          <View className="flex-row">
            {DAYS.map((d) => (
              <Text key={d} className="flex-1 text-center text-muted-foreground text-meta font-semibold pb-1">
                {d.slice(0, 2)}
              </Text>
            ))}
          </View>
          {weeks.map((week) => (
            <View key={week[0].key} className="flex-row">
              {week.map((cell) => {
                const out = cell.isOutside;
                const allowed = !out && cell.key >= first && cell.key <= last;
                const chosen = !out && cell.key === date;
                // The days kept: from today through the one picked.
                const inSpan = !out && !!date && cell.key >= today && cell.key < date;
                return (
                  <View key={cell.key} className="flex-1 h-11 justify-center">
                    {inSpan && <View className="absolute left-0 right-0 top-1 bottom-1 bg-primary/10" />}
                    <Pressable
                      onPress={() => allowed && pick(cell.key)}
                      disabled={!allowed}
                      hitSlop={2}
                      accessibilityRole="button"
                      accessibilityLabel={out ? undefined : retentionDateLabel(cell.key)}
                      accessibilityState={{ selected: chosen, disabled: !allowed }}
                      accessibilityElementsHidden={out}
                      importantForAccessibility={out ? 'no-hide-descendants' : 'auto'}
                      // Dark, as every choice is; today, which cannot be picked, is a ring.
                      className={`self-center w-10 h-10 rounded-full items-center justify-center active:opacity-60 ${chosen ? 'bg-foreground' : ''} ${cell.isToday && !chosen ? 'border border-primary' : ''}`}
                    >
                      <Text
                        className={`text-body ${
                          chosen
                            ? 'text-background font-bold'
                            : out
                              ? 'text-transparent'
                              : allowed
                                ? 'text-foreground'
                                : 'text-muted-foreground/40'
                        }`}
                      >
                        {cell.day}
                      </Text>
                    </Pressable>
                  </View>
                );
              })}
            </View>
          ))}
        </View>

        <Text
          accessibilityLiveRegion="polite"
          className={`text-meta ${date ? 'text-foreground' : 'text-muted-foreground'}`}
        >
          {date
            ? `Kept for ${span} ${span === 1 ? 'day' : 'days'}, until ${retentionDateLabel(date)}. Removed in the overnight clean-up after.`
            : 'Pick the last day the files are kept.'}
        </Text>
      </View>
    </FormCard>
  );
}
