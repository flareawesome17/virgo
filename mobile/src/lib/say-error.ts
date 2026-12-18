/**
 * What Virgo says when something fails — one wording, everywhere.
 *
 * Before this, 33 alerts put whatever the server sent in front of people:
 * "Request failed (409)", "Forbidden resource", "name must be longer than or
 * equal to 3 characters". None of it said what went wrong, whether anything
 * was saved, or what to do. Every failure now comes out as a title and one
 * line that ends with what happened to your work — nothing changed, not saved
 * yet, or it may have gone through — and the same words go in a toast, a form
 * notice or an alert.
 *
 * A message the server words for people ("That email is already in use",
 * "You've reached 3 workspaces on Free") is kept as it is. Only codes, class
 * names and English written for developers are replaced.
 *
 * Pure on purpose: no React Native, so `say-error.test.mjs` can run it in
 * plain node. It reads an error by shape rather than importing ApiError, which
 * carries `status`, `message` and `body`.
 */

export type ErrorKind =
  /** No usable response: offline, DNS, the connection dropped. */
  | 'offline'
  /** Sent, but no answer in time. It may have gone through. */
  | 'timeout'
  | 'signed-out'
  | 'forbidden'
  | 'gone'
  /** Someone else changed it first (409). */
  | 'conflict'
  | 'too-large'
  | 'too-many'
  /** A field the server would not take (400), worded for developers. */
  | 'invalid'
  /** The server broke (5xx). */
  | 'broken'
  /** The server said no, in words meant for people: shown as they are. */
  | 'refused'
  /** Anything else: a crash in the app, a native module's code. */
  | 'unknown';

export interface Said {
  kind: ErrorKind;
  /** The headline: the caller's ("Couldn't save") or the kind's ("No connection"). */
  title: string;
  /** One line that says what happened to the work and what to do. */
  message: string;
}

const KINDS: Record<Exclude<ErrorKind, 'refused' | 'invalid' | 'unknown'>, { title: string; message: string }> = {
  offline: { title: 'No connection', message: 'Check your connection and try again. Nothing was changed.' },
  timeout: { title: 'Virgo didn’t answer in time', message: 'It may have gone through. Check before you try again.' },
  'signed-out': { title: 'You’ve been signed out', message: 'Sign in again to carry on. Nothing was changed.' },
  forbidden: { title: 'You can’t change this', message: 'Ask the owner for access. Nothing was changed.' },
  gone: { title: 'This isn’t here any more', message: 'It was deleted or moved, so nothing was changed.' },
  conflict: { title: 'Someone changed this first', message: 'Your change wasn’t saved. Reload to see theirs.' },
  'too-large': { title: 'That’s too large to send', message: 'Try a smaller file. Nothing was changed.' },
  'too-many': { title: 'Too many tries', message: 'Wait a minute, then try again.' },
  broken: { title: 'Virgo had a problem', message: 'Nothing was changed. Try again in a moment.' },
};

const UNKNOWN_LINE = 'Something went wrong. Nothing was changed. Try again.';
const INVALID_LINE = 'Check what you entered and try again. Nothing was changed.';

/** Words that look like code but are ordinary English. */
const CAMEL_OK = /^(iPhone|iPad|iPod|iOS|iPadOS|macOS|iCloud|eSIM|iMessage|FaceTime|WiFi|YouTube|TikTok|GCash|PayPal|LinkedIn)$/;

/**
 * True when the text was written for a developer, not for the person using
 * the app: status codes, exception names, transport errors, identifiers.
 */
export function isDeveloperText(text: string): boolean {
  const t = text.trim();
  if (!t) return true;
  if (t.length > 240) return true;
  if (/^Request failed \(\d+\)$/.test(t)) return true;
  if (
    /Exception|\bError:|^Error\b|Forbidden resource|^Unauthorized$|^Not Found$|^Bad Request$|^Conflict$|^Payload Too Large$|Too Many Requests|Internal server error|Cannot (GET|POST|PUT|PATCH|DELETE)\b|ECONN|ENOTFOUND|ETIMEDOUT|\bundefined\b|is not a function|Unexpected token|JSON|Network request failed|status code|^E_[A-Z_]+/i.test(
      t,
    )
  ) {
    return true;
  }
  if (/\b[a-z]+_[a-z0-9_]+\b/.test(t)) return true; // snake_case
  for (const word of t.match(/\b[a-z]+[A-Z][A-Za-z0-9]*\b/g) ?? []) {
    if (!CAMEL_OK.test(word)) return true; // camelCase identifiers
  }
  if (isValidatorText(t)) return true;
  return false;
}

/** class-validator's sentences: "name must be longer than or equal to 3 characters". */
function isValidatorText(text: string): boolean {
  const t = text.trim();
  return /^[\w.[\]]+ (must|should|each value in)\b/.test(t) || /^property \S+ should not exist$/.test(t);
}

/** "firstName" → "First name"; "address.city" → "City". */
function fieldWords(path: string): string {
  const last = path.split('.').pop()!.replace(/\[\d+\]/g, '');
  const words = last
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/_/g, ' ')
    .toLowerCase()
    .replace(/\bid\b/, 'ID')
    .replace(/\burl\b/, 'link');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * One validator sentence in plain words, or null when it is not one we know.
 * Exported for tests.
 */
export function humanizeValidator(text: string): string | null {
  const m = text.trim().match(/^([\w.[\]]+) (.+)$/);
  if (!m) return null;
  const field = fieldWords(m[1]);
  const rest = m[2];
  let n: RegExpMatchArray | null;
  if ((n = rest.match(/^must be longer than or equal to (\d+) characters?$/))) return `${field} needs at least ${n[1]} characters.`;
  if ((n = rest.match(/^must be shorter than or equal to (\d+) characters?$/))) return `${field} can be at most ${n[1]} characters.`;
  if (/^should not be empty$/.test(rest) || /^must not be empty$/.test(rest)) return `${field} can’t be empty.`;
  if (/^must be an email$/.test(rest)) return `${field} needs to be an email address.`;
  if (/^must be an? URL address$/i.test(rest)) return `${field} needs to be a web address.`;
  if ((n = rest.match(/^must not be greater than (\d+(?:\.\d+)?)$/))) return `${field} can be at most ${n[1]}.`;
  if ((n = rest.match(/^must not be less than (\d+(?:\.\d+)?)$/))) return `${field} needs to be at least ${n[1]}.`;
  if (/^must be a (positive )?(number|integer)/.test(rest) || /^must be an integer/.test(rest)) return `${field} needs to be a number.`;
  if (/^must be a valid ISO 8601 date string$/.test(rest)) return `${field} needs to be a date.`;
  return null;
}

interface ErrorShape {
  status?: unknown;
  message?: unknown;
  body?: unknown;
}

/** The server's own message(s), from a Nest error body. */
function serverMessages(body: unknown): string[] {
  if (body && typeof body === 'object' && 'message' in body) {
    const m = (body as { message: unknown }).message;
    if (typeof m === 'string') return [m];
    if (Array.isArray(m)) return m.filter((x): x is string => typeof x === 'string');
  }
  if (typeof body === 'string') return [body];
  return [];
}

/**
 * How to say `err`.
 *
 * `title` is what the person was doing, said as a failure — "Couldn't save",
 * "Couldn't set the cover". It heads the message when the server's own words
 * are shown; for the kinds in the table the kind's headline takes its place,
 * because "No connection" says more than "Couldn't save".
 */
export function sayError(err: unknown, title: string): Said {
  const shape: ErrorShape = err && typeof err === 'object' ? (err as ErrorShape) : {};
  const status = typeof shape.status === 'number' ? shape.status : undefined;
  const message = typeof shape.message === 'string' ? shape.message : typeof err === 'string' ? err : '';

  if (status === undefined) {
    // Thrown in the app: keep it when it was worded for people.
    if (message && !isDeveloperText(message)) return { kind: 'unknown', title, message };
    if (/network request failed|failed to fetch|offline/i.test(message)) return { kind: 'offline', ...KINDS.offline };
    return { kind: 'unknown', title, message: UNKNOWN_LINE };
  }

  if (status === 0) {
    return /timed out/i.test(message) ? { kind: 'timeout', ...KINDS.timeout } : { kind: 'offline', ...KINDS.offline };
  }
  if (status === 401) return { kind: 'signed-out', ...KINDS['signed-out'] };
  if (status >= 500) return { kind: 'broken', ...KINDS.broken };

  // A 4xx: the server's words when they were written for people.
  const said = serverMessages(shape.body);
  const words = said.length ? said : message ? [message] : [];
  const human = words.filter((w) => !isDeveloperText(w));
  if (human.length && human.length === words.length) {
    return { kind: 'refused', title, message: human.join(' ') };
  }

  switch (status) {
    case 400:
    case 422: {
      const plain = words.map(humanizeValidator).filter((w): w is string => !!w);
      return { kind: 'invalid', title, message: plain.length ? `${plain.join(' ')} Nothing was changed.` : INVALID_LINE };
    }
    case 403:
      return { kind: 'forbidden', ...KINDS.forbidden };
    case 404:
    case 410:
      return { kind: 'gone', ...KINDS.gone };
    case 409:
      return { kind: 'conflict', ...KINDS.conflict };
    case 413:
      return { kind: 'too-large', ...KINDS['too-large'] };
    case 429:
      return { kind: 'too-many', ...KINDS['too-many'] };
    default:
      return { kind: 'unknown', title, message: UNKNOWN_LINE };
  }
}

/**
 * The same, as one sentence for a toast: "Couldn't set the cover. Check your
 * connection and try again. Nothing was changed." The caller's title leads,
 * since a toast has no headline of its own.
 */
export function sayErrorLine(err: unknown, title: string): string {
  const said = sayError(err, title);
  const lead = title.replace(/[.!]$/, '');
  return `${lead}. ${said.message}`;
}

/**
 * Just the line, for an alert whose title the caller already has: "Couldn't
 * rename" over "Check your connection and try again. Nothing was changed."
 */
export function errorLine(err: unknown): string {
  return sayError(err, '').message;
}

/**
 * The server's own words when they were written for people, else null — for
 * a message that has its own wording around it ("Saved, but it won't repeat
 * yet") and only wants the server's reason when there is a readable one.
 */
export function serverWords(err: unknown): string | null {
  const said = sayError(err, '');
  return said.kind === 'refused' ? said.message : null;
}
