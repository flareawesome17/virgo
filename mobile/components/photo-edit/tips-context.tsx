/** Whether every slider shows its tip (the ? in a panel's head, board 212). */
import { createContext, useContext } from 'react';
import { Pressable } from '@/components/pressable';
import { CircleHelpIcon } from 'lucide-react-native';
import { EDITOR } from './theme';

export interface TipsState {
  all: boolean;
  toggleAll: () => void;
}

export const TipsContext = createContext<TipsState>({ all: false, toggleAll: () => {} });

export function useTips(): TipsState {
  return useContext(TipsContext);
}

/** The ? that shows every slider's tip at once, and hides them again. */
export function TipsButton() {
  const { all, toggleAll } = useTips();
  return (
    <Pressable
      onPress={toggleAll}
      accessibilityRole="button"
      accessibilityLabel={all ? 'Hide what each slider does' : 'Show what each slider does'}
      accessibilityState={{ selected: all }}
      hitSlop={6}
      style={({ pressed }) => ({
        width: 32,
        height: 32,
        borderRadius: 999,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: all ? '#FFFFFF' : EDITOR.raised,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <CircleHelpIcon size={17} color={all ? EDITOR.panel : '#FFFFFF'} />
    </Pressable>
  );
}
