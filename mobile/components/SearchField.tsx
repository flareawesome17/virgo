import type { Ref } from 'react';
import { ActivityIndicator, Pressable, TextInput, View, type TextInputProps } from 'react-native';
import { SearchIcon, XIcon } from 'lucide-react-native';
import { useTheme } from '@/src/hooks';
import { useCaret } from '@/components/caret';
import { PALETTES } from '@/theme';

/**
 * The search box: quiet, 44 high, with a cross to empty it.
 *
 * There were nine, with four icon sizes and three shapes. The placeholder says
 * what is searched and is also the field's name to a screen reader, which
 * otherwise loses it as soon as something is typed.
 */
export function SearchField({
  value,
  onChangeText,
  placeholder,
  className = '',
  busy,
  inputRef,
  ...props
}: Omit<TextInputProps, 'value' | 'onChangeText' | 'placeholder' | 'className'> & {
  value: string;
  onChangeText: (text: string) => void;
  /** "Search albums": what it looks through. */
  placeholder: string;
  /** Where it sits. */
  className?: string;
  /** Still looking: a spinner before the cross. */
  busy?: boolean;
  inputRef?: Ref<TextInput>;
}) {
  const caret = useCaret();
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  return (
    <View className={`h-[44px] rounded-[14px] bg-muted flex-row items-center gap-2.5 pl-3.5 ${className}`}>
      <SearchIcon size={18} color={palette.mutedForeground} />
      <TextInput
        {...caret}
        ref={inputRef}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={palette.mutedForeground}
        accessibilityLabel={placeholder}
        autoCorrect={false}
        returnKeyType="search"
        {...props}
        className="flex-1 min-w-0 h-full text-foreground text-body"
        // A line height on a one-line field pushes its text off centre on iOS.
        style={[{ paddingVertical: 0, lineHeight: undefined }, props.style]}
      />
      {busy ? <ActivityIndicator size="small" color={palette.primary} /> : null}
      {value.length > 0 ? (
        <Pressable
          onPress={() => onChangeText('')}
          accessibilityRole="button"
          accessibilityLabel="Clear search"
          className="w-[44px] h-[44px] items-center justify-center active:opacity-60"
        >
          <XIcon size={16} color={palette.mutedForeground} />
        </Pressable>
      ) : (
        <View className="w-3.5" />
      )}
    </View>
  );
}
