import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import type { JwtPayload } from './auth.service';

export interface AuthenticatedUser {
  id: string;
  email: string;
  /** The refresh-token family the token came from; see JwtPayload.sid. */
  sessionId?: string;
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy, 'jwt') {
  constructor(config: ConfigService) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: config.getOrThrow<string>('JWT_ACCESS_SECRET'),
    });
  }

  /**
   * Whatever this returns becomes `request.user`. No database lookup on purpose:
   * the signature already proves the claims are ours, and a per-request query
   * would put the database on the hot path of every authenticated call. The
   * trade-off is that a deleted user's access token stays valid until it
   * expires — bounded by JWT_ACCESS_TTL, 15 minutes by default.
   */
  validate(payload: JwtPayload & { aud?: unknown }): AuthenticatedUser {
    // The app signs its access tokens with no audience, and every token the
    // console signs names one. A secret shared between the two by mistake
    // (validateEnv refuses that at boot) still could not make a console token
    // a session here.
    if (payload.aud !== undefined) throw new UnauthorizedException();
    return { id: payload.sub, email: payload.email, sessionId: payload.sid };
  }
}
