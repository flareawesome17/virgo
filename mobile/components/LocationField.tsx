import { View, Text, TextInput, Pressable } from 'react-native';
import { useState } from 'react';
import { MapPinIcon } from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { useCaret } from '@/components/caret';
import { suggestLocations } from '@/src/lib/ph-locations';
import { usePlaceholderColor } from '@/components/Form';
import { useKeyboardReveal } from '@/components/KeyboardForm';

cssInterop(MapPinIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });

/**
 * A place, with suggestions.
 *
 * Still free text: shoots happen at resorts, churches and barangays as often
 * as in a city, and forcing a pick from a list would make the common case
 * harder than the plain box it replaces.
 *
 * What the suggestions buy is spelling. The board searches on the string, so
 * "Ozamis" and "Ozamiz" are two different places to it, and a post using the
 * less common one is invisible to anyone searching the other.
 */
export function LocationField({
  value,
  onChange,
  placeholder = 'Cebu City',
  form = false,
  label = 'Place',
}: {
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  /** Drawn as a form's text field (FormInput): its height, hairline and type. */
  form?: boolean;
  /** What a screen reader calls it: the words of the label above it. */
  label?: string;
}) {
  const caret = useCaret();
  const [focused, setFocused] = useState(false);
  const quiet = usePlaceholderColor();
  const keyboard = useKeyboardReveal();

  return (
    <View>
      <View
        className={
          form
            ? `bg-card rounded-[14px] px-4 min-h-[52px] flex-row items-center gap-2.5 ${focused ? 'border-[1.5px] border-primary' : 'border border-input'}`
            : 'bg-card rounded-[14px] border border-input px-3.5 min-h-11 flex-row items-center gap-2'
        }
      >
        <MapPinIcon size={form ? 18 : 14} className="text-muted-foreground" />
        <TextInput
          {...caret}
          value={value}
          onChangeText={onChange}
          placeholder={placeholder}
          accessibilityLabel={label}
          placeholderTextColor={quiet}
          maxLength={120}
          onFocus={(event) => {
            setFocused(true);
            keyboard.onFocus?.(event);
          }}
          // Closes when the field is left, a beat late: tapping a suggestion
          // blurs the input first, and closing at once meant the tap landed on
          // nothing. Without it the list stayed open over the form below.
          onBlur={() => setTimeout(() => setFocused(false), 200)}
          className={form ? 'text-foreground text-control flex-1 py-3' : 'text-foreground text-body flex-1 py-3'}
        />
      </View>

      <CitySuggestions
        query={value}
        visible={focused}
        onPick={(city) => {
          onChange(city);
          setFocused(false);
        }}
      />
    </View>
  );
}

/**
 * The suggestion list on its own, for a city box drawn in a form's own style
 * — the address on sign-up and on the profile, where the field has to look
 * like the fields around it.
 *
 * Hide it on blur a beat late, as LocationField does, or a tap on a
 * suggestion lands after the list has gone.
 */
export function CitySuggestions({
  query,
  visible,
  onPick,
  limit = 4,
}: {
  query: string;
  visible: boolean;
  onPick: (city: string) => void;
  limit?: number;
}) {
  const suggestions = visible ? suggestLocations(query, limit) : [];
  if (suggestions.length === 0) return null;

  return (
    <View
      className="bg-card rounded-[14px] border border-border/40 mt-1 overflow-hidden"
    >
      {suggestions.map((city, i) => (
        <Pressable
          key={city}
          onPress={() => onPick(city)}
          accessibilityRole="button"
          className={`px-3.5 min-h-11 flex-row items-center gap-2 active:opacity-60 ${i > 0 ? 'border-t border-border/40' : ''}`}
        >
          <MapPinIcon size={15} className="text-muted-foreground" />
          <Text className="text-foreground text-body">{city}</Text>
        </Pressable>
      ))}
    </View>
  );
}
