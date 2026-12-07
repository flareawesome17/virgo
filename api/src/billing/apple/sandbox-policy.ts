/**
 * Whose sandbox (test) purchases may change a real plan on this server.
 *
 * App Review and TestFlight buy in Apple's sandbox and send those purchases to
 * the production server, and a sandbox purchase costs nothing. So the list is
 * what stops a TestFlight tester giving their own account Studio for free.
 *
 * Read from APPLE_SANDBOX_ACCOUNTS:
 * - unset or empty: nobody. The safe default — forgetting the setting must
 *   not hand out plans.
 * - comma-separated emails: those accounts only (staff and the App Review
 *   demo account).
 * - `*`: everybody. Only for a short window when the review account is not
 *   known, and the server warns about it at boot.
 */
export interface SandboxPolicy {
  readonly everyone: boolean;
  readonly emails: ReadonlySet<string>;
}

export function sandboxPolicy(raw: string | undefined): SandboxPolicy {
  const entries = (raw ?? '')
    .split(',')
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);
  return {
    everyone: entries.includes('*'),
    emails: new Set(entries.filter((entry) => entry !== '*')),
  };
}

/** Whether an account with this email may get a plan from a sandbox purchase. */
export function sandboxAllows(policy: SandboxPolicy, email: string | null | undefined): boolean {
  if (policy.everyone) return true;
  if (!email) return false;
  return policy.emails.has(email.trim().toLowerCase());
}

/** What to say at boot about the policy, so a wide-open one is never quiet. */
export function sandboxPolicyNotice(
  policy: SandboxPolicy,
  sandboxVerified: boolean,
): { level: 'warn' | 'log'; message: string } | null {
  if (!sandboxVerified) return null;
  if (policy.everyone) {
    return {
      level: 'warn',
      message:
        'APPLE_SANDBOX_ACCOUNTS=* — every account gets a real plan from a free sandbox purchase. ' +
        'Use it only while App Review tests a build, then list staff and the review account.',
    };
  }
  if (policy.emails.size === 0) {
    return {
      level: 'log',
      message:
        'APPLE_SANDBOX_ACCOUNTS is empty — sandbox purchases change nobody\'s plan. ' +
        'List the App Review demo account before submitting a build with subscriptions.',
    };
  }
  return {
    level: 'log',
    message: `Sandbox purchases count for ${policy.emails.size} listed account(s).`,
  };
}
