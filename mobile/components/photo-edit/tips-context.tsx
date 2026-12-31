/** Whether every slider shows its tip (the ? in a panel's head, board 212). */
import { createContext, useContext } from 'react';
import { CircleHelpIcon } from 'lucide-react-native';
import { RoundToggle } from './bits';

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
  return <RoundToggle icon={CircleHelpIcon} on={all} label={all ? 'Hide what each slider does' : 'Show what each slider does'} onPress={toggleAll} />;
}
