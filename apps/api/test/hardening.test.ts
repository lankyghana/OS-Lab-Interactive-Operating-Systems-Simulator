import 'reflect-metadata';
import { describe, expect, it, vi } from 'vitest';
import { CookieStateStore, OAUTH_STATE_COOKIE, readCookie } from '../src/auth/oauth-state.store';
import { requireJwtSecret } from '../src/common/env';
import { securityHeaders } from '../src/common/security-headers';

/** Just enough of an Express request/response for the store: it sets and clears one cookie. */
function exchange(cookieHeader?: string, secure = true) {
  const cookie = vi.fn();
  const clearCookie = vi.fn();
  const req = { headers: { cookie: cookieHeader }, secure, res: { cookie, clearCookie } } as never;
  return { req, cookie, clearCookie };
}

describe('CookieStateStore (Google sign-in state)', () => {
  it('stores a random value in a short-lived HttpOnly cookie and sends the same value as state', () => {
    const { req, cookie } = exchange();
    let state: string | undefined;
    new CookieStateStore(true).store(req, (_e, s) => (state = s));
    expect(state).toMatch(/^[A-Za-z0-9_-]{32}$/);
    const [name, value, options] = cookie.mock.calls[0];
    expect(name).toBe(OAUTH_STATE_COOKIE);
    expect(value).toBe(state);
    expect(options).toMatchObject({ httpOnly: true, secure: true, sameSite: 'lax', path: '/auth/google' });
    expect(options.maxAge).toBeLessThanOrEqual(10 * 60 * 1000);
  });

  it('never repeats a value', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 50; i++) new CookieStateStore().store(exchange().req, (_e, s) => seen.add(s!));
    expect(seen.size).toBe(50);
  });

  it('accepts a callback whose state matches this browser’s cookie, and uses it up', () => {
    const { req, clearCookie } = exchange(`a=1; ${OAUTH_STATE_COOKIE}=abc123; b=2`);
    const done = vi.fn();
    new CookieStateStore().verify(req, 'abc123', done);
    expect(done).toHaveBeenCalledWith(null, true);
    expect(clearCookie).toHaveBeenCalledWith(OAUTH_STATE_COOKIE, { path: '/auth/google' });
  });

  it.each([
    ['a different state (someone else’s sign-in)', `${OAUTH_STATE_COOKIE}=abc123`, 'attacker-state'],
    ['no cookie at all (a victim who never started the flow)', undefined, 'attacker-state'],
    ['an empty cookie', `${OAUTH_STATE_COOKIE}=`, ''],
    ['a missing state', `${OAUTH_STATE_COOKIE}=abc123`, undefined],
    ['a state that is only a prefix', `${OAUTH_STATE_COOKIE}=abc123`, 'abc'],
  ])('refuses %s', (_label, header, state) => {
    const { req, clearCookie } = exchange(header);
    const done = vi.fn();
    new CookieStateStore().verify(req, state as never, done);
    expect(done.mock.calls[0][1]).toBe(false);
    expect(clearCookie).toHaveBeenCalled(); // a failed attempt does not leave a usable value behind
  });

  it('reads one cookie out of a header without being fooled by similar names', () => {
    expect(readCookie(`x_${OAUTH_STATE_COOKIE}=bad; ${OAUTH_STATE_COOKIE}=good`, OAUTH_STATE_COOKIE)).toBe('good');
    expect(readCookie(undefined, 'a')).toBeUndefined();
  });
});

describe('requireJwtSecret', () => {
  const strong = 'f'.repeat(64);
  it('accepts a long random secret', () => expect(requireJwtSecret(strong, 'production')).toBe(strong));
  it.each(['', 'short', 'change-me', 'change-me-to-something-long-and-random-1234567890', 'secret'.padEnd(40, 'x'), '   '.padEnd(40, ' ')])(
    'refuses %j in production',
    (value) => expect(() => requireJwtSecret(value, 'production')).toThrow(/JWT_SECRET/),
  );
  it('only warns outside production, so a fresh checkout still starts', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(requireJwtSecret('change-me', 'development')).toBe('change-me');
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe('securityHeaders', () => {
  const run = (secure: boolean, env?: string) => {
    const headers: Record<string, string> = {};
    const before = process.env.NODE_ENV;
    process.env.NODE_ENV = env;
    const next = vi.fn();
    securityHeaders({ secure } as never, { setHeader: (k: string, v: string) => (headers[k] = v) } as never, next);
    process.env.NODE_ENV = before;
    expect(next).toHaveBeenCalled();
    return headers;
  };

  it('locks the JSON API down', () => {
    const h = run(true);
    expect(h['X-Content-Type-Options']).toBe('nosniff');
    expect(h['Referrer-Policy']).toBe('no-referrer');
    expect(h['Content-Security-Policy']).toBe("default-src 'none'; frame-ancestors 'none'");
  });

  it('sends HSTS over HTTPS and in production, never for subdomains, and not over plain local HTTP', () => {
    expect(run(true)['Strict-Transport-Security']).toBe('max-age=31536000');
    expect(run(false, 'production')['Strict-Transport-Security']).toBe('max-age=31536000');
    expect(run(false, 'development')['Strict-Transport-Security']).toBeUndefined();
    expect(run(true)['Strict-Transport-Security']).not.toMatch(/includeSubDomains/i);
  });
});
