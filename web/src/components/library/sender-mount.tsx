'use client';

import { useCallback } from 'react';
import { useAuth } from '@/hooks/useAuth';
import { useLibrarySender } from './sender';

/** Runs Send to Virgo's queue as the signed-in account (desktop app only; see sender.ts). */
export default function LibrarySenderMount() {
  const { isAuthenticated, user, isLoading, isSessionError, retrySession } = useAuth();
  const recheck = useCallback(() => void retrySession(), [retrySession]);
  useLibrarySender(
    { account: isAuthenticated ? user?.id : undefined, checking: isLoading && !isSessionError, unreachable: !isAuthenticated && isSessionError },
    recheck,
  );
  return null;
}
