import { View, Text, Pressable, Platform } from 'react-native';
import { useState } from 'react';
import DateTimePicker, {
  type DateTimePickerEvent,
} from '@react-native-community/datetimepicker';
import { CalendarDaysIcon, ClockIcon, XIcon } from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { useTheme } from '@/src/hooks';
import { BottomSheet } from '@/components/BottomSheet';
import { FormRow } from '@/components/Form';
import { PALETTES } from '@/theme';

cssInterop(CalendarDaysIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(ClockIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });
cssInterop(XIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });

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

  const display =
    value === null
      ? emptyLabel
      : mode === 'date'
      ? value.toLocaleDateString('en-US', {
          weekday: 'short',
          month: 'short',
          day: 'numeric',
          year: 'numeric',
        })
      : value.toLocaleTimeString('en-US', {
          hour: 'numeric',
          minute: '2-digit',
        });

  const handleChange = (event: DateTimePickerEvent, selected?: Date) => {
    if (Platform.OS === 'android') {
      // 'dismissed' fires on cancel/back — keep the previous value.
      setOpen(false);
      if (event.type === 'set' && selected) onChange(selected);
      return;
    }
    if (selected) onChange(selected);
  };

  const clear =
    clearable && value !== null ? (
      <Pressable className="active:opacity-60"
        onPress={() => onChange(null)}
        hitSlop={14}
        accessibilityRole="button"
        accessibilityLabel={`Clear ${label.toLowerCase()}`}
      >
        <XIcon size={row ? 16 : 15} className="text-muted-foreground" />
      </Pressable>
    ) : null;

  return (
    <View className={row ? undefined : 'flex-1'}>
      {row ? (
        <FormRow
          icon={Icon}
          label={label}
          value={display}
          empty={value === null}
          first={first}
          onPress={() => setOpen(true)}
          trailing={clear ?? undefined}
        />
      ) : (
        <>
          <Text className="text-muted-foreground text-eyebrow font-bold uppercase tracking-[2px] mb-2 ml-1">
            {label}
          </Text>

          <Pressable
            onPress={() => setOpen(true)}
            accessibilityRole="button"
            accessibilityLabel={`${label}, ${display}`}
            className="bg-card rounded-2xl px-4 py-3.5 flex-row items-center gap-2 active:scale-[0.97]"
            style={{ shadowColor: '#000', shadowOpacity: 0.03, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 2 }}
          >
            <Icon size={15} className="text-muted-foreground" />
            {/* A colour either way: with none set, the chosen value fell back to
                the platform default, black, and vanished on the dark card. */}
            <Text
              className={`text-meta flex-1 ${value === null ? 'text-muted-foreground' : 'text-foreground'}`}
            >
              {display}
            </Text>
            {clear}
          </Pressable>
        </>
      )}

      {/* Android renders its own dialog, so it only needs to exist while open. */}
      {open && Platform.OS === 'android' && (
        <DateTimePicker
          value={shown}
          mode={mode}
          display="default"
          minimumDate={minimumDate}
          onChange={handleChange}
        />
      )}

      {/* iOS gets a sheet so the inline spinner has somewhere to live. */}
      {Platform.OS === 'ios' && (
        <BottomSheet visible={open} onClose={() => setOpen(false)}>
          <View className="px-4 pb-3">
            <View className="flex-row items-center justify-between px-1 pb-1">
              <Text className="text-muted-foreground text-meta">{label}</Text>
              {/* Done means the date on the wheel. The wheel only reports a
                  change once it moves, so on an empty field Done kept nothing
                  and the date you were looking at was never set. */}
              <Pressable
                onPress={() => {
                  if (value === null) onChange(shown);
                  setOpen(false);
                }}
                accessibilityRole="button"
                className="px-3 min-h-[44px] justify-center active:opacity-60"
              >
                <Text className="text-primary text-control font-bold">Done</Text>
              </Pressable>
            </View>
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
