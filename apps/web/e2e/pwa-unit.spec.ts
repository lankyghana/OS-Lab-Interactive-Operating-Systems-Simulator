import { expect, test } from '@playwright/test';
import { DEFAULT_DISMISS_DAYS, dismissedUntil, isIos, isIosSafari, isMacSafariWithInstall, isStillDismissed, manualPlatform, parseDismissDays } from '../src/lib/pwa/platform';

// Pure logic only: these tests need no browser.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const sw = require('../sw/service-worker.js') as {
  classify: (method: string, url: string, origin: string, mode: string, destination: string, hasAuth: boolean, hasRsc: boolean) => string;
  cacheable: (r: unknown) => boolean;
  pageKey: (url: string) => string;
  assetUrlsIn: (html: string) => string[];
};

const IPHONE = { ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1', platform: 'iPhone', maxTouchPoints: 5 };
const IPHONE_CHROME = { ...IPHONE, ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/124.0.0.0 Mobile/15E148 Safari/604.1' };
const IPAD_AS_MAC = { ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15', platform: 'MacIntel', maxTouchPoints: 5 };
const MAC_SAFARI_17 = { ...IPAD_AS_MAC, maxTouchPoints: 0 };
const MAC_SAFARI_16 = { ...MAC_SAFARI_17, ua: MAC_SAFARI_17.ua.replace('Version/17.4', 'Version/16.6') };
const MAC_CHROME = { ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36', platform: 'MacIntel', maxTouchPoints: 0 };
const ANDROID = { ua: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36', platform: 'Linux armv81', maxTouchPoints: 5 };
const WINDOWS = { ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36', platform: 'Win32', maxTouchPoints: 0 };

test.describe('platform detection', () => {
  test('iPhone and iPad (including iPadOS posing as a Mac) get the iOS guide', () => {
    expect(manualPlatform(IPHONE)).toBe('ios');
    expect(manualPlatform(IPAD_AS_MAC)).toBe('ios');
    expect(isIos(MAC_SAFARI_17)).toBe(false);
  });
  test('only Safari on iOS counts as Safari', () => {
    expect(isIosSafari(IPHONE)).toBe(true);
    expect(isIosSafari(IPHONE_CHROME)).toBe(false);
    expect(manualPlatform(IPHONE_CHROME)).toBe('ios');
  });
  test('macOS Safari 17+ can add to Dock; older Safari and Chromium use other paths', () => {
    expect(isMacSafariWithInstall(MAC_SAFARI_17)).toBe(true);
    expect(manualPlatform(MAC_SAFARI_17)).toBe('safari-mac');
    expect(isMacSafariWithInstall(MAC_SAFARI_16)).toBe(false);
    expect(manualPlatform(MAC_CHROME)).toBe('other');
  });
  test('Android and Windows Chromium rely on the native prompt, never on the iOS guide', () => {
    expect(manualPlatform(ANDROID)).toBe('other');
    expect(manualPlatform(WINDOWS)).toBe('other');
  });
});

test.describe('dismissal period', () => {
  const now = 1_700_000_000_000;
  test('defaults to 7 days and accepts a valid override', () => {
    expect(DEFAULT_DISMISS_DAYS).toBe(7);
    expect(parseDismissDays(undefined)).toBe(7);
    expect(parseDismissDays('')).toBe(7);
    expect(parseDismissDays('14')).toBe(14);
    expect(parseDismissDays('0.5')).toBe(0.5);
  });
  test('rejects nonsense values', () => {
    for (const bad of ['abc', '0', '-3', 'Infinity', 'NaN']) expect(parseDismissDays(bad)).toBe(7);
  });
  test('is dismissed until the stored expiry, then not', () => {
    const until = dismissedUntil(now, 7);
    expect(until - now).toBe(7 * 86_400_000);
    expect(isStillDismissed(String(until), now)).toBe(true);
    expect(isStillDismissed(String(until), until)).toBe(false);
    expect(isStillDismissed(String(until), until + 1)).toBe(false);
  });
  test('missing or corrupt storage means not dismissed', () => {
    expect(isStillDismissed(null, now)).toBe(false);
    expect(isStillDismissed(undefined, now)).toBe(false);
    expect(isStillDismissed('garbage', now)).toBe(false);
  });
});

test.describe('service worker request classification', () => {
  const ORIGIN = 'https://os-lab.example';
  const c = (url: string, o: { method?: string; mode?: string; dest?: string; auth?: boolean; rsc?: boolean } = {}) =>
    sw.classify(o.method ?? 'GET', url, ORIGIN, o.mode ?? 'cors', o.dest ?? '', !!o.auth, !!o.rsc);

  test('public pages are navigations, hashed build assets are static', () => {
    expect(c(`${ORIGIN}/`, { mode: 'navigate', dest: 'document' })).toBe('navigate');
    expect(c(`${ORIGIN}/cpu`, { mode: 'navigate' })).toBe('navigate');
    expect(c(`${ORIGIN}/_next/static/chunks/app-123.js`, { dest: 'script' })).toBe('static');
    expect(c(`${ORIGIN}/_next/static/media/font.woff2`, { dest: 'font' })).toBe('static');
    expect(c(`${ORIGIN}/icons/icon-192.png`, { dest: 'image' })).toBe('asset');
  });

  test('the cross-origin API is never intercepted, whatever the request', () => {
    for (const url of ['https://api.example.com/me', 'https://api.example.com/progress', 'http://localhost:4000/auth/google', 'https://accounts.google.com/o/oauth2/auth']) {
      expect(c(url)).toBe('ignore');
      expect(c(url, { mode: 'navigate' })).toBe('ignore');
    }
  });

  test('requests with credentials in the Authorization header are never intercepted', () => {
    expect(c(`${ORIGIN}/cpu`, { mode: 'navigate', auth: true })).toBe('ignore');
    expect(c(`${ORIGIN}/_next/static/chunks/a.js`, { auth: true })).toBe('ignore');
  });

  test('auth routes, sign-in/up, API-ish paths and query strings are never cached', () => {
    for (const path of ['/auth/callback', '/auth/google', '/sign-in', '/sign-up', '/api/me', '/backend/me', '/sw.js', '/_next/data/x/y.json', '/_next/image']) {
      expect(c(`${ORIGIN}${path}`, { mode: 'navigate' })).toBe('ignore');
    }
    expect(c(`${ORIGIN}/practice?module=cpu`, { mode: 'navigate' })).toBe('ignore');
    expect(c(`${ORIGIN}/auth/callback?error=unavailable`, { mode: 'navigate' })).toBe('ignore');
  });

  test('writes and React Server Component requests are never intercepted', () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) expect(c(`${ORIGIN}/cpu`, { method })).toBe('ignore');
    expect(c(`${ORIGIN}/cpu?_rsc=abc`)).toBe('ignore');
    expect(c(`${ORIGIN}/cpu`, { rsc: true })).toBe('ignore');
  });

  test('unknown same-origin requests fall through to the network', () => {
    expect(c(`${ORIGIN}/something.json`)).toBe('ignore');
    expect(c(`${ORIGIN}/icons/x.png?v=1`, { dest: 'image' })).toBe('ignore');
  });

  test('only plain 200 same-origin responses are cacheable', () => {
    const res = (o: Partial<{ status: number; type: string; redirected: boolean; cc: string }>) => ({
      status: o.status ?? 200,
      type: o.type ?? 'basic',
      redirected: o.redirected ?? false,
      headers: { get: (h: string) => (h === 'Cache-Control' ? (o.cc ?? null) : null) },
    });
    expect(sw.cacheable(res({}))).toBe(true);
    expect(sw.cacheable(res({ status: 401 }))).toBe(false);
    expect(sw.cacheable(res({ status: 404 }))).toBe(false);
    expect(sw.cacheable(res({ type: 'opaque' }))).toBe(false);
    expect(sw.cacheable(res({ type: 'cors' }))).toBe(false);
    expect(sw.cacheable(res({ type: 'opaqueredirect' }))).toBe(false);
    expect(sw.cacheable(res({ type: 'default' }))).toBe(true); // a re-wrapped (cleaned) same-origin response
    expect(sw.cacheable(res({ redirected: true }))).toBe(false);
    expect(sw.cacheable(res({ cc: 'private, no-store' }))).toBe(false);
    expect(sw.cacheable(undefined)).toBe(false);
  });

  test('/page and /page/ share one cache entry; the root stays /', () => {
    expect(sw.pageKey('https://x.test/cpu')).toBe('https://x.test/cpu');
    expect(sw.pageKey('https://x.test/cpu/')).toBe('https://x.test/cpu');
    expect(sw.pageKey('https://x.test/learn/cpu-fcfs/')).toBe('https://x.test/learn/cpu-fcfs');
    expect(sw.pageKey('https://x.test/')).toBe('https://x.test/');
  });

  test('extracts hashed assets from page HTML for precaching', () => {
    const html = '<link rel="stylesheet" href="/_next/static/css/a1.css"/><script src="/_next/static/chunks/b2.js" async></script><script>self.x="/_next/static/chunks/b2.js"</script>';
    expect(sw.assetUrlsIn(html).sort()).toEqual(['/_next/static/chunks/b2.js', '/_next/static/css/a1.css']);
  });
});
