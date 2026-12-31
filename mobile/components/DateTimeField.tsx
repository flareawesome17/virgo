import { View, Text, Pressable, Platform } from 'react-native';
import { useState } from 'react';
import DateTimePicker, {
  type DateTimePickerEvent,
} from '@react-native-community/datetimepicker';
import { CalendarDaysIcon, ClockIcon, XIcon } from 'lucide-react-native';
import { useTheme } from '@/src/hooks';
import { BottomSheet } from '@/components/BottomSheet';
import { IconButton, TextButton } from '@/components/Button';
import { FormLabel, FormRow } from '@/components/Form';
import { SheetHeader } from '@/components/SheetHeader';
import { clockTime, shortDate } from '@/src/lib/dates';
import { PALETTES } from '@/theme';

interface Props {
  label: string;
  mode: 'date' | 'time';
  /**
   * `null` means "not set". Supported so an optional date — a job post runs
   * for 30 days whether or not it names one — can use the same field instead
   * of falling back to a hand-typed box.
   */
  value: Date | null;
  onChange: (next: Date | null) => void;
  minimumDate?: Date;
  /** Shown in place of a date when `value` is null. */
  emptyLabel?: string;
  /** Offers an X to go back to unset. Only meaningful when optional. */
  clearable?: boolean;
  /**
   * Drawn as a row of a FormCard: the label on the left, the value on the
   * right. The field of its own, with a label above it, is the default and is
   * what the screens outside the forms still use.
   */
  row?: boolean;
  /** With `row`: the first row of its card, which has no rule above it. */
  first?: boolean;
}

/**
 * Native date / time picker field.
 *
 * The schedule and reminder forms previously used bare TextInputs expecting
 * hand-typed `YYYY-MM-DD` and `HH:MM`, which is easy to get wrong and offers no
 * calendar at all.
 *
 * The two platforms need different presentation, which is why this is shared
 * rather than inlined per screen:
 *   Android — the picker is its own system dialog and fires once, so it must be
 *             unmounted after a selection or it will not reopen.
 *   iOS     — the picker is an inline view, so it needs a container and an
 *             explicit Done affordance.
 */
export function DateTimeField({
  label,
  mode,
  value,
  onChange,
  minimumDate,
  emptyLabel = 'Choose…',
  clearable = false,
  row = false,
  first = false,
}: Props) {
  const [open, setOpen] = useState(false);
  // The picker itself always needs a concrete date to sit on, even when the
  // field is empty. Today is the sensible place to open on.
  const shown = value ?? minimumDate ?? new Date();
  // The sheet behind the picker is `bg-card`, which follows the app theme. The
  // picker must follow the same source of truth: pinned to "light" it rendered
  // near-black text on the dark card, which is unreadable in dark mode.
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const Icon = mode === 'date' ? CalendarDaysIcon : ClockIcon;

  const display = value === null ? emptyLabel : mode === 'date' ? shortDate(value) : clockTime(value);

  const handleChange = (event: DateTimePickerEvent, selected?: Date) => {
    if (Platform.OS === 'android') {
      // 'dismissed' fires on cancel/back — keep the previous value.
      setOpen(false);
      if (event.type === 'set' && selected) onChange(selected);
      return;
    }
    if (selected) onChange(selected);
  };

  // Beside the field's own button, not inside it: one button within another
  // cannot be reached with VoiceOver. Pulled in over the field's own margin, so
  // the date keeps the room it had.
  const clear =
    clearable && value !== null ? (
      <IconButton
        icon={XIcon}
        label={`Clear ${label.toLowerCase()}`}
        tone="muted"
        onPress={() => onChange(null)}
        className={row ? '-ml-4' : '-ml-6'}
      />
    ) : null;

  return (
    <View className={row ? undefined : 'flex-1'}>
      {row ? (
        <View className={`flex-row items-center ${first ? '' : 'border-t border-border/40'}`}>
          <View className="flex-1 min-w-0">
            <FormRow
              icon={Icon}
              label={label}
              value={display}
              empty={value === null}
              first
              onPress={() => setOpen(true)}
              // The X takes the arrow's place.
              trailing={clear ? <></> : undefined}
            />
          </View>
          {clear}
        </View>
      ) : (
        <>
          <View className="mb-2">
            <FormLabel>{label}</FormLabel>
          </View>

          <View className="bg-card rounded-[14px] border border-input flex-row items-center">
            <Pressable
              onPress={() => setOpen(true)}
              accessibilityRole="button"
              accessibilityLabel={`${label}, ${display}`}
              className="flex-1 min-w-0 px-4 min-h-[50px] flex-row items-center gap-2.5 active:opacity-60"
            >
              <Icon size={18} color={palette.mutedForeground} />
              {/* A colour either way: with none set, the chosen value fell back to
                  the platform default, black, and vanished on the dark card. */}
              <Text
                className={`text-control flex-1 ${value === null ? 'text-muted-foreground' : 'text-foreground'}`}
              >
                {display}
              </Text>
            </Pressable>
            {clear}
          </View>
        </>
      )}

      {/* Android renders its own dialog, so it only needs to exist while open. */}
      {open && Platform.OS === 'android' && (
        <DateTimePicker
          value={shown}
          mode={mode}
          // Wheels for a time. The clock says which time is chosen only in its
          // header, and the installed app's colours make that header white on
          // white (black on black in the dark): 9:00 AM became 9:00 PM with
          // nothing on screen to show it.
          display={mode === 'time' ? 'spinner' : 'default'}
          minimumDate={minimumDate}
          onChange={handleChange}
        />
      )}

      {/* iOS gets a sheet so the inline spinner has somewhere to live. */}
      {Platform.OS === 'ios' && (
        <BottomSheet visible={open} onClose={() => setOpen(false)}>
          {/* Done means the date on the wheel. The wheel only reports a change
              once it moves, so on an empty field Done kept nothing and the
              date you were looking at was never set. */}
          <SheetHeader
            title={label}
            right={
              <TextButton
                label="Done"
                onPress={() => {
                  if (value === null) onChange(shown);
                  setOpen(false);
                }}
                className="px-2"
              />
            }
          />
          <View className="px-5 pb-3">
            <DateTimePicker
              value={shown}
              mode={mode}
              display="spinner"
              minimumDate={minimumDate}
              onChange={handleChange}
              themeVariant={isDark ? 'dark' : 'light'}
              // Explicit rather than inherited: themeVariant sets the picker's
              // own chrome, but the wheel text still needs to match the card it
              // sits on, and the accent has to be Virgo's, not iOS blue.
              textColor={palette.foreground}
              accentColor={palette.primary}
            />
          </View>
        </BottomSheet>
      )}
    </View>
  );
}
