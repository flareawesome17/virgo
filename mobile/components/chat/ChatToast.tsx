import { useCallback } from 'react';
import { toast } from '@/src/lib/toast';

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
  const show = useCallback((next: string) => toast({ text: next, icon: 'none', bottom }), [bottom]);
  return { show, element: null };
}
