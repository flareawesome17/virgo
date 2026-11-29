import { Body, Controller, Get, Headers, HttpCode, Post, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { AppleWebClaimDto, AppleWebStartDto } from './dto/auth.dto';
import { AppleWebService, type AppleWebAnswer } from './apple-web.service';
import { Public } from './public.decorator';

/**
 * Sign in with Apple from a browser. See AppleWebService for the whole trip.
 */
@Controller('auth/apple/web')
export class AppleWebController {
  constructor(private readonly appleWeb: AppleWebService) {}

  /** Whether the button is shown. Off until the server has a Services ID. */
  @Public()
  @Get()
  availability() {
    return { available: this.appleWeb.available() };
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(200)
  @Post('start')
  start(@Body() dto: AppleWebStartDto) {
    return this.appleWeb.start(dto.surface);
  }

  /**
   * Apple's form post, from the person's browser. Answered with a redirect,
   * whatever happened, so they always land on a page.
   *
   * The body is read field by field rather than through a DTO: Apple decides
   * what it posts, and a field it adds one day must not turn every sign-in
   * into a 400.
   */
  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('callback')
  async callback(
    @Body() body: Record<string, unknown>,
    @Res() res: Response,
    @Headers('user-agent') userAgent?: string,
    @Headers('cf-ipcountry') country?: string,
    @Headers('cf-connecting-ip') ip?: string,
  ) {
    const answer: AppleWebAnswer = {
      state: body?.state,
      id_token: body?.id_token,
      user: body?.user,
      error: body?.error,
    };
    const to = await this.appleWeb.callback(answer, { userAgent, country, ip });
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.redirect(303, to);
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(200)
  @Post('claim')
  claim(
    @Body() dto: AppleWebClaimDto,
    @Headers('user-agent') userAgent?: string,
    @Headers('origin') origin?: string,
    @Headers('cf-ipcountry') country?: string,
    @Headers('cf-connecting-ip') ip?: string,
  ) {
    return this.appleWeb.claim(dto.attempt, dto.secret, dto.code, {
      unpause: dto.unpause === true,
      userAgent,
      origin,
      country,
      ip,
    });
  }
}
