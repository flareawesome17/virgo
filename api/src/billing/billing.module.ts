import { Module } from '@nestjs/common';
import { AppleBillingController } from './apple/apple-billing.controller';
import { AppleBillingService } from './apple/apple-billing.service';
import { AppleStoreClient } from './apple/apple-store.client';
import { BillingController } from './billing.controller';
import { BillingService } from './billing.service';
import { BillingWebhookController } from './billing-webhook.controller';
import { BillingSweepService } from './billing-sweep.service';
import { PayMongoClient } from './paymongo.client';

@Module({
  controllers: [BillingController, BillingWebhookController, AppleBillingController],
  providers: [
    BillingService,
    PayMongoClient,
    BillingSweepService,
    AppleStoreClient,
    AppleBillingService,
  ],
  // Exported so the health endpoint can report whether the PayMongo account
  // can actually take a subscription.
  exports: [BillingService],
})
export class BillingModule {}
