import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Public } from '../../auth/public.decorator';
import { PublicOnlyGuard } from './public-only.guard';

class Routes {
  @Public()
  open() {}
  locked() {}
}

describe('PublicOnlyGuard', () => {
  const allows = (handler: () => void) =>
    new PublicOnlyGuard(new Reflector()).canActivate({
      getHandler: () => handler,
      getClass: () => Routes,
    } as unknown as ExecutionContext);

  it('refuses a route that does not say it is public', () => {
    expect(allows(Routes.prototype.open)).toBe(true);
    expect(allows(Routes.prototype.locked)).toBe(false);
  });
});
