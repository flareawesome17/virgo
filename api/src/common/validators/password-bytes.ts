import { registerDecorator, type ValidationOptions } from 'class-validator';

/**
 * bcrypt reads at most 72 bytes of a password and ignores the rest.
 *
 * The limit was checked in characters, and a character outside ASCII is two
 * to four bytes in UTF-8: a password of 40 accented letters or emoji passed
 * the check, and everything past its 72nd byte was silently not part of the
 * password at all. Counting bytes when a password is set means the password
 * someone chose is the password that protects the account.
 *
 * Only where a password is set. A sign-in or a confirm field keeps its
 * character limit, so a password set before this still signs in.
 */
export const PASSWORD_MAX_BYTES = 72;

export function fitsBcrypt(value: unknown): boolean {
  return typeof value === 'string' && Buffer.byteLength(value, 'utf8') <= PASSWORD_MAX_BYTES;
}

export function FitsBcrypt(options: ValidationOptions = {}) {
  return (object: object, propertyName: string) =>
    registerDecorator({
      name: 'fitsBcrypt',
      target: object.constructor,
      propertyName,
      options: {
        message: 'Password is too long. Use at most 72 characters, fewer with accents or emoji.',
        ...options,
      },
      validator: { validate: fitsBcrypt },
    });
}
