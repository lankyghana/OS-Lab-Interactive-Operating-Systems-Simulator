import 'reflect-metadata';
import { describe, expect, it, vi } from 'vitest';
import { UserExistenceCache } from '../src/auth/user-existence-cache';
import { JwtStrategy } from '../src/auth/jwt.strategy';

const setup = (exists: boolean, ttl = 30) => {
  let t = 0;
  const count = vi.fn(async () => (exists ? 1 : 0));
  const cache = new UserExistenceCache({ user: { count } } as never, 100, () => t, ttl);
  return { cache, count, advance: (s: number) => (t += s * 1000), setExists: (v: boolean) => (exists = v) };
};

describe('UserExistenceCache (bounded deactivation check)', () => {
  it('queries once, then answers from memory until the TTL passes', async () => {
    const s = setup(true);
    for (let i = 0; i < 50; i++) expect(await s.cache.exists('u1')).toBe(true);
    expect(s.count).toHaveBeenCalledTimes(1);
    s.advance(31);
    await s.cache.exists('u1');
    expect(s.count).toHaveBeenCalledTimes(2);
  });

  it('a deleted account is rejected as soon as the cache entry is invalidated, and at the latest after the TTL', async () => {
    const s = setup(true);
    await s.cache.exists('u1');
    s.setExists(false);
    expect(await s.cache.exists('u1')).toBe(true); // still inside the window
    s.cache.invalidate('u1'); // what UsersModule does on delete
    expect(await s.cache.exists('u1')).toBe(false);

    const s2 = setup(true);
    await s2.cache.exists('u2');
    s2.setExists(false);
    s2.advance(31);
    expect(await s2.cache.exists('u2')).toBe(false); // bounded: no later than 30 s
  });

  it('never caches "missing", so a re-created account works immediately', async () => {
    const s = setup(false);
    expect(await s.cache.exists('ghost')).toBe(false);
    expect(await s.cache.exists('ghost')).toBe(false);
    expect(s.count).toHaveBeenCalledTimes(2);
  });

  it('concurrent first requests share one query', async () => {
    const s = setup(true);
    await Promise.all(Array.from({ length: 20 }, () => s.cache.exists('u1')));
    expect(s.count).toHaveBeenCalledTimes(1);
  });

  it('ttl 0 queries every time (the old behaviour)', async () => {
    const s = setup(true, 0);
    await s.cache.exists('u1');
    await s.cache.exists('u1');
    expect(s.count).toHaveBeenCalledTimes(2);
  });

  it('stays bounded in size', async () => {
    const s = setup(true);
    for (let i = 0; i < 500; i++) await s.cache.exists(`u${i}`);
    expect((s.cache as unknown as { seen: Map<string, number> }).seen.size).toBeLessThanOrEqual(100);
  });
});

describe('JwtStrategy.validate', () => {
  const strategy = (exists: boolean) => new JwtStrategy({ getOrThrow: () => 'secret' } as never, { exists: async () => exists } as never);
  it('accepts a token whose account exists and exposes only id and email', async () => {
    expect(await strategy(true).validate({ sub: 'u1', email: 'a@x.com' })).toEqual({ id: 'u1', email: 'a@x.com' });
  });
  it('rejects a token whose account is gone', async () => {
    await expect(strategy(false).validate({ sub: 'u1', email: 'a@x.com' })).rejects.toMatchObject({ status: 401 });
  });
});
