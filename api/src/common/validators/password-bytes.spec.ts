import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { RegisterDto } from '../../auth/dto/auth.dto';
import { fitsBcrypt } from './password-bytes';

/** bcrypt reads 72 bytes; the limit is counted in bytes where a password is set. */
describe('fitsBcrypt', () => {
  it('takes 72 ASCII characters, not 73', () => {
    expect(fitsBcrypt('a'.repeat(72))).toBe(true);
    expect(fitsBcrypt('a'.repeat(73))).toBe(false);
  });

  it('counts accents and emoji by their bytes', () => {
    // 40 characters, 80 bytes: passed the old character check, half ignored.
    expect(fitsBcrypt('é'.repeat(40))).toBe(false);
    expect(fitsBcrypt('é'.repeat(36))).toBe(true);
    expect(fitsBcrypt('🔒'.repeat(18))).toBe(true);
    expect(fitsBcrypt('🔒'.repeat(19))).toBe(false);
  });

  it('refuses what is not a string', () => {
    expect(fitsBcrypt(undefined)).toBe(false);
    expect(fitsBcrypt(72)).toBe(false);
  });
});

describe('RegisterDto password', () => {
  const errors = (password: string) =>
    validateSync(plainToInstance(RegisterDto, { email: 'mika@example.com', password, name: 'Mika' }))
      .filter((e) => e.property === 'password');

  it('refuses a password past 72 bytes, with a message that says so', () => {
    const [error] = errors('é'.repeat(40));
    expect(Object.values(error?.constraints ?? {})).toEqual([
      'Password is too long. Use at most 72 characters, fewer with accents or emoji.',
    ]);
  });

  it('accepts one that fits', () => {
    expect(errors('correct horse battery staple')).toEqual([]);
  });
});
