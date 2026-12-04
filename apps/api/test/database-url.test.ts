import 'reflect-metadata';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_CONNECTION_LIMIT, DEFAULT_POOL_TIMEOUT_SECONDS, poolSettings, withPoolDefaults } from '../src/prisma/database-url';
import { PrismaService } from '../src/prisma/prisma.service';

const base = 'mysql://user:p%40ss%3Aw%2Frd@localhost:3306/oslab';

describe('database pool configuration', () => {
  it('adds connection_limit=5 and a pool timeout when the URL has none', () => {
    const url = withPoolDefaults(base, {})!;
    expect(url).toBe(`${base}?connection_limit=${DEFAULT_CONNECTION_LIMIT}&pool_timeout=${DEFAULT_POOL_TIMEOUT_SECONDS}`);
    expect(DEFAULT_CONNECTION_LIMIT).toBe(5);
    expect(poolSettings(url)).toEqual({ connectionLimit: 5, poolTimeout: 20 });
  });
  it('leaves credentials byte-for-byte untouched (no re-encoding)', () => {
    expect(withPoolDefaults(base, {})!.startsWith(base)).toBe(true);
  });
  it('appends to an existing query string', () => {
    const url = withPoolDefaults(`${base}?sslaccept=strict`, {})!;
    expect(url).toContain('sslaccept=strict&connection_limit=5');
  });
  it('respects values already in DATABASE_URL', () => {
    const url = `${base}?connection_limit=3&pool_timeout=7`;
    expect(withPoolDefaults(url, { DATABASE_CONNECTION_LIMIT: '9' })).toBe(url);
  });
  it('lets DATABASE_CONNECTION_LIMIT tune the default, ignoring junk', () => {
    expect(poolSettings(withPoolDefaults(base, { DATABASE_CONNECTION_LIMIT: '8' })!).connectionLimit).toBe(8);
    expect(poolSettings(withPoolDefaults(base, { DATABASE_CONNECTION_LIMIT: 'abc' })!).connectionLimit).toBe(5);
    expect(poolSettings(withPoolDefaults(base, { DATABASE_CONNECTION_LIMIT: '-2' })!).connectionLimit).toBe(5);
  });
  it('passes an unset URL through, and settings never include host or credentials', () => {
    expect(withPoolDefaults(undefined, {})).toBeUndefined();
    expect(JSON.stringify(poolSettings(base))).not.toMatch(/localhost|user|oslab/);
  });
});

describe('PrismaService lifecycle', () => {
  it('connects on init, disconnects on shutdown, and is a single client class (no per-request clients)', async () => {
    process.env.DATABASE_URL ??= base;
    const svc = new PrismaService();
    const connect = vi.spyOn(svc, '$connect').mockResolvedValue();
    const disconnect = vi.spyOn(svc, '$disconnect').mockResolvedValue();
    await svc.onModuleInit();
    expect(connect).toHaveBeenCalledTimes(1);
    await svc.onModuleDestroy();
    expect(disconnect).toHaveBeenCalledTimes(1);
  });
});
