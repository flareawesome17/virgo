import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { IsIn, IsOptional, IsString, IsUUID, Matches, MaxLength } from 'class-validator';
import { Public } from '../auth/public.decorator';
import { AdminGuard, RequirePermission } from '../admin/admin.guard';
import {
  AppsService,
  type AppKind,
  type DownloadPlatform,
  type InstallPlatform,
} from './apps.service';

/** Versions and build numbers: short and plain. */
const PLAIN = /^[0-9A-Za-z][0-9A-Za-z.+_-]*$/;

class InstallDto {
  @IsUUID() installId!: string;

  @IsIn(['ios', 'android', 'windows', 'macos']) platform!: InstallPlatform;

  @IsOptional() @IsString() @MaxLength(40) @Matches(PLAIN) version?: string;

  @IsOptional() @IsString() @MaxLength(40) @Matches(PLAIN) build?: string;

  @IsOptional() @IsString() @MaxLength(80) @Matches(PLAIN) runtimeVersion?: string;
}

class DownloadClickDto {
  @IsIn(['android', 'windows', 'macos']) platform!: DownloadPlatform;

  @IsOptional() @IsString() @MaxLength(200) filename?: string;
}

/**
 * What the apps and virgo.ph report about themselves.
 *
 * Public, because an install is counted before anybody signs in, and anybody
 * can call them, so the numbers they feed are honest counts of what was
 * reported, not proof. Throttled per address so one script cannot inflate them
 * by much; nothing about the caller is stored.
 */
@Public()
@Controller('apps')
export class AppsController {
  constructor(private readonly apps: AppsService) {}

  /** An installed phone or desktop app, on launch. */
  @Throttle({ default: { limit: 20, ttl: 3_600_000 } })
  @HttpCode(204)
  @Post('installs')
  async install(@Body() dto: InstallDto): Promise<void> {
    await this.apps.recordInstall(dto);
  }

  /** A download button on virgo.ph. */
  @Throttle({ default: { limit: 20, ttl: 3_600_000 } })
  @HttpCode(204)
  @Post('download-clicks')
  async downloadClick(@Body() dto: DownloadClickDto): Promise<void> {
    await this.apps.recordDownloadClick(dto.platform, dto.filename);
  }
}

const KINDS: readonly AppKind[] = ['phone', 'desktop', 'web'];

// @Public() opts these routes out of the app's global JwtAuthGuard; AdminGuard
// is what admits them, as for every console route.
@Public()
@UseGuards(AdminGuard)
@Controller('admin/apps')
export class AdminAppsController {
  constructor(private readonly apps: AppsService) {}

  @RequirePermission('apps.read')
  @Get()
  summary() {
    return this.apps.summary();
  }

  /** Polled by the page every few seconds; read from memory, no query. */
  @RequirePermission('apps.read')
  @Get('online')
  online() {
    return this.apps.online();
  }

  @RequirePermission('apps.read')
  @Get('devices')
  devices(
    @Query('kind') kind?: string,
    @Query('online') online?: string,
    @Query('limit') limit?: string,
    @Query('offset') offset?: string,
  ) {
    return this.apps.devices({
      kind: KINDS.includes(kind as AppKind) ? (kind as AppKind) : undefined,
      onlineOnly: online === '1' || online === 'true',
      limit: Number(limit) || undefined,
      offset: Number(offset) || undefined,
    });
  }
}
