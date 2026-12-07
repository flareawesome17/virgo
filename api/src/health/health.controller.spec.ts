import { GUARDS_METADATA } from '@nestjs/common/constants';
import { AdminGuard, PERMISSION_KEY } from '../admin/admin.guard';
import { IS_PUBLIC_KEY } from '../auth/public.decorator';
import { HealthController } from './health.controller';

/**
 * Which health checks answer whom.
 *
 * The mail and billing checks repeat the server's own error text and open a
 * session with SMTP2GO or PayMongo on every call, so they are the console's:
 * any signed-in app account could call them before. The liveness and version
 * routes stay open, because the deploy and the apps read them.
 */
const routes = HealthController.prototype as unknown as Record<string, () => unknown>;
const meta = (key: string, route: string) => Reflect.getMetadata(key, routes[route]) as unknown;

describe('HealthController access', () => {
  it.each(['mailHealth', 'billingHealth'])('%s needs a console session with system.read', (route) => {
    // Public skips the app's own JWT guard, so AdminGuard alone decides.
    expect(meta(IS_PUBLIC_KEY, route)).toBe(true);
    expect(meta(GUARDS_METADATA, route)).toEqual([AdminGuard]);
    expect(meta(PERMISSION_KEY, route)).toBe('system.read');
  });

  it('leaves the version open to the apps', () => {
    expect(meta(IS_PUBLIC_KEY, 'version')).toBe(true);
    expect(meta(GUARDS_METADATA, 'version')).toBeUndefined();
  });
});
