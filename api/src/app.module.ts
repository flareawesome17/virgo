import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { ScheduleModule } from '@nestjs/schedule';
import { AlbumsModule } from './albums/albums.module';
import { AuthModule } from './auth/auth.module';
import { BillingModule } from './billing/billing.module';
import { EmailVerifiedGuard } from './auth/email-verified.guard';
import { JwtAuthGuard } from './auth/jwt-auth.guard';
import { CollaboratorsModule } from './collaborators/collaborators.module';
import { DatabaseExceptionFilter } from './common/filters/database-exception.filter';
import { CloudflareThrottlerGuard } from './common/guards/cloudflare-throttler.guard';
import { validateEnv } from './config/env.validation';
import { DatabaseModule } from './database/database.module';
import { FriendsModule } from './friends/friends.module';
import { HealthModule } from './health/health.module';
import { ProfilesModule } from './profiles/profiles.module';
import { HireModule } from './hire/hire.module';
import { HiringModule } from './hiring/hiring.module';
import { QuotaModule } from './quota/quota.module';
import { MailModule } from './mail/mail.module';
import { RealtimeModule } from './realtime/realtime.module';
import { RemindersModule } from './reminders/reminders.module';
import { SafetyModule } from './safety/safety.module';
import { ShowcasesModule } from './showcases/showcases.module';
import { ScheduleEventsModule } from './schedule-events/schedule-events.module';
import { StorageModule } from './storage/storage.module';
import { NotificationsModule } from './notifications/notifications.module';
import { DiscoverModule } from './discover/discover.module';
import { DownloadsModule } from './downloads/downloads.module';
import { AppsModule } from './apps/apps.module';
import { PhotoEditsModule } from './photo-edits/photo-edits.module';
import { ShootsModule } from './shoots/shoots.module';
import { PhotoPresetsModule } from './photo-presets/photo-presets.module';
import { MessagesModule } from './messages/messages.module';
import { ChatCardsModule } from './messages/cards/chat-cards.module';
import { ChatCrewModule } from './messages/crew/chat-crew.module';
import { LinkPreviewsModule } from './link-previews/link-previews.module';
import { WorkspaceActivityModule } from './workspaces/workspace-activity.module';
import { WorkspacesModule } from './workspaces/workspaces.module';
import { AdminModule } from './admin/admin.module';
import { VisitsModule } from './visits/visits.module';
import { BookingsModule } from './bookings/bookings.module';
import { PromosModule } from './promos/promos.module';
import { MoneyModule } from './money/money.module';
import { YearWrapModule } from './year-wrap/year-wrap.module';

@Module({
  imports: [
    BookingsModule,
    MoneyModule,
    YearWrapModule,
    AdminModule,
    VisitsModule,
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }),
    // The object form only to set the message: the apps show a 429's text
    // word for word, and the library's default is "ThrottlerException: Too
    // Many Requests". It carries no getTracker, so CloudflareThrottlerGuard's
    // own per-account tracker still applies.
    ThrottlerModule.forRoot({
      throttlers: [{ name: 'default', ttl: 60_000, limit: 120 }],
      errorMessage: 'Too many attempts. Please wait a while and try again.',
    }),
    // Drives the due-reminder sweep in NotificationsModule.
    ScheduleModule.forRoot(),
    DatabaseModule,
    QuotaModule,
    MailModule,
    RealtimeModule,
    SafetyModule,
    AuthModule,
    HealthModule,
    WorkspaceActivityModule,
    WorkspacesModule,
    AlbumsModule,
    ScheduleEventsModule,
    CollaboratorsModule,
    RemindersModule,
    FriendsModule,
    StorageModule,
    NotificationsModule,
    DiscoverModule,
    MessagesModule,
    ChatCardsModule,
    ChatCrewModule,
    LinkPreviewsModule,
    BillingModule,
    ProfilesModule,
    ShowcasesModule,
    HireModule,
    HiringModule,
    PromosModule,
    DownloadsModule,
    AppsModule,
    PhotoEditsModule,
    ShootsModule,
    PhotoPresetsModule,
  ],
  providers: [
    // Deny by default: every route requires a valid JWT unless it carries
    // @Public(). Adding an endpoint without thinking about auth yields a locked
    // endpoint, not an open one.
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    // After JwtAuthGuard: it needs request.user, which that one attaches.
    { provide: APP_GUARD, useClass: EmailVerifiedGuard },
    // Last, and that ordering is load-bearing: it buckets an authenticated
    // request by account, which needs the request.user that JwtAuthGuard
    // attaches. Move it above JwtAuthGuard and every signed-in caller silently
    // falls back to sharing one bucket per IP.
    { provide: APP_GUARD, useClass: CloudflareThrottlerGuard },
    { provide: APP_FILTER, useClass: DatabaseExceptionFilter },
  ],
})
export class AppModule {}
