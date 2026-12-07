import { UnauthorizedException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { JwtStrategy } from './jwt.strategy';

/**
 * The app's access tokens carry no audience; every token the console signs
 * names one. One with an audience is never a session here.
 */
describe('JwtStrategy.validate', () => {
  const strategy = new JwtStrategy({
    getOrThrow: () => 'a-test-secret-that-is-long-enough-to-sign-with',
  } as unknown as ConfigService);

  it('accepts an app token', () => {
    expect(strategy.validate({ sub: 'user-1', email: 'mika@example.com', sid: 's' })).toEqual({
      id: 'user-1',
      email: 'mika@example.com',
      sessionId: 's',
    });
  });

  it('refuses a token made out to an audience, as the console’s are', () => {
    expect(() =>
      strategy.validate({ sub: 'admin-1', email: 'staff@virgo.ph', aud: 'virgo-admin' }),
    ).toThrow(UnauthorizedException);
  });
});
