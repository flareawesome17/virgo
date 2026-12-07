import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { AuthModule } from '../auth/auth.module';
import { MailModule } from '../mail/mail.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { StorageModule } from '../storage/storage.module';
import { ShowcasesModule } from '../showcases/showcases.module';
import { AdminAccountsService } from './admin-accounts.service';
import { AdminAuthService } from './admin-auth.service';
import { AdminCustomersController } from './admin-customers.controller';
import { AdminCustomersService } from './admin-customers.service';
import { AdminRolesService } from './admin-roles.service';
import { AdminSecurityController } from './admin-security.controller';
import { AdminSecurityService } from './admin-security.service';
import { AdminSeedService } from './admin-seed.service';
import { AdminAuthController, AdminController } from './admin.controller';
import { AdminGuard } from './admin.guard';
import { AdminService } from './admin.service';
import { AuditService } from './audit.service';
import { PresenceService } from './presence.service';
import { AdminSupportController, SupportController } from './support.controller';
import { AdminModerationController } from './moderation.controller';
import { ModerationService } from './moderation.service';
import { AdminOutreachController } from './outreach.controller';
import { OutreachService } from './outreach.service';
import { SupportService } from './support.service';
import { VisitsModule } from '../visits/visits.module';
import { VisitsService } from '../visits/visits.service';
import { PromosModule } from '../promos/promos.module';
import { AdminPromosController } from '../promos/admin-promos.controller';
import { AppsModule } from '../apps/apps.module';
import { AdminAppsController } from '../apps/apps.controller';

/**
 * The management console's API.
 *
 * Self-contained on purpose. It reads across the platform's tables, but it
 * shares no authentication with the app: its own accounts, its own signing
 * key, its own guard. Nothing here is exported, so no app module can
 * accidentally acquire an admin capability by injecting one of these services.
 *
 * `JwtModule.register({})` mirrors the auth module — the secret is passed per
 * call rather than configured once, which is what lets this module sign with a
 * different key from the app's.
 */
@Module({
  imports: [
    JwtModule.register({}),
    // Customer 360 sends the app's own reset and verification emails and
    // deletes through the app's own path, rather than keeping copies.
    AuthModule,
    StorageModule,
    // ShowcaseMediaService: hiding a post or suspending its author moves the
    // post's copies out of the public bucket.
    ShowcasesModule,
    MailModule,
    NotificationsModule,
    VisitsModule,
    // For AdminPromosController below: the promo routes are console routes, so
    // they are registered here to inherit this module's guard and audit log
    // rather than reimplementing either inside PromosModule.
    PromosModule,
    // The Apps page's routes, for the same reason as the promos above.
    AppsModule,
  ],
  controllers: [
    AdminAuthController,
    AdminController,
    AdminSecurityController,
    AdminCustomersController,
    AdminSupportController,
    SupportController,
    AdminModerationController,
    AdminOutreachController,
    AdminPromosController,
    AdminAppsController,
  ],
  providers: [
    AdminAuthService,
    AdminSeedService,
    AdminAccountsService,
    AdminService,
    AdminGuard,
    AuditService,
    SupportService,
    ModerationService,
    OutreachService,
    AdminSecurityService,
    AdminRolesService,
    PresenceService,
    AdminCustomersService,
  ],
  // For AdminGuard on routes outside this module (HealthController).
  exports: [AdminAuthService],
})
export class AdminModule {}
