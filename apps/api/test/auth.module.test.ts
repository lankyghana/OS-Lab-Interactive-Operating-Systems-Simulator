import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { AuthModule } from '../src/auth/auth.module';
import { AuthRateLimiter } from '../src/auth/auth-rate-limiter';
import { UserExistenceCache } from '../src/auth/user-existence-cache';

/**
 * vitest's esbuild emits no decorator metadata, so Nest's automatic injection is never exercised here,
 * but the tsc build that runs in production does emit it. A class whose constructor has defaulted
 * `number`/function/interface parameters then makes Nest look for providers named `Number`, `Function`
 * or `Object`, and the app refuses to start ("Nest can't resolve dependencies of the AuthRateLimiter").
 * These classes must therefore be built by a factory, never left to automatic injection.
 */
describe('AuthModule providers', () => {
  const providers: any[] = Reflect.getMetadata('providers', AuthModule);
  const find = (token: unknown) => providers.find((p) => p && typeof p === 'object' && p.provide === token);

  it.each([
    ['AuthRateLimiter', AuthRateLimiter],
    ['UserExistenceCache', UserExistenceCache],
  ])('builds %s with a factory instead of automatic injection', (_name, token) => {
    expect(find(token)?.useFactory).toBeTypeOf('function');
    expect(providers).not.toContain(token);
  });

  it('the factories produce working instances', () => {
    const limiter = find(AuthRateLimiter).useFactory();
    expect(limiter.limits.loginFailuresPerAccount15Min).toBeGreaterThan(0);
    const cache = find(UserExistenceCache).useFactory({ user: { count: async () => 1 } });
    expect(cache).toBeInstanceOf(UserExistenceCache);
  });
});
