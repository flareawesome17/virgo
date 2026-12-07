/**
 * A file's own name, made safe to put after a folder on this phone.
 *
 * The name comes from whoever uploaded the file, so it can be anything. Every
 * character outside letters, digits, `.`, `_` and `-` becomes `_`, which takes
 * out `/`; but `.` and `..` survive that, and after a folder they are the
 * folder itself and the one above it. A file named `.` saved from the album
 * grid was downloaded to the cache folder and then deleted, and the cache
 * went with it, queued uploads' copies and all. A name made only of dots, or
 * nothing at all, becomes `file` plus an extension for its type, so Photos
 * still knows what it is.
 *
 * Kept to MAX_LENGTH characters, its extension kept: past 255 bytes both
 * phones refuse to create the file.
 */
export const MAX_LENGTH = 120;

export function safeFileName(name: string | null | undefined, contentType?: string | null): string {
  const cleaned = (name ?? '').replace(/[^a-z0-9._-]/gi, '_');
  if (/^\.*$/.test(cleaned)) return `file${extensionFor(contentType)}`;
  if (cleaned.length <= MAX_LENGTH) return cleaned;
  const dot = cleaned.lastIndexOf('.');
  // An extension worth keeping is short; a dot early on is just part of the name.
  const ext = dot > 0 && cleaned.length - dot <= 10 ? cleaned.slice(dot) : '';
  return cleaned.slice(0, MAX_LENGTH - ext.length) + ext;
}

/** `.jpg` for image/jpeg, `.mov` for video/quicktime; nothing when unknown. */
function extensionFor(contentType: string | null | undefined): string {
  const subtype = (contentType ?? '').split(';')[0].trim().toLowerCase().split('/')[1] ?? '';
  const known: Record<string, string> = { jpeg: 'jpg', quicktime: 'mov', 'svg+xml': 'svg' };
  const ext = known[subtype] ?? subtype.replace(/[^a-z0-9]/g, '');
  return ext ? `.${ext}` : '';
}
