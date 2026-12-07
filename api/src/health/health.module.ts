import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module';
import { BillingModule } from '../billing/billing.module';
import { HealthController } from './health.controller';

@Module({
  // DatabaseModule and MailModule are global; BillingModule is not, because
  // only this controller and the billing routes need it.
  // AdminModule for AdminGuard's AdminAuthService: the mail and billing
  // checks are the console's.
  imports: [BillingModule, AdminModule],
  controllers: [HealthController],
})
export class HealthModule {}
