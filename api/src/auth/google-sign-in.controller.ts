import { Body, Controller, Get, Headers, HttpCode, Post, Query, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { GoogleClaimDto, GoogleStartDto } from './dto/auth.dto';
import { GoogleSignInService, type GoogleAnswer } from './google-sign-in.service';
import { Public } from './public.decorator';

/**
 * Sign in with Google, from the web, the desktop app and the phones. See
 * GoogleSignInService for the whole trip.
 */
@Controller('auth/google')
export class GoogleSignInController {
  constructor(private readonly google: GoogleSignInService) {}

  /** Whether the button is shown. Off until the server has a Google client. */
  @Public()
  @Get()
  availability() {
    return { available: this.google.available() };
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(200)
  @Post('start')
  start(@Body() dto: GoogleStartDto) {
    return this.google.start(dto.surface);
  }

  /**
   * Google sending the person's browser back. Answered with a redirect,
   * whatever happened, so they always land somewhere.
   *
   * The query is read field by field rather than through a DTO: Google adds
   * what it likes (scope, authuser, prompt, hd), and a field it adds one day
   * must not turn every sign-in into a 400.
   */
  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Get('callback')
  async callback(
    @Query() query: Record<string, unknown>,
    @Res() res: Response,
    @Headers('user-agent') userAgent?: string,
    @Headers('cf-ipcountry') country?: string,
    @Headers('cf-connecting-ip') ip?: string,
  ) {
    const answer: GoogleAnswer = {
      state: query?.state,
      code: query?.code,
      error: query?.error,
    };
    const to = await this.google.callback(answer, { userAgent, country, ip });
    res.setHeader('Cache-Control', 'no-store');
    // The address Google sent the browser to carries its code: no page the
    // person goes on to should be told it.
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.redirect(303, to);
  }

  @Public()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @HttpCode(200)
  @Post('claim')
  claim(
    @Body() dto: GoogleClaimDto,
    @Headers('user-agent') userAgent?: string,
    @Headers('origin') origin?: string,
    @Headers('cf-ipcountry') country?: string,
    @Headers('cf-connecting-ip') ip?: string,
  ) {
    return this.google.claim(dto.attempt, dto.secret, dto.code, {
      unpause: dto.unpause === true,
      userAgent,
      origin,
      country,
      ip,
    });
  }
}
