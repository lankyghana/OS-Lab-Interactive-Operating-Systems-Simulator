import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { AsyncLimiter } from '../src/common/async-limiter';
import { WindowCounter } from '../src/common/window-counter';
import { canonicalEmail } from '../src/auth/email';
import { AuthRateLimiter, loadAuthLimits, type AuthLimits } from '../src/auth/auth-rate-limiter';
import { RateLimitException } from '../src/common/rate-limit.exception';
import { envInt } from '../src/common/env';

const clock = () => {
  let t = 1_000_000;
  return { now: () => t, advance: (ms: number) => (t += ms) };
};
const limits = (o: Partial<AuthLimits> = {}): AuthLimits => ({
  loginPerIpPerMinute: 5, loginFailuresPerIp15Min: 8, loginFailuresPerAccount15Min: 3, registerPerIpPerHour: 4, registerPerAccountPerHour: 2, ...o,
});
const thrown = (fn: () => void): RateLimitException | undefined => {
  try { fn(); } catch (e) { return e as RateLimitException; }
  return undefined;
};

describe('canonicalEmail', () => {
  it.each([
    ['Ama@Example.com', 'ama@example.com'],
    ['  ama@example.com ', 'ama@example.com'],
    ['ama+class1@example.com', 'ama@example.com'],
    ['a.m.a@gmail.com', 'ama@gmail.com'],
    ['Ama.Mensah+x@GoogleMail.com', 'amamensah@gmail.com'],
    ['ama@example.com.', 'ama@example.com'],
    ['ａｍａ@example.com', 'ama@example.com'], // full-width letters
  ])('%s -> %s', (input, expected) => expect(canonicalEmail(input)).toBe(expected));

  it('keeps dots for non-Gmail domains and distinguishes different mailboxes', () => {
    expect(canonicalEmail('a.ma@school.edu')).toBe('a.ma@school.edu');
    expect(canonicalEmail('ama@school.edu')).not.toBe(canonicalEmail('kofi@school.edu'));
  });
  it('does not throw on odd input', () => {
    for (const s of ['', '@', 'no-at-sign', '+@x.com']) expect(() => canonicalEmail(s)).not.toThrow();
  });
});

describe('WindowCounter', () => {
  it('counts within a window, then starts over', () => {
    const c = clock();
    const w = new WindowCounter(1000, 10, c.now);
    expect([w.hit('k'), w.hit('k'), w.hit('k')]).toEqual([1, 2, 3]);
    expect(w.peek('k')).toBe(3);
    expect(w.retryAfterSeconds('k')).toBe(1);
    c.advance(1001);
    expect(w.peek('k')).toBe(0);
    expect(w.hit('k')).toBe(1);
  });
  it('caps memory when flooded with unique keys, keeping the newest', () => {
    const w = new WindowCounter(60_000, 100);
    for (let i = 0; i < 1000; i++) w.hit(`k${i}`);
    expect(w.size).toBeLessThanOrEqual(100);
    expect(w.peek('k999')).toBe(1);
  });
});

describe('AuthRateLimiter', () => {
  it('login: a shared classroom IP is allowed far more than one student, up to the per-minute cap, then gets 429 with Retry-After', () => {
    const c = clock();
    const l = new AuthRateLimiter(limits(), c.now);
    for (let i = 0; i < 5; i++) l.assertLoginAllowed('41.0.0.1', `student${i}@school.edu`); // five different students, same IP
    const err = thrown(() => l.assertLoginAllowed('41.0.0.1', 'student9@school.edu'));
    expect(err).toBeInstanceOf(RateLimitException);
    expect(err!.getStatus()).toBe(429);
    expect(err!.retryAfterSeconds).toBeGreaterThanOrEqual(1);
    expect(err!.retryAfterSeconds).toBeLessThanOrEqual(60);
    c.advance(61_000);
    expect(thrown(() => l.assertLoginAllowed('41.0.0.1', 'student9@school.edu'))).toBeUndefined();
  });

  it('login: other IPs are unaffected by one IP being limited', () => {
    const l = new AuthRateLimiter(limits({ loginPerIpPerMinute: 1 }), clock().now);
    l.assertLoginAllowed('41.0.0.1', 'a@x.com');
    expect(thrown(() => l.assertLoginAllowed('41.0.0.1', 'a@x.com'))).toBeDefined();
    expect(thrown(() => l.assertLoginAllowed('41.0.0.2', 'a@x.com'))).toBeUndefined();
  });

  it('login: failures lock one account (from any IP and any spelling of the email) but not the rest of the class', () => {
    const l = new AuthRateLimiter(limits(), clock().now);
    const attempts = ['Victim@Gmail.com', 'victim@gmail.com ', 'v.i.c.t.i.m+a@googlemail.com'];
    attempts.forEach((email, i) => {
      l.assertLoginAllowed(`9.9.9.${i}`, email);
      l.loginFailed(`9.9.9.${i}`, email);
    });
    const err = thrown(() => l.assertLoginAllowed('9.9.9.99', 'victim@gmail.com'));
    expect(err?.getStatus()).toBe(429);
    expect(err!.retryAfterSeconds).toBeGreaterThan(0);
    // A classmate on the same IP as the attacker is fine.
    expect(thrown(() => l.assertLoginAllowed('9.9.9.0', 'classmate@gmail.com'))).toBeUndefined();
  });

  it('login: a successful sign-in clears the account counter; the lock expires on its own', () => {
    const c = clock();
    const l = new AuthRateLimiter(limits(), c.now);
    for (let i = 0; i < 2; i++) l.loginFailed('1.1.1.1', 'ama@x.com');
    l.loginSucceeded('AMA@x.com');
    for (let i = 0; i < 2; i++) l.loginFailed('1.1.1.1', 'ama@x.com');
    expect(thrown(() => l.assertLoginAllowed('1.1.1.1', 'ama@x.com'))).toBeUndefined();
    l.loginFailed('1.1.1.1', 'ama@x.com');
    expect(thrown(() => l.assertLoginAllowed('1.1.1.1', 'ama@x.com'))).toBeDefined();
    c.advance(15 * 60_000 + 1000);
    expect(thrown(() => l.assertLoginAllowed('1.1.1.1', 'ama@x.com'))).toBeUndefined();
  });

  it('login: one network spraying many accounts is slowed by the per-IP failure cap', () => {
    const l = new AuthRateLimiter(limits({ loginPerIpPerMinute: 1000 }), clock().now);
    for (let i = 0; i < 8; i++) l.loginFailed('6.6.6.6', `victim${i}@x.com`);
    expect(thrown(() => l.assertLoginAllowed('6.6.6.6', 'fresh@x.com'))?.getStatus()).toBe(429);
  });

  it('login: IPv6 addresses in the same /64 share a bucket', () => {
    const l = new AuthRateLimiter(limits({ loginPerIpPerMinute: 1 }), clock().now);
    l.assertLoginAllowed('2001:db8:1:2:aaaa::1', 'a@x.com');
    expect(thrown(() => l.assertLoginAllowed('2001:db8:1:2:bbbb::9', 'a@x.com'))).toBeDefined();
  });

  it('register: limits per IP and per account, with separate counters from login', () => {
    const l = new AuthRateLimiter(limits(), clock().now);
    l.assertRegisterAllowed('5.5.5.5', 'a@x.com');
    l.assertRegisterAllowed('5.5.5.5', 'A+2@x.com');
    expect(thrown(() => l.assertRegisterAllowed('5.5.5.6', 'a@x.com'))?.getStatus()).toBe(429); // same mailbox, third try
    l.assertRegisterAllowed('5.5.5.5', 'b@x.com');
    l.assertRegisterAllowed('5.5.5.5', 'c@x.com');
    expect(thrown(() => l.assertRegisterAllowed('5.5.5.5', 'd@x.com'))?.getStatus()).toBe(429); // fifth from one IP (cap 4)
    expect(thrown(() => l.assertLoginAllowed('5.5.5.5', 'a@x.com'))).toBeUndefined(); // sign-in not affected
  });

  it('with no client IP only per-account limits apply (fails open, not closed)', () => {
    const l = new AuthRateLimiter(limits({ loginPerIpPerMinute: 1 }), clock().now);
    for (let i = 0; i < 20; i++) l.assertLoginAllowed(undefined, `s${i}@x.com`);
    for (let i = 0; i < 3; i++) l.loginFailed(undefined, 'a@x.com');
    expect(thrown(() => l.assertLoginAllowed(undefined, 'a@x.com'))?.getStatus()).toBe(429);
  });

  it('reads limits from the environment and ignores invalid values', () => {
    expect(loadAuthLimits({ RATE_LIMIT_LOGIN_FAILURES_PER_ACCOUNT: '4', RATE_LIMIT_LOGIN_PER_IP_PER_MINUTE: 'lots' }).loginFailuresPerAccount15Min).toBe(4);
    expect(loadAuthLimits({ RATE_LIMIT_LOGIN_PER_IP_PER_MINUTE: 'lots' }).loginPerIpPerMinute).toBe(120);
    expect(envInt('X', 7, { X: '-3' })).toBe(7);
    expect(envInt('X', 7, { X: '' })).toBe(7);
  });
});

describe('AsyncLimiter', () => {
  it('never runs more than `concurrency` jobs at once and finishes everything queued', async () => {
    const l = new AsyncLimiter(2, 100);
    let running = 0, peak = 0, done = 0;
    await Promise.all(Array.from({ length: 12 }, () => l.run(async () => {
      peak = Math.max(peak, ++running);
      await new Promise((r) => setTimeout(r, 5));
      running--; done++;
    })));
    expect(peak).toBe(2);
    expect(done).toBe(12);
  });
  it('rejects with 503 beyond the queue and recovers afterwards', async () => {
    const l = new AsyncLimiter(1, 1);
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const a = l.run(() => gate);
    const b = l.run(async () => 'b');
    await expect(l.run(async () => 'c')).rejects.toMatchObject({ status: 503 });
    release();
    await Promise.all([a, b]);
    await expect(l.run(async () => 'later')).resolves.toBe('later');
  });
  it('releases its slot when a job throws', async () => {
    const l = new AsyncLimiter(1, 0);
    await expect(l.run(async () => { throw new Error('boom'); })).rejects.toThrow('boom');
    await expect(l.run(async () => 'ok')).resolves.toBe('ok');
  });
});
