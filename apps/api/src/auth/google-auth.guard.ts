import { ExecutionContext, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthGuard } from '@nestjs/passport';
import type { Response } from 'express';

/** Where the browser is sent after the OAuth round trip, whether it worked or not. */
export const webUrl = (config: ConfigService) => (config.get<string>('WEB_URL') ?? 'http://localhost:3000').split(',')[0].trim();

/**
 * Google sign-in guard that keeps the user inside the app when things go wrong:
 *  - Google isn't configured on this server  -> /auth/callback?error=unavailable
 *  - the user cancels or Google/our validation rejects -> controller redirects to /auth/callback?error=failed
 * Without this, those cases would show a raw JSON error page on the API's domain.
 */
@Injectable()
export class GoogleAuthGuard extends AuthGuard('google') {
  constructor(private readonly config: ConfigService) {
    super();
  }

  canActivate(ctx: ExecutionContext) {
    if (!this.config.get<string>('GOOGLE_CLIENT_ID') || !this.config.get<string>('GOOGLE_CLIENT_SECRET')) {
      ctx.switchToHttp().getResponse<Response>().redirect(`${webUrl(this.config)}/auth/callback?error=unavailable`);
      return false;
    }
    return super.canActivate(ctx);
  }

  /** Never throw from here: a null user lets the controller redirect back to the app. */
  handleRequest<T>(_err: unknown, user: T | false) {
    return (user || null) as T;
  }
}
