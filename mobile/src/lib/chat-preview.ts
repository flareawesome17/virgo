/**
 * The second line of a chat in the list, and whose line it was.
 *
 * "Sent a photo" read the same whether you sent it or they did, so you had
 * to open the chat to see whether you owed a reply (board 299). Now:
 *
 * - your own last line starts "You:";
 * - in a group, somebody else's starts with their first name;
 * - in a direct chat, theirs has no prefix: the title already says who.
 *
 * `lastFromMe` is missing from servers older than the field, which then
 * show what they always showed.
 *
 * Pure, and in a file of its own, so it can be tested without React Native.
 */

export interface PreviewSource {
  lastMessage: string | null;
  lastSender: string | null;
  lastFromMe?: boolean;
  isGroup: boolean;
}

export interface PreviewParts {
  /** "You", a first name, or nothing. Drawn heavier than the line. */
  who: string | null;
  text: string;
}

/** The first word of a name, as the list says it: "Marco", not "Marco Lim". */
export function firstWord(name: string): string {
  return name.trim().split(/\s+/)[0] || name.trim();
}

export function previewParts(c: PreviewSource): PreviewParts {
  if (!c.lastMessage) return { who: null, text: 'No messages yet' };
  if (c.lastFromMe === true) return { who: 'You', text: c.lastMessage };
  if (c.isGroup && c.lastSender && c.lastSender.trim()) {
    return { who: firstWord(c.lastSender), text: c.lastMessage };
  }
  return { who: null, text: c.lastMessage };
}

/** The same line as one string, for a screen reader or a menu. */
export function previewLine(c: PreviewSource): string {
  const { who, text } = previewParts(c);
  return who ? `${who}: ${text}` : text;
}
