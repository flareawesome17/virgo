import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { Public } from '../auth/public.decorator';
import { DatabaseService } from '../database/database.service';

/**
 * For the health check of a worker that answers requests. The API's own has
 * mail and billing to ask after.
 */
@SkipThrottle()
@Controller('health')
export class WorkerHealthController {
  constructor(private readonly db: DatabaseService) {}

  @Public()
  @Get()
  async health(): Promise<{ status: string }> {
    if (!(await this.db.ping())) throw new ServiceUnavailableException({ status: 'degraded' });
    return { status: 'ok' };
  }
}
