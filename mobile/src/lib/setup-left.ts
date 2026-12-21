import type { AuthUser } from '@/src/api/types';

/**
 * Finish setting up (Round 6, boards 309–312).
 *
 * Sign-up asks for a name, an email and a password, and Apple and Google open
 * Home straight away. What the job board and Nearby run on — what somebody
 * does on a shoot, and the town they work from — is asked afterwards: by a
 * banner at the top of Home, by an item pinned at the top of Notifications,
 * and where it is needed (Nearby asks for the city, Apply for a role).
 *
 * What is missing is read from the profile itself, which every app gets from
 * the server, so finishing on the phone clears it on the web and the computer
 * too. Older accounts missing a role or a city are asked the same way; this
 * replaces the roles sheet they used to get at launch.
 *
 * "Later" hides the banner for three days on this phone, then it is back. It
 * never blocks a screen, and the pinned item in Notifications stays until the
 * profile is complete.
 *
 * The rules only, with no React, so they can be tested on their own. The
 * banner's state and the sheets' opener are in finish-setup.ts.
 */

export type SetupStep = 'name' | 'roles' | 'city';

/** What is still missing, in the order the list asks it. */
export function setupLeft(user: Pick<AuthUser, 'displayName' | 'roles' | 'customRoles' | 'addressCity'> | null | undefined): SetupStep[] {
  if (!user) return [];
  const left: SetupStep[] = [];
  // Only when Apple hid it: email sign-up asks for it, Google passes it on.
  if (!user.displayName?.trim()) left.push('name');
  if ((user.roles ?? []).length + (user.customRoles ?? []).length === 0) left.push('roles');
  if (!user.addressCity?.trim()) left.push('city');
  return left;
}

const WORDS: Record<SetupStep, string> = {
  name: 'your name',
  roles: 'what you do on a shoot',
  city: 'where you work',
};

/** "2 things left: what you do on a shoot, and where you work." */
export function setupLeftLine(left: SetupStep[]): string {
  const words = left.map((step) => WORDS[step]);
  const list =
    words.length <= 1
      ? (words[0] ?? '')
      : `${words.slice(0, -1).join(', ')}, and ${words[words.length - 1]}`;
  return `${left.length} ${left.length === 1 ? 'thing' : 'things'} left: ${list}.`;
}

/** How long Later hides the banner. */
export const LATER_DAYS = 3;
