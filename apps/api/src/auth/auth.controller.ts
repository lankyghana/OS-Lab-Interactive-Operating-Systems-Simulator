import { BadRequestException, Body, Controller, Get, HttpCode, Inject, Post, Req, Res, UnauthorizedException, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import type { User } from '@prisma/client';
import { AuthService } from './auth.service';
import { GoogleAuthGuard, webUrl } from './google-auth.guard';
import { LoginDto, RegisterDto } from './dto';
import { AuthRateLimiter } from './auth-rate-limiter';

@Controller('auth')
export class AuthController {
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(ConfigService) private readonly config: ConfigService,
    @Inject(AuthRateLimiter) private readonly limiter: AuthRateLimiter,
  ) {}

  // Limits live in AuthRateLimiter: generous per IP (classrooms share one), strict per account.
  @Post('register')
  register(@Body() dto: RegisterDto, @Req() req: Request) {
    this.limiter.assertRegisterAllowed(req.ip, dto.email);
    return this.auth.register(dto);
  }

  @Post('login')
  @HttpCode(200)
  async login(@Body() dto: LoginDto, @Req() req: Request) {
    this.limiter.assertLoginAllowed(req.ip, dto.email);
    try {
      const result = await this.auth.login(dto);
      this.limiter.loginSucceeded(dto.email);
      return result;
    } catch (err) {
      // Wrong password, unknown email or a Google-only account all count as a failed guess; a busy server (503) does not.
      if (err instanceof UnauthorizedException || err instanceof BadRequestException) this.limiter.loginFailed(req.ip, dto.email);
      throw err;
    }
  }

  /** Starts the Google OAuth flow. */
  @Get('google')
  @UseGuards(GoogleAuthGuard)
  google() {
    /* redirected by passport */
  }

  /** Google redirects here; we hand a JWT to the frontend in the URL fragment (never sent to servers). */
  @Get('google/callback')
  @UseGuards(GoogleAuthGuard)
  googleCallback(@Req() req: Request, @Res() res: Response) {
    const web = webUrl(this.config);
    // Cancelled on Google's screen, or rejected (e.g. unverified email): go back to the app, not to a JSON error.
    if (!req.user) return res.redirect(`${web}/auth/callback?error=failed`);
    const token = this.auth.tokenFor(req.user as User);
    res.redirect(`${web}/auth/callback#token=${encodeURIComponent(token)}`);
  }
}
