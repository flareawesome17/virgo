/**
 * What another person is called when they never set a name.
 *
 * It used to be the part of their email before the @, which for most people
 * is their real name or an address that reaches them, and it went to anyone
 * who could see them at all: Nearby, chat, bookings, statements, profiles. A
 * name is something somebody chose to show; the email is not, so nothing
 * shown to other people is ever derived from it.
 *
 * Mail and screens about a person's own account may still use their email:
 * they already have it.
 */
export const NAMELESS = 'Virgo member';

/** A chosen name, or the neutral one. Blank counts as no name. */
export const shownName = (displayName: string | null | undefined): string =>
  displayName?.trim() || NAMELESS;

/**
 * The same rule in SQL, for `alias`.display_name. The alias is interpolated,
 * not bound, so it must be a table alias the calling class wrote itself.
 */
export const shownNameSql = (alias: string): string =>
  `coalesce(nullif(btrim(${alias}.display_name), ''), '${NAMELESS}')`;
