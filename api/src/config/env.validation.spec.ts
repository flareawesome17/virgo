import { validateEnv, validateUploadWorkerEnv } from './env.validation';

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

describe('validateUploadWorkerEnv', () => {
  const given = {
    DATABASE_URL: 'postgresql://virgo@localhost/virgo',
    JWT_ACCESS_SECRET: 'a'.repeat(48),
    CORS_ORIGINS: 'https://web.virgo.ph',
    NODE_ENV: 'production',
  };

  it('needs the secret it checks sign-ins with, and none of the others', () => {
    expect(validateUploadWorkerEnv({ ...given, JWT_REFRESH_SECRET: '' })).toMatchObject(given);
  });

  it.each([
    ['DATABASE_URL', ''],
    ['JWT_ACCESS_SECRET', ''],
    ['JWT_ACCESS_SECRET', 'short'],
    ['CORS_ORIGINS', ''],
  ])('does not start with %s set to "%s"', (name, value) => {
    expect(() => validateUploadWorkerEnv({ ...given, [name]: value })).toThrow(name);
  });
});
