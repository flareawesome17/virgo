import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import {
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  MaxLength,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';
import { CurrentUser } from '../auth/current-user.decorator';
import { BookingsService } from './bookings.service';
import { IsCalendarDate } from '../common/validators/calendar-date';

/**
 * Editing the terms.
 *
 * Every field optional, and `undefined` means "leave it alone" — distinct from
 * `null`, which clears one. Without that distinction a client sending a patch
 * for the rate would silently wipe the notes.
 */
class UpdateBookingDto {
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(120)
  role?: string | null;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  // A past date is refused in the service, and only when the date changed:
  // the rest of an old booking's terms can still be corrected.
  @IsCalendarDate()
  eventDate?: string | null;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(200)
  location?: string | null;

  /**
   * Centavos, so 15000 pesos is 1_500_000. At most ₱500,000, the most a role
   * can be posted at: past an int's range it was a server error.
   */
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsInt()
  @Min(0)
  @Max(50_000_000)
  rateMinor?: number | null;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(2000)
  notes?: string | null;
}

/**
 * Confirming. Empty from an app too old to know about the field, which
 * confirms as it always did.
 */
class ConfirmBookingDto {
  /** The booking's updatedAt as the screen showing the terms read it. */
  @IsOptional()
  @IsISO8601({ strict: true })
  expectedUpdatedAt?: string;
}

class CancelBookingDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

/**
 * Bookings — what the two of them actually agreed.
 *
 * Every route is scoped by participation inside the service, never by id
 * alone: a booking id must not be enough to read what two other people agreed
 * and what it pays.
 */
@Controller('bookings')
export class BookingsController {
  constructor(private readonly bookings: BookingsService) {}

  @Get()
  list(@CurrentUser('id') userId: string) {
    return this.bookings.list(userId);
  }

  @Get(':id')
  byId(@CurrentUser('id') userId: string, @Param('id') id: string) {
    return this.bookings.byId(userId, id);
  }

  /** Either side, while it is not cancelled. Clears both confirmations. */
  @HttpCode(200)
  @Patch(':id')
  update(
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
    @Body() dto: UpdateBookingDto,
  ) {
    return this.bookings.update(userId, id, dto);
  }

  @HttpCode(200)
  @Post(':id/confirm')
  confirm(
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
    @Body() dto: ConfirmBookingDto,
  ) {
    return this.bookings.confirm(userId, id, dto?.expectedUpdatedAt);
  }

  @HttpCode(200)
  @Post(':id/cancel')
  cancel(
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
    @Body() dto: CancelBookingDto,
  ) {
    return this.bookings.cancel(userId, id, dto.reason);
  }
}
