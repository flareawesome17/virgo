import { useState } from 'react';
import { Share } from 'react-native';
import type { MoneyPackage } from '@/src/api';
import { useAuth, useShareMoneyPackage } from '@/src/hooks';
import { toastError } from '@/src/lib/toast';

/**
 * A package's statement, out of the phone's own share sheet: a link with
 * what's paid, what's left, and how to pay.
 *
 * `before` runs once there is a link and before Share opens, for a sheet that
 * has to be gone first: iOS will not present one over the other.
 */
export function useShareStatement() {
  const { profile } = useAuth();
  const make = useShareMoneyPackage();
  const [sharing, setSharing] = useState<string | null>(null);

  const share = async (
    pkg: Pick<MoneyPackage, 'id' | 'title'>,
    before: (open: () => void) => void = (open) => open(),
  ): Promise<void> => {
    if (sharing) return;
    setSharing(pkg.id);
    try {
      const { url } = await make.mutateAsync(pkg.id);
      const from = profile?.displayName?.trim();
      before(() => {
        void Share.share({
          message: `${pkg.title} — statement${from ? ` from ${from}` : ''}: what's paid, what's left, and how to pay.\n${url}`,
        }).catch(() => undefined);
      });
    } catch (error) {
      toastError('Couldn’t share it', error, () => void share(pkg, before));
    } finally {
      setSharing(null);
    }
  };

  return {
    share,
    /** The package whose link is being made. */
    sharing,
  };
}
