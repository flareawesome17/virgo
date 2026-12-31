import { View } from 'react-native';
import { CheckIcon } from 'lucide-react-native';
import { cssInterop } from 'nativewind';

cssInterop(CheckIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });

/**
 * The mark at the end of a row that can be chosen: a ring, and dark with a
 * tick once it is. One of several or any number of them, it is drawn the same;
 * the row says which to a screen reader ("radio" or "checkbox").
 *
 * Dark, not terracotta: terracotta is for the button that acts on the choice.
 * There were six, and in four of them the empty ring could hardly be seen.
 */
export function PickMark({ on }: { on: boolean }) {
  return on ? (
    <View className="w-6 h-6 rounded-full bg-foreground items-center justify-center">
      <CheckIcon size={14} strokeWidth={3} className="text-background" />
    </View>
  ) : (
    <View className="w-6 h-6 rounded-full border-2 border-input" />
  );
}
