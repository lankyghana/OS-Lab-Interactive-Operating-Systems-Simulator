/* OS Lab service worker.
 *
 * Served at /sw.js by src/app/sw.js/route.ts, which fills in the BUILD_ID constant below at
 * build time so every deploy produces a byte-different worker and browsers detect the update.
 *
 * WHAT THIS WORKER IS FOR: making the public, client-rendered app shell installable and
 * letting pages the user has already opened load without a connection.
 *
 * WHAT IT DELIBERATELY DOES NOT DO (security):
 *  - It only ever touches same-origin GET requests. The OS Lab API lives on another origin
 *    (NEXT_PUBLIC_API_URL) and is never intercepted, so no authenticated response, token,
 *    profile, progress or feedback payload can reach a cache.
 *  - It never handles a request that carries an Authorization header.
 *  - It never caches /auth/* (OAuth hand-off), /sign-in, /sign-up, URLs with a query string,
 *    React Server Component or data requests, or any non-200 / non-basic response.
 *  - It never queues, replays or syncs a write. There is no background sync.
 *  - Pages are cached per-URL and contain no per-user data: OS Lab renders from the browser's
 *    own localStorage, so cached HTML is identical for every visitor.
 *  - On sign-out the page asks this worker to drop the page cache (defence in depth).
 */
'use strict';

const BUILD_ID = '__BUILD_ID__';
const PREFIX = 'os-lab-';
const CACHE_STATIC = `${PREFIX}static-${BUILD_ID}`;
const CACHE_PAGES = `${PREFIX}pages-${BUILD_ID}`;
const CACHES_CURRENT = [CACHE_STATIC, CACHE_PAGES];

const OFFLINE_URL = '/offline';
/** Public app shell fetched at install time, alongside the hashed assets it references. */
const PRECACHE_PAGES = [OFFLINE_URL, '/'];
const PRECACHE_ASSETS = ['/icons/icon-192.png', '/icons/icon-512.png'];

const MAX_PAGES = 60;
const MAX_STATIC = 400;

/** Paths whose responses are never stored, and which this worker never answers. */
const NEVER_CACHE = [/^\/auth(\/|$)/, /^\/sign-in(\/|$)/, /^\/sign-up(\/|$)/, /^\/sw\.js$/, /^\/api(\/|$)/, /^\/backend(\/|$)/, /^\/_next\/data\//, /^\/_next\/image/];

/**
 * Decide how a request is handled. Pure, so it can be unit-tested without a browser.
 * @returns 'ignore' (let the network handle it, untouched) | 'navigate' | 'static' | 'asset'
 */
function classify(method, urlString, origin, mode, destination, hasAuthorization, hasRscHeader) {
  if (method !== 'GET') return 'ignore';
  const url = new URL(urlString);
  if (url.origin !== origin) return 'ignore'; // the API, Google OAuth, anything cross-origin
  if (hasAuthorization) return 'ignore';
  if (hasRscHeader || url.searchParams.has('_rsc')) return 'ignore';
  if (NEVER_CACHE.some((re) => re.test(url.pathname))) return 'ignore';
  if (mode === 'navigate') return url.search === '' ? 'navigate' : 'ignore';
  if (url.pathname.startsWith('/_next/static/')) return 'static';
  if (url.search === '' && (url.pathname.startsWith('/icons/') || url.pathname === '/manifest.webmanifest' || destination === 'image' || destination === 'font')) return 'asset';
  return 'ignore';
}

/**
 * A response is only worth storing if it is a plain, successful, same-origin one.
 * ('default' is what clean() produces when it re-wraps a same-origin response that followed a redirect.)
 */
function cacheable(response) {
  return !!response && response.status === 200 && (response.type === 'basic' || response.type === 'default') && !response.redirected && !/\bno-store\b/i.test(response.headers.get('Cache-Control') || '');
}

/**
 * One cache key per page, whether it is reached as /cpu or /cpu/ (static hosting with trailing slashes).
 * Only ever called with a same-origin, query-free URL.
 */
function pageKey(urlString) {
  const url = new URL(urlString);
  return url.origin + (url.pathname.length > 1 ? url.pathname.replace(/\/+$/, '') : '/');
}

/**
 * A response that followed a redirect (e.g. /offline -> /offline/ on Apache) cannot be served to a navigation,
 * so re-wrap its body in a fresh, un-redirected response before storing it.
 */
function clean(response) {
  return response.redirected ? new Response(response.body, { status: response.status, statusText: response.statusText, headers: response.headers }) : response;
}

/** Hashed build assets referenced by a page's HTML, so the offline page can render with its styles and scripts. */
function assetUrlsIn(html) {
  const found = html.match(/\/_next\/static\/[^"'\\\s)<>]+/g) || [];
  return Array.from(new Set(found.map((u) => u.replace(/&amp;/g, '&'))));
}

async function trim(cacheName, max) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - max; i++) await cache.delete(keys[i]);
}

async function precache() {
  const statics = await caches.open(CACHE_STATIC);
  const pages = await caches.open(CACHE_PAGES);
  const assets = new Set(PRECACHE_ASSETS);

  for (const path of PRECACHE_PAGES) {
    let res;
    try {
      res = clean(await fetch(path, { cache: 'reload', credentials: 'omit' }));
    } catch (err) {
      if (path === OFFLINE_URL) throw err; // without the offline page the install is useless; retry later
      continue;
    }
    if (!cacheable(res)) {
      if (path === OFFLINE_URL) throw new Error('offline page unavailable');
      continue;
    }
    assetUrlsIn(await res.clone().text()).forEach((u) => assets.add(u));
    await pages.put(path, res);
  }

  await Promise.all(
    Array.from(assets).map(async (u) => {
      try {
        const res = await fetch(u, { credentials: 'omit' });
        if (cacheable(res)) await statics.put(u, res);
      } catch {
        /* best effort: runtime caching will pick it up */
      }
    }),
  );
}

const IS_WORKER = typeof self !== 'undefined' && typeof self.addEventListener === 'function' && typeof window === 'undefined';

if (IS_WORKER) self.addEventListener('install', (event) => {
  // No skipWaiting() here on purpose: an updated worker waits until the user chooses
  // "Update now", so a deploy never swaps the app under someone mid-simulation.
  event.waitUntil(precache());
});

if (IS_WORKER) self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(names.filter((n) => n.startsWith(PREFIX) && !CACHES_CURRENT.includes(n)).map((n) => caches.delete(n)));
      await self.clients.claim();
    })(),
  );
});

if (IS_WORKER) self.addEventListener('message', (event) => {
  const type = event.data && event.data.type;
  if (type === 'SKIP_WAITING') {
    self.skipWaiting();
  } else if (type === 'CLEAR_PRIVATE_CACHES') {
    // Sign-out. Nothing private is stored, but drop every page copy anyway and re-seed only the public shell.
    event.waitUntil(
      (async () => {
        await caches.delete(CACHE_PAGES);
        const pages = await caches.open(CACHE_PAGES);
        try {
          const res = clean(await fetch(OFFLINE_URL, { cache: 'reload', credentials: 'omit' }));
          if (cacheable(res)) await pages.put(OFFLINE_URL, res);
        } catch {
          /* offline: the page cache stays empty until the next visit */
        }
        if (event.source && event.source.postMessage) event.source.postMessage({ type: 'PRIVATE_CACHES_CLEARED' });
      })(),
    );
  }
});

async function networkFirstPage(request) {
  const key = pageKey(request.url); // one entry per page
  try {
    const res = await fetch(request);
    if (cacheable(res) && /text\/html/i.test(res.headers.get('Content-Type') || '')) {
      const pages = await caches.open(CACHE_PAGES);
      await pages.put(key, res.clone());
      trim(CACHE_PAGES, MAX_PAGES);
    }
    return res;
  } catch {
    const cached = await caches.match(key, { cacheName: CACHE_PAGES });
    if (cached) return cached;
    const offline = await caches.match(OFFLINE_URL, { cacheName: CACHE_PAGES });
    return offline || new Response('You are offline.', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  }
}

async function cacheFirstStatic(request) {
  const cache = await caches.open(CACHE_STATIC);
  const hit = await cache.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  if (cacheable(res)) {
    await cache.put(request, res.clone());
    trim(CACHE_STATIC, MAX_STATIC);
  }
  return res;
}

async function staleWhileRevalidate(request) {
  const cache = await caches.open(CACHE_STATIC);
  const hit = await cache.match(request);
  const refresh = fetch(request)
    .then(async (res) => {
      if (cacheable(res)) await cache.put(request, res.clone());
      return res;
    })
    .catch(() => undefined);
  return hit || (await refresh) || Response.error();
}

if (IS_WORKER) {
  self.addEventListener('fetch', (event) => {
    const { request } = event;
    const kind = classify(
      request.method,
      request.url,
      self.location.origin,
      request.mode,
      request.destination,
      request.headers.has('Authorization'),
      request.headers.has('RSC'),
    );
    if (kind === 'ignore') return; // not intercepted: the browser handles it exactly as if no worker existed
    if (kind === 'navigate') event.respondWith(networkFirstPage(request));
    else if (kind === 'static') event.respondWith(cacheFirstStatic(request));
    else event.respondWith(staleWhileRevalidate(request));
  });
}

if (typeof module !== 'undefined' && module.exports) module.exports = { classify, cacheable, assetUrlsIn, pageKey, clean, BUILD_ID };
