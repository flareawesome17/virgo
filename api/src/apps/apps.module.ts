import { Module } from '@nestjs/common';
import { DownloadsModule } from '../downloads/downloads.module';
import { AppsController } from './apps.controller';
import { AppsService } from './apps.service';

/**
 * Installs, download clicks and devices, for the console's Apps page.
 *
 * Kept out of AdminModule for the reason VisitsModule is: the apps and
 * virgo.ph write here through public routes, which must not depend on the
 * console's authentication. The console's routes (AdminAppsController) are
 * registered in AdminModule, behind its guard, and read through the export.
 */
@Module({
  imports: [DownloadsModule],
  controllers: [AppsController],
  providers: [AppsService],
  exports: [AppsService],
})
export class AppsModule {}
