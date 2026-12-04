import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test, type Page } from '@playwright/test';

/**
 * PWA behaviour against a production build (`next build && next start`): the service worker is
 * deliberately not registered under `next dev`.
 *
 * Real install prompts, the iOS Share sheet and launching from a home screen cannot be driven
 * from Playwright. These tests exercise everything up to that boundary.
 */

const KEY = 'os-lab:pwa-install-dismissed';
const DAY = 86_400_000;

const pngSize = (b: Buffer) => ({ w: b.readUInt32BE(16), h: b.readUInt32BE(20) });

async function waitForWorker(page: Page) {
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
}

async function cacheKeys(page: Page): Promise<Record<string, string[]>> {
  return page.evaluate(async () => {
    const out: Record<string, string[]> = {};
    for (const name of await caches.keys()) out[name] = (await (await caches.open(name)).keys()).map((r) => r.url);
    return out;
  });
}

/** Fire the event Chromium raises when the app is installable. `outcome` is what the user will choose. */
async function fireInstallPrompt(page: Page, outcome: 'accepted' | 'dismissed' = 'accepted') {
  await page.evaluate((o) => {
    const w = window as unknown as { __prompted: number };
    w.__prompted = 0;
    const e = new Event('beforeinstallprompt', { cancelable: true }) as Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };
    e.prompt = async () => void (w.__prompted += 1);
    e.userChoice = Promise.resolve({ outcome: o });
    window.dispatchEvent(e);
  }, outcome);
}

const banner = (page: Page) => page.getByRole('region', { name: 'Install OS LAB' });
const menuInstall = (page: Page) => page.getByRole('button', { name: 'Install app' });

test.describe('manifest and icons', () => {
  test('manifest is served with the required fields', async ({ request }) => {
    const res = await request.get('/manifest.webmanifest');
    expect(res.ok()).toBe(true);
    expect(res.headers()['content-type']).toContain('manifest');
    const m = await res.json();
    expect(m).toMatchObject({
      name: 'OS LAB',
      short_name: 'OS LAB',
      description: 'OS Learning made simple.',
      start_url: '/',
      display: 'standalone',
      theme_color: '#d97757',
      background_color: '#faf9f5',
    });
    const has = (size: string, purpose: string) => m.icons.some((i: { sizes: string; purpose: string; type: string }) => i.sizes === size && i.purpose === purpose && i.type === 'image/png');
    expect(has('192x192', 'any')).toBe(true);
    expect(has('512x512', 'any')).toBe(true);
    expect(has('192x192', 'maskable')).toBe(true);
    expect(has('512x512', 'maskable')).toBe(true);
  });

  test('every manifest icon loads, is a PNG, and is the size it claims', async ({ request }) => {
    const m = await (await request.get('/manifest.webmanifest')).json();
    for (const icon of m.icons as { src: string; sizes: string }[]) {
      const res = await request.get(icon.src);
      expect(res.ok(), icon.src).toBe(true);
      expect(res.headers()['content-type']).toContain('image/png');
      const [w, h] = icon.sizes.split('x').map(Number);
      expect(pngSize(await res.body()), icon.src).toEqual({ w, h });
    }
  });

  test('the page links the manifest and a 180px Apple touch icon, and opts into iOS standalone', async ({ page, request }) => {
    await page.goto('/');
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', '/manifest.webmanifest');
    const apple = await page.locator('link[rel="apple-touch-icon"]').getAttribute('href');
    expect(apple).toBe('/icons/apple-touch-icon.png');
    expect(pngSize(await (await request.get(apple!)).body())).toEqual({ w: 180, h: 180 });
    await expect(page.locator('meta[name="apple-mobile-web-app-title"]')).toHaveAttribute('content', 'OS LAB');
    await expect(page.locator('meta[name="mobile-web-app-capable"], meta[name="apple-mobile-web-app-capable"]').first()).toHaveAttribute('content', 'yes');
  });
});

test.describe('service worker', () => {
  test('is served fresh, as JavaScript, with the build id substituted', async ({ request }) => {
    const res = await request.get('/sw.js');
    expect(res.ok()).toBe(true);
    expect(res.headers()['content-type']).toContain('javascript');
    expect(res.headers()['cache-control']).toContain('no-cache');
    expect(res.headers()['x-content-type-options']).toBe('nosniff');
    const body = await res.text();
    expect(body).not.toContain('__BUILD_ID__');
    expect(body).toMatch(/const BUILD_ID = '[0-9a-f]{12}'/);
  });

  test('registers, takes control, and precaches the public shell', async ({ page }) => {
    test.skip(!!test.info().project.use.isMobile, 'same worker on both projects');
    await page.goto('/');
    await waitForWorker(page);
    const caches = await cacheKeys(page);
    const names = Object.keys(caches);
    expect(names.some((n) => n.startsWith('os-lab-static-'))).toBe(true);
    const pages = caches[names.find((n) => n.startsWith('os-lab-pages-'))!];
    expect(pages.map((u) => new URL(u).pathname).sort()).toEqual(['/', '/offline']);
    const statics = caches[names.find((n) => n.startsWith('os-lab-static-'))!].map((u) => new URL(u).pathname);
    expect(statics).toContain('/icons/icon-192.png');
    expect(statics.some((p) => p.startsWith('/_next/static/css/'))).toBe(true);
  });

  test('already-visited pages load offline; an unvisited page gets the offline fallback', async ({ page, context }) => {
    test.skip(!!test.info().project.use.isMobile, 'same worker on both projects');
    await page.goto('/');
    await waitForWorker(page);
    await page.goto('/cpu');
    await expect.poll(async () => Object.values(await cacheKeys(page)).flat().some((u) => u.endsWith('/cpu'))).toBe(true);

    await context.setOffline(true);

    await page.goto('/cpu');
    await expect(page.getByRole('heading', { level: 1 })).toContainText(/CPU/i);
    await expect(page.getByRole('status').filter({ hasText: 'You’re offline' })).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: 'nothing is saved to send later' })).toBeVisible();

    await page.goto('/learn'); // never visited, not precached
    await expect(page.getByRole('heading', { level: 1, name: 'You’re offline' })).toBeVisible();
    await expect(page.getByText('Nothing is queued to send later')).toBeVisible();
    await expect(page.getByRole('status')).toHaveCount(0); // the page explains it; no duplicate pill
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();

    await page.goto('/'); // precached shell
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await context.setOffline(false);
  });

  test('visiting /offline while online does not reload-loop', async ({ page }) => {
    await page.goto('/offline');
    await expect(page.getByRole('heading', { level: 1, name: 'You’re offline' })).toBeVisible();
    const loads: string[] = [];
    page.on('load', () => loads.push(page.url()));
    await page.waitForTimeout(1500);
    expect(loads).toEqual([]); // a reload loop would produce repeated full document loads
  });

  test('never caches auth routes, query URLs, credentialed requests or API traffic', async ({ page }) => {
    test.skip(!!test.info().project.use.isMobile, 'same worker on both projects');
    await page.goto('/');
    await waitForWorker(page);

    for (const path of ['/sign-in', '/sign-up', '/auth/callback#token=SECRET_TOKEN', '/auth/callback?error=unavailable', '/practice?module=cpu', '/about']) {
      await page.goto(path);
    }
    // A credentialed same-origin request and a cross-origin API call, as the app would make.
    await page.evaluate(async () => {
      await fetch('/learn', { headers: { Authorization: 'Bearer SECRET_TOKEN' } }).catch(() => undefined);
      await fetch('http://localhost:9/me', { headers: { Authorization: 'Bearer SECRET_TOKEN' } }).catch(() => undefined);
    });
    await page.goto('/');
    await page.waitForTimeout(500);

    const urls = Object.values(await cacheKeys(page)).flat();
    expect(urls.length).toBeGreaterThan(5);
    for (const u of urls) {
      const url = new URL(u);
      expect(url.search, u).toBe('');
      expect(url.hash, u).toBe('');
      expect(url.origin, u).toBe(new URL(page.url()).origin);
      expect(url.pathname, u).not.toMatch(/^\/(auth|sign-in|sign-up|api|backend)(\/|$)/);
      expect(url.pathname, u).not.toBe('/learn'); // the credentialed fetch must not have been stored
      expect(u).not.toContain('SECRET_TOKEN');
    }
    // Public pages the user did open are cached (that is the feature), and nothing but public shapes is.
    expect(urls.some((u) => new URL(u).pathname === '/about')).toBe(true);
    for (const u of urls) expect(new URL(u).pathname).toMatch(/^(\/|\/about|\/offline|\/_next\/static\/.+|\/icons\/.+|\/[a-z-]+(\.jpg)?)$/);

    // Cached bodies must not contain the token either.
    const leaked = await page.evaluate(async () => {
      for (const name of await caches.keys()) {
        const c = await caches.open(name);
        for (const req of await c.keys()) if ((await (await c.match(req))!.clone().text()).includes('SECRET_TOKEN')) return req.url;
      }
      return null;
    });
    expect(leaked).toBeNull();
  });

  test('sign-out wipes cached pages and the user stays signed out offline', async ({ page, context }) => {
    test.skip(!!test.info().project.use.isMobile, 'drawer layout differs; behaviour is the same');
    await page.addInitScript(() => {
      if (!localStorage.getItem('os-lab:progress:v1')) {
        localStorage.setItem('os-lab:progress:v1', JSON.stringify({ user: { id: 'u1', name: 'Test Student', email: 'student@example.com', provider: 'local' }, token: 'jwt-for-test' }));
      }
    });
    await page.goto('/');
    await waitForWorker(page);
    await page.goto('/cpu');
    await page.goto('/about');
    await expect.poll(async () => Object.values(await cacheKeys(page)).flat().filter((u) => /\/(cpu|about)$/.test(u)).length).toBe(2);
    await expect(page.getByText('student@example.com').first()).toBeVisible();

    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect
      .poll(async () => {
        const keys = await cacheKeys(page);
        const pagesCache = Object.entries(keys).find(([n]) => n.startsWith('os-lab-pages-'));
        return pagesCache ? pagesCache[1].map((u) => new URL(u).pathname) : [];
      })
      .toEqual(['/offline']);

    // The credentials are gone from storage, and offline pages show the guest state.
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('os-lab:progress:v1')!).token)).toBeNull();
    await context.setOffline(true);
    await page.goto('/cpu'); // no longer cached
    await expect(page.getByRole('heading', { level: 1, name: 'You’re offline' })).toBeVisible();
    await expect(page.getByText('student@example.com')).toHaveCount(0);
    await context.setOffline(false);
  });

  /**
   * Playwright cannot intercept the browser's own service-worker update check, so a small proxy
   * stands in for "the server after a new deploy": it forwards everything and, once told to,
   * serves /sw.js with a different build id, which is exactly what a real deploy changes.
   */
  async function withDeployProxy(target: string, run: (proxy: { origin: string; deploy: (buildId: string) => void }) => Promise<void>) {
    let buildId: string | null = null;
    const server: Server = createServer(async (req, res) => {
      try {
        const upstream = await fetch(target + req.url, { redirect: 'manual' });
        let body = Buffer.from(await upstream.arrayBuffer());
        if (req.url === '/sw.js' && buildId) body = Buffer.from(body.toString().replace(/const BUILD_ID = '[0-9a-f]+'/, `const BUILD_ID = '${buildId}'`));
        const skip = ['content-encoding', 'content-length', 'transfer-encoding', 'connection'];
        res.writeHead(upstream.status, Object.fromEntries([...upstream.headers].filter(([k]) => !skip.includes(k))));
        res.end(body);
      } catch {
        res.writeHead(502).end();
      }
    });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    try {
      await run({ origin: `http://localhost:${(server.address() as AddressInfo).port}`, deploy: (id) => void (buildId = id) });
    } finally {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  }

  /** Register a worker, then "deploy" a new build and let the browser find it. Returns the old build id. */
  async function deployNewVersion(page: Page, proxy: { origin: string; deploy: (id: string) => void }) {
    await page.goto(`${proxy.origin}/`);
    await waitForWorker(page);
    const before = await page.evaluate(async () => (await (await fetch('/sw.js', { cache: 'no-store' })).text()).match(/BUILD_ID = '([0-9a-f]+)'/)![1]);
    proxy.deploy('deadbeef0001');
    await page.evaluate(async () => {
      await (await navigator.serviceWorker.getRegistration())!.update();
    });
    return before;
  }
  const updateToast = (page: Page) => page.getByRole('status').filter({ hasText: 'A new version of OS Lab is ready' });

  test('a new version is announced but not applied until the user chooses', async ({ page, baseURL }) => {
    test.skip(!!test.info().project.use.isMobile, 'same worker on both projects');
    await withDeployProxy(baseURL!, async (proxy) => {
      const before = await deployNewVersion(page, proxy);
      await expect(updateToast(page)).toBeVisible();
      await expect(updateToast(page)).toContainText('a simulation you have open will be reset');

      // Nothing was swapped under the user: the old worker still controls the page and its caches are intact.
      await page.waitForTimeout(500);
      expect(Object.keys(await cacheKeys(page)).some((n) => n.endsWith(before))).toBe(true);

      await updateToast(page).getByRole('button', { name: 'Later' }).click();
      await expect(updateToast(page)).toBeHidden();
      expect(Object.keys(await cacheKeys(page)).some((n) => n.endsWith(before))).toBe(true); // still the old version
    });
  });

  test('Update now activates the new worker, reloads, and removes the old caches', async ({ page, baseURL }) => {
    test.skip(!!test.info().project.use.isMobile, 'same worker on both projects');
    await withDeployProxy(baseURL!, async (proxy) => {
      const before = await deployNewVersion(page, proxy);
      await expect(updateToast(page)).toBeVisible();
      const reloaded = page.waitForEvent('load');
      await updateToast(page).getByRole('button', { name: 'Update now' }).click();
      await reloaded;
      await waitForWorker(page);
      await expect.poll(async () => Object.keys(await cacheKeys(page)).filter((n) => n.endsWith('deadbeef0001')).length).toBeGreaterThan(0);
      await expect.poll(async () => Object.keys(await cacheKeys(page)).filter((n) => n.endsWith(before)).length).toBe(0);
      await expect(updateToast(page)).toHaveCount(0);
    });
  });

  test('the very first install does not show an update prompt', async ({ page }) => {
    test.skip(!!test.info().project.use.isMobile, 'same worker on both projects');
    await page.goto('/');
    await waitForWorker(page);
    await page.waitForTimeout(500);
    await expect(updateToast(page)).toHaveCount(0);
  });
});

test.describe('install experience', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');
  });

  test('no browser support and no instructions means no install controls', async ({ page, isMobile }) => {
    if (isMobile) await page.getByRole('button', { name: 'Open navigation' }).click();
    await expect(banner(page)).toHaveCount(0);
    await expect(menuInstall(page)).toHaveCount(0);
  });

  test('Chromium prompt: banner appears, nothing fires until the user clicks, then the prompt runs', async ({ page }) => {
    await expect(async () => {
      await fireInstallPrompt(page);
      await expect(banner(page)).toBeVisible({ timeout: 500 });
    }).toPass();
    await expect(banner(page)).toContainText('Install OS LAB');
    await expect(banner(page)).toContainText('Get quick access to OS Lab directly from your device');
        expect(await banner(page).locator('img').getAttribute('src')).toBe('/icons/icon-192.png');
    expect(await page.evaluate(() => (window as unknown as { __prompted: number }).__prompted)).toBe(0);

    await banner(page).getByRole('button', { name: 'Install App' }).click();
    await expect.poll(() => page.evaluate(() => (window as unknown as { __prompted: number }).__prompted)).toBe(1);
    await expect(banner(page)).toBeHidden(); // accepted: no longer offered
  });

  test('declining the native dialog is remembered like a dismissal', async ({ page }) => {
    await expect(async () => {
      await fireInstallPrompt(page, 'dismissed');
      await expect(banner(page)).toBeVisible({ timeout: 500 });
    }).toPass();
    await banner(page).getByRole('button', { name: 'Install App' }).click();
    await expect(banner(page)).toBeHidden();
    expect(Number(await page.evaluate((k) => localStorage.getItem(k), KEY))).toBeGreaterThan(Date.now());
  });

  test('"Not now" hides the banner for 7 days, across reloads; the sidebar entry remains', async ({ page, isMobile }) => {
    await expect(async () => {
      await fireInstallPrompt(page);
      await expect(banner(page)).toBeVisible({ timeout: 500 });
    }).toPass();
    const t0 = Date.now();
    await banner(page).getByRole('button', { name: 'Not now' }).click();
    await expect(banner(page)).toBeHidden();
    const until = Number(await page.evaluate((k) => localStorage.getItem(k), KEY));
    expect(until - t0).toBeGreaterThan(7 * DAY - 5000);
    expect(until - t0).toBeLessThan(7 * DAY + 5000);

    await page.reload();
    await page.waitForLoadState('networkidle');
    await expect(async () => {
      await fireInstallPrompt(page);
      if (isMobile) await page.getByRole('button', { name: 'Open navigation' }).click({ trial: true });
      await expect(isMobile ? page.getByRole('button', { name: 'Open navigation' }) : menuInstall(page)).toBeVisible({ timeout: 500 });
    }).toPass();
    await expect(banner(page)).toHaveCount(0); // still dismissed after reload

    // Navigating around does not bring it back either.
    await page.goto('/about');
    await page.goto('/');
    await expect(banner(page)).toHaveCount(0);

    // The persistent entry point still starts the install.
    if (isMobile) await page.getByRole('button', { name: 'Open navigation' }).click();
    await fireInstallPrompt(page);
    await menuInstall(page).last().click();
    await expect.poll(() => page.evaluate(() => (window as unknown as { __prompted: number }).__prompted)).toBe(1);
  });

  test('an expired dismissal lets the banner return', async ({ page }) => {
    await page.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, String(Date.now() - 1000)]);
    await page.reload();
    await page.waitForLoadState('networkidle');
    await expect(async () => {
      await fireInstallPrompt(page);
      await expect(banner(page)).toBeVisible({ timeout: 500 });
    }).toPass();
  });

  test('already-installed (standalone) shows no install UI at all', async ({ page, isMobile }) => {
    await page.addInitScript(() => {
      const real = window.matchMedia.bind(window);
      window.matchMedia = (q: string) => (q.includes('display-mode: standalone') ? ({ ...real(q), matches: true, media: q } as MediaQueryList) : real(q));
    });
    await page.reload();
    await page.waitForLoadState('networkidle');
    await fireInstallPrompt(page);
    await page.waitForTimeout(300);
    if (isMobile) await page.getByRole('button', { name: 'Open navigation' }).click();
    await expect(banner(page)).toHaveCount(0);
    await expect(menuInstall(page)).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible(); // the app itself is unaffected
  });
});

test.describe('iOS and macOS Safari guides', () => {
  test.describe('iPhone Safari', () => {
    test.use({
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    });

    test('shows the Safari Add to Home Screen steps, not Android/Chromium instructions', async ({ page }) => {
      await page.goto('/');
      await page.waitForLoadState('networkidle');
      await expect(banner(page)).toBeVisible();
      await banner(page).getByRole('button', { name: 'Install App' }).click();

      const dialog = page.getByRole('dialog', { name: 'Install OS LAB on your iPhone or iPad' });
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole('listitem')).toHaveCount(4);
      await expect(dialog).toContainText('Open OS LAB in Safari');
      await expect(dialog).toContainText('Share');
      await expect(dialog).toContainText('Add to Home Screen');
      await expect(dialog).toContainText('Add');
      await expect(dialog).not.toContainText('Install app');
      await expect(dialog).not.toContainText('⋮');
      await expect(dialog).not.toContainText("You’re in another browser");

      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
    });

    test('guide stays reachable from the menu after dismissing the banner', async ({ page }) => {
      await page.goto('/');
      await page.waitForLoadState('networkidle');
      await banner(page).getByRole('button', { name: 'Not now' }).click();
      await expect(banner(page)).toBeHidden();
      await page.getByRole('button', { name: 'Open navigation' }).click();
      await menuInstall(page).click();
      await expect(page.getByRole('dialog', { name: /iPhone or iPad/ })).toBeVisible();
    });
  });

  test.describe('iPhone Chrome', () => {
    test.use({
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/124.0.0.0 Mobile/15E148 Safari/604.1',
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
    test('tells the user to switch to Safari', async ({ page }) => {
      await page.goto('/');
      await page.waitForLoadState('networkidle');
      await banner(page).getByRole('button', { name: 'Install App' }).click();
      await expect(page.getByRole('dialog')).toContainText('You’re in another browser');
    });
  });

  test.describe('macOS Safari 17', () => {
    test.use({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15' });
    test('shows the Add to Dock steps', async ({ page, isMobile }) => {
      test.skip(isMobile, 'desktop only');
      await page.goto('/');
      await page.waitForLoadState('networkidle');
      await banner(page).getByRole('button', { name: 'Install App' }).click();
      const dialog = page.getByRole('dialog', { name: 'Install OS LAB on your Mac' });
      await expect(dialog).toContainText('Add to Dock');
    });
  });
});

test('installed or not, the dashboard and navigation still work', async ({ page, isMobile }) => {
  await page.goto('/');
  if (isMobile) await page.getByRole('button', { name: 'Open navigation' }).click();
  await page.getByRole('link', { name: 'CPU Scheduling' }).last().click();
  await expect(page).toHaveURL(/\/cpu$/);
});
