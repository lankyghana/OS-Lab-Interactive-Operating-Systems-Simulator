import { ExecutionContext, Inject, Injectable, Logger } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { ThrottlerGuard, ThrottlerModuleOptions, ThrottlerRequest, ThrottlerStorage, getOptionsToken, getStorageToken, normalizeIp, type ThrottlerLimitDetail, type ThrottlerOptions } from '@nestjs/throttler';
import { envInt } from './env';

/**
 * General API limits, in two independent buckets:
 *   user  signed-in requests, counted per account, so classmates behind one IP never throttle each other
 *   anon  everything else, counted per client IP
 * The guard runs before route guards, so it checks the bearer token's signature itself.
 */
export const throttlerOptions = (env: NodeJS.ProcessEnv = process.env): ThrottlerModuleOptions => ({
  throttlers: [
    { name: 'user', ttl: 60_000, limit: envInt('RATE_LIMIT_API_PER_USER_PER_MINUTE', 240, env) },
    { name: 'anon', ttl: 60_000, limit: envInt('RATE_LIMIT_API_PER_IP_PER_MINUTE', 600, env) },
  ],
  errorMessage: (_ctx, d) => `Too many requests. Please wait ${Math.max(1, d.timeToBlockExpire)} seconds and try again.`,
});

/** Per-route override for both buckets, e.g. `@Throttle(perHour(() => 15))`. Pass a function to read the environment at request time. */
export const perHour = (limit: number | (() => number)): Record<string, Pick<ThrottlerOptions, 'limit' | 'ttl'>> => ({
  user: { limit, ttl: 3_600_000 },
  anon: { limit, ttl: 3_600_000 },
});

type Identity = { kind: 'user'; id: string } | { kind: 'ip'; ip: string } | { kind: 'none' };

@Injectable()
export class AppThrottlerGuard extends ThrottlerGuard {
  private readonly log = new Logger('RateLimit');
  private warnedNoIp = false;
  private readonly identities = new WeakMap<object, Identity>();

  constructor(
    @Inject(getOptionsToken()) options: ThrottlerModuleOptions,
    @Inject(getStorageToken()) storageService: ThrottlerStorage,
    @Inject(Reflector) reflector: Reflector,
    @Inject(JwtService) private readonly jwt: JwtService,
  ) {
    super(options, storageService, reflector);
  }

  private identify(req: Record<string, any>): Identity {
    const cached = this.identities.get(req);
    if (cached) return cached;
    let identity: Identity = { kind: 'none' };
    const header = req.headers?.authorization;
    if (typeof header === 'string' && header.startsWith('Bearer ')) {
      try {
        const payload = this.jwt.verify<{ sub?: string }>(header.slice(7));
        if (payload.sub) identity = { kind: 'user', id: String(payload.sub) };
      } catch {
        /* invalid or expired token: treated as anonymous */
      }
    }
    if (identity.kind === 'none' && req.ip) identity = { kind: 'ip', ip: normalizeIp(req.ip) };
    this.identities.set(req, identity);
    return identity;
  }

  protected async getTracker(req: Record<string, any>): Promise<string> {
    const id = this.identify(req);
    return id.kind === 'user' ? `user:${id.id}` : id.kind === 'ip' ? `ip:${id.ip}` : 'ip:unknown';
  }

  /** With named throttlers the library only sends `Retry-After-<name>`; clients and proxies look for the standard header. */
  protected async throwThrottlingException(context: ExecutionContext, detail: ThrottlerLimitDetail): Promise<void> {
    const { res } = this.getRequestResponse(context);
    res.header('Retry-After', String(Math.max(1, Math.ceil(detail.timeToBlockExpire))));
    return super.throwThrottlingException(context, detail);
  }

  protected async handleRequest(props: ThrottlerRequest): Promise<boolean> {
    const { req } = this.getRequestResponse(props.context);
    const id = this.identify(req);
    if (props.throttler.name === 'user' && id.kind !== 'user') return true;
    if (props.throttler.name === 'anon') {
      if (id.kind === 'user') return true;
      if (id.kind === 'none') {
        // Cannot tell visitors apart (TRUST_PROXY): one shared bucket would lock everyone out together.
        if (!this.warnedNoIp) {
          this.warnedNoIp = true;
          this.log.warn('Client IP address is unavailable, so per-IP API limits are off. Set TRUST_PROXY (docs/DEPLOY-CPANEL.md).');
        }
        return true;
      }
    }
    return super.handleRequest(props);
  }
}
