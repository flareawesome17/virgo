import { useCallback } from 'react';
import { toast, type ToastAction } from '@/src/lib/toast';

/**
 * A brief word over the foot of the screen — "Forwarded to 2 chats".
 *
 * Chat had the app's first toast; it is now the app-wide one
 * (src/lib/toast.ts, drawn by ToastHost), and this keeps the chat screens'
 * way of calling it. `bottom` is how far above the screen's bottom edge it
 * sits: over the composer in a thread, over the tab bar in the list.
 *
 * `element` is kept, as null, so the screens that render it need not change.
 */
export function useChatToast(bottom: number) {
  // A failure can bring its own way out: "Couldn't delete it. It's back." with Try again.
  const show = useCallback(
    (next: string, action?: ToastAction) => toast({ text: next, icon: action ? 'failed' : 'none', action, bottom }),
    [bottom],
  );
  return { show, element: null };
}
