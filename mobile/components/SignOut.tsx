import { useConfirm } from '@/components/ConfirmSheet';
import { useAuth } from '@/src/hooks';

/**
 * Signing out, asked one way: `ask()` from the row, `{element}` once in what
 * the screen draws, and `busy` for the row's own words.
 *
 * Settings and Account & security each had their own. They ended differently
 * offline, where the phone is signed out and the server simply never hears of
 * it: one said so as a failure, over a screen that was already leaving.
 *
 * Nothing is opened here. The app's own layout goes to Welcome once the
 * session clears.
 */
export function useAskSignOut() {
  const { signOut } = useAuth();
  const confirm = useConfirm();
  const ask = () =>
    confirm.ask({
      title: 'Sign out?',
      message: 'You will need to sign in again to continue.',
      confirmLabel: 'Sign out',
      busyLabel: 'Signing out…',
      onConfirm: () => signOut.mutateAsync().catch(() => undefined),
    });
  return { ask, busy: signOut.isPending, element: confirm.element };
}
