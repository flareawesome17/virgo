import { useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { usePlaceholderColor } from '@/components/Form';
import { useKeyboardReveal } from '@/components/KeyboardForm';
import { useCaret } from '@/components/caret';
import { fieldBlurred, fieldFocused } from '@/src/lib/keyboard';
import { KEYBOARD_DONE } from '@/src/lib/keyboard-done';

/**
 * An amount, large: the one thing an entry or a saving needs. FormInput's look
 * and manners at the size of a lead number, which it does not come in.
 */
export function AmountInput({
  value,
  onChangeText,
  income,
  wrong,
  autoFocus,
  accessibilityLabel = 'Amount in pesos',
}: {
  value: string;
  onChangeText: (next: string) => void;
  /** Money coming in: its sign is green. */
  income?: boolean;
  wrong?: boolean;
  autoFocus?: boolean;
  accessibilityLabel?: string;
}) {
  const caret = useCaret();
  const [focused, setFocused] = useState(false);
  const placeholder = usePlaceholderColor();
  const keyboard = useKeyboardReveal();
  return (
    <View
      className={`bg-card rounded-[14px] px-4 py-2 flex-row items-center gap-2 ${
        wrong ? 'border-[1.5px] border-destructive' : focused ? 'border-[1.5px] border-primary' : 'border border-input'
      }`}
    >
      <Text className={`text-display font-bold ${income ? 'text-success' : 'text-foreground'}`}>₱</Text>
      <TextInput
        {...caret}
        value={value}
        onChangeText={onChangeText}
        onFocus={(event) => {
          setFocused(true);
          fieldFocused('decimal-pad');
          keyboard.onFocus?.(event);
        }}
        onBlur={() => {
          setFocused(false);
          fieldBlurred();
        }}
        placeholder="0"
        placeholderTextColor={placeholder}
        keyboardType="decimal-pad"
        inputAccessoryViewButtonLabel={KEYBOARD_DONE}
        autoFocus={autoFocus}
        accessibilityLabel={accessibilityLabel}
        className="flex-1 min-w-0 text-foreground text-display font-bold py-2"
        style={{ fontVariant: ['tabular-nums'] }}
      />
    </View>
  );
}
