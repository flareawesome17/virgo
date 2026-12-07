/**
 * One CSV cell, safe to open in Excel, Numbers or Google Sheets.
 *
 * A cell starting with = + - @, a tab or a carriage return is read by a
 * spreadsheet as a formula, and some of what the console exports is typed by
 * anyone on the internet — a display name, a sign-in's User-Agent. So such a
 * cell gets a leading apostrophe, which the spreadsheet shows as text and
 * never runs. Real numbers are left alone: a negative balance is not a
 * formula, and a column of them should still add up.
 *
 * Then quoted when it holds a quote, comma or line break, quotes doubled.
 */
export function csvCell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return '';
  let text = String(value);
  if (typeof value !== 'number' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
