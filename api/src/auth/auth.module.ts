import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { AppleIdentityService } from './apple-identity.service';
import { AppleTokensService } from './apple-tokens.service';
import { AppleWebController } from './apple-web.controller';
import { AppleWebService } from './apple-web.service';
import { GoogleIdentityService } from './google-identity.service';
import { GoogleSignInController } from './google-sign-in.controller';
import { GoogleSignInService } from './google-sign-in.service';
import { AccountService } from './account.service';
import { AccountFlowsService } from './account-flows.service';
import { AuthTokensService } from './auth-tokens.service';
import { JwtStrategy } from './jwt.strategy';
import { StorageModule } from '../storage/storage.module';
import { PromosModule } from '../promos/promos.module';
import { BillingModule } from '../billing/billing.module';
import { UsersRepository } from './users.repository';
import { TwoFactorService } from './two-factor.service';
import { ReauthService } from './reauth.service';
import { SessionsController } from './sessions.controller';
import { SessionsRepository } from './sessions.repository';
import { SessionsService } from './sessions.service';

@Module({
  imports: [
    ConfigModule,
    PassportModule.register({ defaultStrategy: 'jwt' }),
    // Secrets are passed per-sign call in AuthService so access and refresh
    // paths cannot accidentally share one.
    JwtModule.register({}),
    // Deleting an account has to empty its bucket objects too, or they are
    // stranded — paid for, unreachable, and impossible to find again.
    StorageModule,
    // Signup records who referred an account; verifying the address is what
    // pays them. Both halves of a referral live in this module's flows.
    PromosModule,
    // Deleting an account cancels its auto-renewing plan first, or PayMongo
    // keeps charging a card with no account left to stop it from.
    BillingModule,
  ],
  controllers: [AuthController, AppleWebController, GoogleSignInController, SessionsController],
  providers: [
    AuthService,
    AppleIdentityService,
    AppleWebService,
    AppleTokensService,
    GoogleIdentityService,
    GoogleSignInService,
    AccountService,
    AccountFlowsService,
    AuthTokensService,
    JwtStrategy,
    UsersRepository,
    TwoFactorService,
    ReauthService,
    SessionsRepository,
    SessionsService,
  ],
  // The console reuses these rather than keeping copies: a reset email, a
  // verification link and a deletion from the console must be exactly the
  // ones the app sends and does.
  // ReauthService: deleting a workspace or an album asks for the password again.
  exports: [AuthService, AccountService, AccountFlowsService, UsersRepository, ReauthService],
})
export class AuthModule {}
