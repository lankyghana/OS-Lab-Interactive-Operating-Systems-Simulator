import 'reflect-metadata';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { Controller, Get, Module, ValidationPipe, type INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_FILTER, APP_GUARD, NestFactory } from '@nestjs/core';
import { JwtModule, JwtService } from '@nestjs/jwt';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ThrottlerModule } from '@nestjs/throttler';
import { AuthController } from '../src/auth/auth.controller';
import { AuthRateLimiter, type AuthLimits } from '../src/auth/auth-rate-limiter';
import { AuthService } from '../src/auth/auth.service';
import { LoginDto, RegisterDto } from '../src/auth/dto';
import { PasswordService } from '../src/auth/password.service';
import { AppThrottlerGuard, throttlerOptions } from '../src/common/app-throttler.guard';
import { DiagnosticsController } from '../src/common/diagnostics.controller';
import { parseTrustProxy } from '../src/common/proxy';
import { RetryAfterFilter } from '../src/common/rate-limit.exception';
import { PrismaService } from '../src/prisma/prisma.service';

// vitest's esbuild emits no decorator metadata, so tell Nest the DTO classes the way tsc would.
Reflect.defineMetadata('design:paramtypes', [RegisterDto, Object], AuthController.prototype, 'register');
Reflect.defineMetadata('design:paramtypes', [LoginDto, Object], AuthController.prototype, 'login');

/** Just enough of Prisma's `user` delegate for AuthService, backed by a Map. */
const users = new Map<string, Record<string, any>>();
const fakePrisma = {
  user: {
    findUnique: async ({ where }: { where: { email: string } }) => users.get(where.email) ?? null,
    create: async ({ data }: { data: Record<string, any> }) => {
      const row = { id: `id-${users.size + 1}`, avatarUrl: null, ...data };
      users.set(row.email, row);
      return row;
    },
    updateMany: async () => ({ count: 1 }),
  },
};

@Controller()
class PingController {
  @Get('ping') ping() { return { ok: true }; }
}

const authLimits: AuthLimits = { loginPerIpPerMinute: 1000, loginFailuresPerIp15Min: 1000, loginFailuresPerAccount15Min: 3, registerPerIpPerHour: 1000, registerPerAccountPerHour: 2 };

@Module({
  imports: [
    ThrottlerModule.forRoot(throttlerOptions({ RATE_LIMIT_API_PER_IP_PER_MINUTE: '4', RATE_LIMIT_API_PER_USER_PER_MINUTE: '6' })),
    JwtModule.register({ secret: 'test-secret', signOptions: { expiresIn: '1h' } }),
  ],
  controllers: [AuthController, PingController, DiagnosticsController],
  providers: [
    AuthService,
    { provide: PasswordService, useValue: new PasswordService({ ln: 12 }) },
    { provide: AuthRateLimiter, useFactory: () => new AuthRateLimiter(authLimits) },
    { provide: PrismaService, useValue: fakePrisma },
    { provide: ConfigService, useValue: { get: () => undefined, getOrThrow: () => 'x' } },
    { provide: APP_GUARD, useClass: AppThrottlerGuard },
    { provide: APP_FILTER, useClass: RetryAfterFilter },
  ],
})
class TestAppModule {}

let app: INestApplication;
let base: string;

async function boot(trustProxy: string | undefined) {
  const a = await NestFactory.create<NestExpressApplication>(TestAppModule, { logger: false });
  a.set('trust proxy', parseTrustProxy(trustProxy));
  a.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
  await a.listen(0, '127.0.0.1');
  return { a, url: (await a.getUrl()).replace('[::1]', '127.0.0.1') };
}

const call = (path: string, init: { method?: string; body?: unknown; ip?: string; token?: string; headers?: Record<string, string> } = {}) =>
  fetch(base + path, {
    method: init.method ?? (init.body ? 'POST' : 'GET'),
    headers: {
      'Content-Type': 'application/json',
      ...(init.ip ? { 'X-Forwarded-For': init.ip } : {}),
      ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}),
      ...init.headers,
    },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });

describe('auth endpoints and rate limits (default proxy trust)', () => {
  beforeAll(async () => {
    ({ a: app, url: base } = await boot(undefined));
  });
  afterAll(() => app.close());

  it('registers, signs in, and keeps the session token working (register -> login -> authenticated call)', async () => {
    const reg = await call('/auth/register', { body: { name: 'Ama', email: 'Ama@Example.com', password: 'longenough1' }, ip: '10.1.1.1' });
    expect(reg.status).toBe(201);
    const { accessToken, user } = await reg.json();
    expect(user.email).toBe('ama@example.com');
    expect(users.get('ama@example.com')!.passwordHash).toMatch(/^\$scrypt\$/);

    const login = await call('/auth/login', { body: { email: 'AMA@example.com', password: 'longenough1' }, ip: '10.1.1.1' });
    expect(login.status).toBe(200);
    const again = await login.json();
    expect(again.accessToken).toBeTruthy();
    expect(accessToken).toBeTruthy();
    expect((await call('/ping', { token: again.accessToken, ip: '10.1.1.1' })).status).toBe(200);
  });

  it('rejects malformed input with 400', async () => {
    expect((await call('/auth/register', { body: { name: 'A', email: 'nope', password: 'x' }, ip: '10.1.1.2' })).status).toBe(400);
    expect((await call('/auth/login', { body: { email: 'nope', password: 'x' }, ip: '10.1.1.2' })).status).toBe(400);
  });

  it('wrong password is 401; after 3 failures the account answers 429 + Retry-After, in any spelling and from any IP', async () => {
    await call('/auth/register', { body: { name: 'Kofi', email: 'kofi@gmail.com', password: 'longenough1' }, ip: '10.2.0.1' });
    for (let i = 0; i < 3; i++) {
      const r = await call('/auth/login', { body: { email: 'kofi@gmail.com', password: 'wrong-wrong' }, ip: `10.2.0.${i + 10}` });
      expect(r.status).toBe(401);
    }
    const blocked = await call('/auth/login', { body: { email: 'K.o.f.i+tag@googlemail.com', password: 'longenough1' }, ip: '10.2.0.99' });
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0);
    const body = await blocked.json();
    expect(body.retryAfterSeconds).toBeGreaterThan(0);
    expect(body.message).toMatch(/failed sign-in attempts for this account/);
    // A classmate on the same IP as one of the attempts is unaffected.
    await call('/auth/register', { body: { name: 'Esi', email: 'esi@example.com', password: 'longenough1' }, ip: '10.2.0.50' });
    const ok = await call('/auth/login', { body: { email: 'esi@example.com', password: 'longenough1' }, ip: '10.2.0.10' });
    expect(ok.status).toBe(200);
  });

  it('registration is limited per mailbox (variants share one allowance) with 429 + Retry-After', async () => {
    const attempt = (email: string) => call('/auth/register', { body: { name: 'Yaw', email, password: 'longenough1' }, ip: '10.3.0.1' });
    expect((await attempt('yaw@example.com')).status).toBe(201);
    expect((await attempt('yaw@example.com')).status).toBe(409); // second try counts too
    const third = await attempt('yaw+2@example.com');
    expect(third.status).toBe(429);
    expect(third.headers.get('retry-after')).toBeTruthy();
  });

  it('anonymous API traffic is limited per IP (4/min here) with a clear message and Retry-After', async () => {
    const ip = '10.4.0.1';
    for (let i = 0; i < 4; i++) expect((await call('/ping', { ip })).status).toBe(200);
    const res = await call('/ping', { ip });
    expect(res.status).toBe(429);
    expect(Number(res.headers.get('retry-after'))).toBeGreaterThan(0);
    expect((await res.json()).message).toMatch(/Too many requests\. Please wait \d+ seconds/);
    expect((await call('/ping', { ip: '10.4.0.2' })).status).toBe(200); // another network is fine
  });

  it('signed-in users are never blocked by anonymous traffic on their shared IP, and are counted per account', async () => {
    const jwt = app.get(JwtService);
    const alice = jwt.sign({ sub: 'alice', email: 'alice@x.com' });
    const bob = jwt.sign({ sub: 'bob', email: 'bob@x.com' });
    const ip = '10.5.0.1'; // one school network
    for (let i = 0; i < 6; i++) await call('/ping', { ip }); // anonymous visitors exhaust the IP bucket
    expect((await call('/ping', { ip })).status).toBe(429);
    expect((await call('/ping', { ip, token: alice })).status).toBe(200);
    expect((await call('/ping', { ip, token: bob })).status).toBe(200);
    // Alice alone is limited at her own cap (6/min), without affecting Bob.
    for (let i = 0; i < 5; i++) expect((await call('/ping', { ip, token: alice })).status).toBe(200);
    expect((await call('/ping', { ip, token: alice })).status).toBe(429);
    expect((await call('/ping', { ip, token: bob })).status).toBe(200);
  });

  it('a forged or expired token is treated as anonymous, not as a free pass', async () => {
    const ip = '10.6.0.1';
    const forged = new JwtService({ secret: 'someone-elses-secret' }).sign({ sub: 'mallory' });
    for (let i = 0; i < 4; i++) expect((await call('/ping', { ip, token: forged })).status).toBe(200);
    expect((await call('/ping', { ip, token: forged })).status).toBe(429);
  });
});

describe('client IP detection (TRUST_PROXY)', () => {
  const run = async (trust: string | undefined, fn: () => Promise<void>) => {
    const booted = await boot(trust);
    app = booted.a;
    base = booted.url;
    process.env.IP_DIAGNOSTICS_TOKEN = 'a-long-test-token-1234';
    try {
      await fn();
    } finally {
      await app.close();
    }
  };
  const ipSeen = async (ip?: string) => (await (await call('/diagnostics/client-ip', { ip, headers: { 'X-Diagnostics-Token': 'a-long-test-token-1234' } })).json()) as { ip: string; trustProxy: unknown; notes: string[] };
  afterEach(() => { delete process.env.IP_DIAGNOSTICS_TOKEN; });

  it('default: believes X-Forwarded-For from a loopback/private proxy, so Passenger-style setups see the real visitor', async () => {
    await run(undefined, async () => expect((await ipSeen('203.0.113.9')).ip).toBe('203.0.113.9'));
  });

  it('TRUST_PROXY=false: ignores X-Forwarded-For entirely, so a visitor cannot forge their address', async () => {
    await run('false', async () => {
      const seen = await ipSeen('203.0.113.9');
      expect(seen.ip).not.toBe('203.0.113.9');
      expect(seen.notes.join(' ')).toMatch(/not trusted/);
    });
  });

  it('TRUST_PROXY=1: uses the right-most hop, ignoring anything a visitor prepended', async () => {
    await run('1', async () => expect((await ipSeen('198.51.100.7, 203.0.113.9')).ip).toBe('203.0.113.9'));
  });

  it('TRUST_PROXY with an address list: trusts only that proxy', async () => {
    await run('192.0.2.0/24', async () => expect((await ipSeen('203.0.113.9')).ip).not.toBe('203.0.113.9')); // 127.0.0.1 is not in the list
    await run('127.0.0.1/32', async () => expect((await ipSeen('203.0.113.9')).ip).toBe('203.0.113.9'));
  });

  it('with the default config a forged address cannot dodge the per-IP limit when proxy trust is off', async () => {
    await run('false', async () => {
      // Different spoofed X-Forwarded-For on every request: all still counted against the one real socket address.
      const results: number[] = [];
      for (let i = 0; i < 5; i++) results.push((await call('/ping', { ip: `198.51.100.${i}` })).status);
      expect(results).toEqual([200, 200, 200, 200, 429]);
    });
  });

  it('TRUST_PROXY=true is flagged as risky in the diagnostics', async () => {
    await run('true', async () => expect((await ipSeen('203.0.113.9')).notes.join(' ')).toMatch(/forging|forge/));
  });
});

describe('/diagnostics/client-ip is not exposed publicly', () => {
  beforeAll(async () => {
    ({ a: app, url: base } = await boot(undefined));
  });
  afterAll(() => app.close());
  afterEach(() => { delete process.env.IP_DIAGNOSTICS_TOKEN; });

  it('is a plain 404 when no token is configured, even if one is presented', async () => {
    expect((await call('/diagnostics/client-ip', { ip: '10.9.1.1' })).status).toBe(404);
    expect((await call('/diagnostics/client-ip', { ip: '10.9.1.2', headers: { 'X-Diagnostics-Token': 'anything-anything-1' } })).status).toBe(404);
  });
  it('is 404 for a missing or wrong token, and for a configured token shorter than 16 characters', async () => {
    process.env.IP_DIAGNOSTICS_TOKEN = 'short';
    expect((await call('/diagnostics/client-ip', { ip: '10.9.0.3', headers: { 'X-Diagnostics-Token': 'short' } })).status).toBe(404);
    process.env.IP_DIAGNOSTICS_TOKEN = 'a-long-test-token-1234';
    expect((await call('/diagnostics/client-ip', { ip: '10.9.0.1' })).status).toBe(404);
    expect((await call('/diagnostics/client-ip', { ip: '10.9.0.2', headers: { 'X-Diagnostics-Token': 'a-long-test-token-9999' } })).status).toBe(404);
  });
  it('answers only for the right token, and reveals nothing beyond the caller\'s own request', async () => {
    process.env.IP_DIAGNOSTICS_TOKEN = 'a-long-test-token-1234';
    const res = await call('/diagnostics/client-ip', { ip: '203.0.113.5', headers: { 'X-Diagnostics-Token': 'a-long-test-token-1234' } });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Object.keys(body).sort()).toEqual(['forwarded', 'forwardedFor', 'ip', 'notes', 'socketAddress', 'trustProxy', 'xRealIp']);
    expect(body.ip).toBe('203.0.113.5');
  });
});
