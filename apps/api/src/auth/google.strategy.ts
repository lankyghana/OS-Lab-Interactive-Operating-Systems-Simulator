import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { Strategy, type Profile, type StrategyOptions } from 'passport-google-oauth20';
import { AuthService } from './auth.service';
import { CookieStateStore } from './oauth-state.store';

@Injectable()
export class GoogleStrategy extends PassportStrategy(Strategy, 'google') {
  constructor(
    @Inject(ConfigService) config: ConfigService,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {
    super({
      clientID: config.get<string>('GOOGLE_CLIENT_ID') || 'not-configured',
      clientSecret: config.get<string>('GOOGLE_CLIENT_SECRET') || 'not-configured',
      callbackURL: config.get<string>('GOOGLE_CALLBACK_URL') ?? 'http://localhost:4000/auth/google/callback',
      scope: ['email', 'profile'],
      // Binds the round trip to the browser that started it (see CookieStateStore). passport-oauth2 picks the call
      // shape from the store's argument count (store(req, cb) / verify(req, state, cb)), which its typings can't express.
      store: new CookieStateStore() as never,
    } satisfies StrategyOptions);
  }

  async validate(_access: string, _refresh: string, profile: Profile) {
    // Only a verified address may identify (or be linked to) an account.
    const email = profile.emails?.find((e) => e.verified)?.value;
    if (!email) throw new UnauthorizedException('Your Google email address is not verified.');
    return this.auth.findOrCreateGoogleUser({
      googleId: profile.id,
      email,
      name: profile.displayName || email.split('@')[0],
      avatarUrl: profile.photos?.[0]?.value ?? null,
    });
  }
}
