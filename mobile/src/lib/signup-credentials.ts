/**
 * The email and password typed a minute ago, while the account waits for its
 * confirmation link (board 275).
 *
 * "I have confirmed, sign me in" used to open an empty Sign in form, and the
 * person retyped both from a minute before. Held here instead, in this
 * module's memory and nowhere else: never written to storage, gone when the
 * app closes, forgotten after half an hour, and dropped as soon as it has
 * signed somebody in. With nothing held, the screen falls back to Sign in with
 * the email filled in.
 *
 * Also what "Wrong address? Change it" proves the account with (board 277):
 * the server moves an unconfirmed account only for its password.
 */
type Held = { email: string; password: string; at: number };

const KEEP_MS = 30 * 60_000;
let held: Held | null = null;

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export function holdSignupCredentials(email: string, password: string): void {
  held = { email: email.trim(), password, at: Date.now() };
}

/** What is held for this address, if anything and not too old. */
export function heldSignupCredentials(email?: string | null): { email: string; password: string } | null {
  if (!held) return null;
  if (Date.now() - held.at > KEEP_MS) {
    held = null;
    return null;
  }
  if (email && !same(held.email, email)) return null;
  return { email: held.email, password: held.password };
}

/** After the server moved the account: the same password, the new address. */
export function moveHeldSignupEmail(email: string): void {
  if (held) held = { ...held, email: email.trim() };
}

export function forgetSignupCredentials(): void {
  held = null;
}
