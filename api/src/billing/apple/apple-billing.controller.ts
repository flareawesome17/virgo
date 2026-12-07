import {
  Body,
  Controller,
  HttpCode,
  Logger,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { VerificationException, VerificationStatus } from '@apple/app-store-server-library';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsString, MaxLength } from 'class-validator';
import { CurrentUser } from '../../auth/current-user.decorator';
import { Public } from '../../auth/public.decorator';
import { AppleBillingService } from './apple-billing.service';

export class AppleTransactionsDto {
  /**
   * Signed transactions exactly as StoreKit handed them to the app (each one's
   * jwsRepresentation). About six kilobytes each, so ten stay well inside the
   * JSON body limit; the app sends more than that in batches.
   */
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(20_000, { each: true })
  transactions!: string[];
}

export class AppleNotificationDto {
  @IsString()
  @MaxLength(200_000)
  signedPayload!: string;
}

@Controller('billing/apple')
export class AppleBillingController {
  private readonly logger = new Logger(AppleBillingController.name);

  constructor(private readonly apple: AppleBillingService) {}

  /**
   * The iPhone app's report of what StoreKit says this person has bought:
   * after a purchase, after Restore, and at launch. Grants only what Apple's
   * signature confirms, and only to the account the purchase was made on.
   */
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @HttpCode(200)
  @Post('transactions')
  claim(@CurrentUser('id') userId: string, @Body() dto: AppleTransactionsDto) {
    return this.apple.claim(userId, dto.transactions);
  }

  /**
   * App Store Server Notifications, version 2. The URL App Store Connect
   * sends them to (App Information → App Store Server Notifications), for
   * both production and the sandbox.
   *
   * Public: Apple has no session. Its signature is the authentication, and
   * nothing happens before it is checked. A bad one is a 401 and stays one; a
   * failure on this side is a 5xx, which Apple retries for days.
   *
   * Throttled, generously. Checking a signature means walking a certificate
   * chain, and unthrottled anyone could make the server do that as fast as
   * they could send bodies. Apple sends one notification per subscription
   * event and retries slowly, nowhere near this.
   */
  @Public()
  @Throttle({ default: { limit: 300, ttl: 60_000 } })
  @HttpCode(200)
  @Post('notifications')
  async notify(@Body() dto: AppleNotificationDto): Promise<{ received: true }> {
    try {
      await this.apple.notify(dto.signedPayload);
    } catch (err) {
      if (
        err instanceof VerificationException &&
        err.status !== VerificationStatus.RETRYABLE_VERIFICATION_FAILURE
      ) {
        this.logger.warn(`Refused an App Store notification: ${String(err)}`);
        throw new UnauthorizedException('Bad signature');
      }
      throw err;
    }
    return { received: true };
  }
}
