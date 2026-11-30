'use client';

import type { TwoFactorLoginRequired } from '@/api';
import { AppleSignInButton, useAppleWebAvailable } from '@/components/auth/apple-sign-in';
import { GoogleSignInButton, useGoogleAvailable } from '@/components/auth/google-sign-in';

/**
 * The other ways in, under the email form: Google, then Apple, the same size.
 * One "or" above them, and nothing at all while the API offers neither.
 */
export function SignInProviders({
  next,
  onChallenge,
}: {
  next: string;
  onChallenge: (challenge: TwoFactorLoginRequired) => void;
}) {
  const google = useGoogleAvailable();
  const apple = useAppleWebAvailable();
  if (!google && !apple) return null;

  return (
    <div className="grid gap-3">
      <div className="flex items-center gap-3 text-xs text-muted-foreground">
        <span className="h-px flex-1 bg-border" />
        or
        <span className="h-px flex-1 bg-border" />
      </div>
      <GoogleSignInButton next={next} onChallenge={onChallenge} />
      <AppleSignInButton next={next} onChallenge={onChallenge} />
    </div>
  );
}
