import { Injectable, Logger } from '@nestjs/common';
import { normalizeIp } from '@nestjs/throttler';
import { envInt } from '../common/env';
import { RateLimitException } from '../common/rate-limit.exception';
import { WindowCounter } from '../common/window-counter';
import { canonicalEmail } from './email';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/**
 * Sign-in and registration limits, tuned for classrooms: many students share one public IP, so the
 * per-IP allowances are generous, and the real brake on password guessing is per *account*.
 * Override any of them without a rebuild through the environment (restart the app after changing).
 */
export interface AuthLimits {
  /** Sign-in attempts of any outcome per IP per minute. Bounds CPU spent hashing for one network. */
  loginPerIpPerMinute: number;
  /** Failed sign-ins per IP per 15 minutes. Slows one network spraying many accounts. */
  loginFailuresPerIp15Min: number;
  /** Failed sign-ins per account (canonical email) per 15 minutes. Checked before any hashing. */
  loginFailuresPerAccount15Min: number;
  /** Registrations per IP per hour. */
  registerPerIpPerHour: number;
  /** Registration attempts per account (canonical email) per hour. */
  registerPerAccountPerHour: number;
}

export const loadAuthLimits = (env: NodeJS.ProcessEnv = process.env): AuthLimits => ({
  loginPerIpPerMinute: envInt('RATE_LIMIT_LOGIN_PER_IP_PER_MINUTE', 120, env),
  loginFailuresPerIp15Min: envInt('RATE_LIMIT_LOGIN_FAILURES_PER_IP', 200, env),
  loginFailuresPerAccount15Min: envInt('RATE_LIMIT_LOGIN_FAILURES_PER_ACCOUNT', 10, env),
  registerPerIpPerHour: envInt('RATE_LIMIT_REGISTER_PER_IP_PER_HOUR', 200, env),
  registerPerAccountPerHour: envInt('RATE_LIMIT_REGISTER_PER_ACCOUNT_PER_HOUR', 5, env),
});

@Injectable()
export class AuthRateLimiter {
  private readonly log = new Logger(AuthRateLimiter.name);
  private warnedNoIp = false;
  readonly limits: AuthLimits;

  private readonly loginIp: WindowCounter;
  private readonly loginFailIp: WindowCounter;
  private readonly loginFailAccount: WindowCounter;
  private readonly registerIp: WindowCounter;
  private readonly registerAccount: WindowCounter;

  constructor(limits: AuthLimits = loadAuthLimits(), now: () => number = Date.now) {
    this.limits = limits;
    this.loginIp = new WindowCounter(MINUTE, 50_000, now);
    this.loginFailIp = new WindowCounter(15 * MINUTE, 50_000, now);
    this.loginFailAccount = new WindowCounter(15 * MINUTE, 50_000, now);
    this.registerIp = new WindowCounter(HOUR, 50_000, now);
    this.registerAccount = new WindowCounter(HOUR, 50_000, now);
  }

  /**
   * The key for a client address, or null when the server cannot tell who is calling (see TRUST_PROXY).
   * IPv6 visitors are grouped by /64, since one household rotates through that whole range.
   */
  private ipKey(ip: string | undefined): string | null {
    if (!ip) {
      if (!this.warnedNoIp) {
        this.warnedNoIp = true;
        this.log.warn('Client IP address is unavailable, so per-IP limits are off and only per-account limits apply. Set TRUST_PROXY (docs/DEPLOY-CPANEL.md).');
      }
      return null;
    }
    return normalizeIp(ip);
  }

  private deny(message: string, retryAfterSeconds: number): never {
    throw new RateLimitException(message, retryAfterSeconds);
  }

  /** Call before looking at the password. Throws 429 if this network or account is over its allowance. */
  assertLoginAllowed(ip: string | undefined, email: string) {
    const ipk = this.ipKey(ip);
    if (ipk) {
      if (this.loginIp.hit(ipk) > this.limits.loginPerIpPerMinute) {
        this.deny('Too many sign-in attempts from this network. Please wait a moment and try again.', this.loginIp.retryAfterSeconds(ipk));
      }
      if (this.loginFailIp.peek(ipk) >= this.limits.loginFailuresPerIp15Min) {
        this.deny('Too many failed sign-in attempts from this network. Please wait a few minutes and try again.', this.loginFailIp.retryAfterSeconds(ipk));
      }
    }
    const account = canonicalEmail(email);
    if (this.loginFailAccount.peek(account) >= this.limits.loginFailuresPerAccount15Min) {
      this.deny('Too many failed sign-in attempts for this account. Please wait a few minutes and try again, or use “Continue with Google”.', this.loginFailAccount.retryAfterSeconds(account));
    }
  }

  loginFailed(ip: string | undefined, email: string) {
    const ipk = this.ipKey(ip);
    if (ipk) this.loginFailIp.hit(ipk);
    this.loginFailAccount.hit(canonicalEmail(email));
  }

  loginSucceeded(email: string) {
    this.loginFailAccount.reset(canonicalEmail(email));
  }

  /** Call before creating an account. */
  assertRegisterAllowed(ip: string | undefined, email: string) {
    const ipk = this.ipKey(ip);
    if (ipk && this.registerIp.hit(ipk) > this.limits.registerPerIpPerHour) {
      this.deny('Too many sign-ups from this network. Please wait a while and try again.', this.registerIp.retryAfterSeconds(ipk));
    }
    const account = canonicalEmail(email);
    if (this.registerAccount.hit(account) > this.limits.registerPerAccountPerHour) {
      this.deny('Too many sign-up attempts for this email address. Please try signing in instead, or wait and try again.', this.registerAccount.retryAfterSeconds(account));
    }
  }
}
