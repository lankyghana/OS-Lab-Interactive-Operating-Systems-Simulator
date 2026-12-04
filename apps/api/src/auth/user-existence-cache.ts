import { Inject, Injectable } from '@nestjs/common';
import { envInt } from '../common/env';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Remembers, for a few seconds, that an account still exists, so the "reject tokens of deleted
 * accounts" check in JwtStrategy does not cost a database query on every request.
 *
 * Security trade-off, stated plainly: a signed token is valid for up to JWT_EXPIRES_IN, and the
 * database is the only authority on whether the account still exists. A deleted account is
 * rejected immediately in the process that deleted it (`invalidate`) and within AUTH_USER_CACHE_SECONDS
 * (default 30) in any other process. Only "exists" answers are cached, never "missing".
 * Set AUTH_USER_CACHE_SECONDS=0 to query on every request, as before.
 */
@Injectable()
export class UserExistenceCache {
  private readonly ttlMs: number;
  private readonly seen = new Map<string, number>();
  private readonly inFlight = new Map<string, Promise<boolean>>();

  constructor(
    @Inject(PrismaService) private readonly prisma: Pick<PrismaService, 'user'>,
    private readonly maxEntries = 20_000,
    private readonly now: () => number = Date.now,
    ttlSeconds: number = process.env.AUTH_USER_CACHE_SECONDS === '0' ? 0 : envInt('AUTH_USER_CACHE_SECONDS', 30),
  ) {
    this.ttlMs = Math.max(0, ttlSeconds) * 1000;
  }

  async exists(userId: string): Promise<boolean> {
    const until = this.seen.get(userId);
    if (until !== undefined && until > this.now()) return true;
    // Concurrent requests for the same account share one query.
    const pending = this.inFlight.get(userId);
    if (pending) return pending;
    const query = this.prisma.user
      .count({ where: { id: userId } })
      .then((n) => {
        if (n > 0 && this.ttlMs > 0) this.remember(userId);
        else this.seen.delete(userId);
        return n > 0;
      })
      .finally(() => this.inFlight.delete(userId));
    this.inFlight.set(userId, query);
    return query;
  }

  /** Forget an account immediately, e.g. right after it is deleted. */
  invalidate(userId: string) {
    this.seen.delete(userId);
  }

  private remember(userId: string) {
    if (this.seen.size >= this.maxEntries) {
      const t = this.now();
      for (const [k, until] of this.seen) if (until <= t) this.seen.delete(k);
      for (const k of this.seen.keys()) {
        if (this.seen.size < this.maxEntries) break;
        this.seen.delete(k);
      }
    }
    this.seen.set(userId, this.now() + this.ttlMs);
  }
}
