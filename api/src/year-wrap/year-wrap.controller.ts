import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../auth/current-user.decorator';
import { ShareYearDto, YearPictureDto } from './dto/year-picture.dto';
import { YearWrapService } from './year-wrap.service';

/** "Your 2026" (boards 373 to 379). Only ever the signed-in person's own year. */
@Controller('me/year-wrap/2026')
export class YearWrapController {
  constructor(private readonly wraps: YearWrapService) {}

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Get()
  get(@CurrentUser('id') userId: string) {
    return this.wraps.get(userId);
  }

  /**
   * The picture, as text in JSON: the apps already send their sign-in with
   * every JSON request, which an image tag or a file download would not.
   */
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @HttpCode(200)
  @Post('picture')
  async picture(@CurrentUser('id') userId: string, @Body() dto: YearPictureDto) {
    const picture = await this.wraps.picture(userId, dto.fileKeys);
    return { base64: picture.toString('base64'), contentType: 'image/jpeg' };
  }

  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('share')
  share(@CurrentUser('id') userId: string, @Body() dto: ShareYearDto) {
    return this.wraps.share(userId, dto.fileKeys, dto.caption);
  }
}
