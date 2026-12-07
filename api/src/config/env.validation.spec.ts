import { validateEnv } from './env.validation';

/** The console's signing key must be its own. */
describe('validateEnv and ADMIN_JWT_SECRET', () => {
  const base = {
    DATABASE_URL: 'postgres://localhost/virgo',
    JWT_ACCESS_SECRET: 'a'.repeat(40),
    JWT_REFRESH_SECRET: 'b'.repeat(40),
    TWO_FACTOR_ENCRYPTION_KEY: 'c'.repeat(40),
  };

  it('accepts a console key of its own, or none', () => {
    expect(() => validateEnv({ ...base, ADMIN_JWT_SECRET: 'd'.repeat(40) })).not.toThrow();
    expect(() => validateEnv(base)).not.toThrow();
  });

  it.each(['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET', 'TWO_FACTOR_ENCRYPTION_KEY'] as const)(
    'refuses to start with the console key equal to %s',
    (key) => {
      expect(() => validateEnv({ ...base, ADMIN_JWT_SECRET: base[key] })).toThrow(
        `ADMIN_JWT_SECRET must be different from ${key}`,
      );
    },
  );
});
