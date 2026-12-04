# Installable app (PWA)

OS Lab can be installed from the browser and launched from a home screen, Dock, Start menu or app
launcher. It is the same Next.js app, not a second codebase.

## What users get

| Platform | How it installs |
| --- | --- |
| Android (Chrome, Edge, Samsung Internet) | **Install App** button (dashboard banner or sidebar) triggers the browser's native install dialog |
| Windows, Linux, ChromeOS, macOS (Chrome, Edge) | Same button and dialog |
| iPhone / iPad (Safari) | Button opens a four-step guide: open in Safari → Share → **Add to Home Screen** → **Add** |
| macOS Safari 17+ | Button opens a guide for **File → Add to Dock** |
| Firefox desktop and other browsers with no install support | No install controls are shown |

Installed OS Lab opens in its own window (`display: standalone`) and never shows the install
banner or sidebar entry again.

The banner can be dismissed with **Not now**. It stays hidden for 7 days (also applied when the
native dialog is declined). The sidebar's **Install app** entry remains. Change the period at build
time with `NEXT_PUBLIC_PWA_INSTALL_DISMISS_DAYS` (a positive number of days). Dismissal lives in
`localStorage` under `os-lab:pwa-install-dismissed` and has no role in authentication.

## Moving parts

| File | Role |
| --- | --- |
| `apps/web/src/app/manifest.ts` | Web App Manifest, served at `/manifest.webmanifest` |
| `apps/web/public/icons/` | 192/512 `any` icons, 192/512 `maskable` icons, 180px Apple touch icon |
| `tools/generate-pwa-icons.mjs` | Regenerates the icons from the existing logo mark (only needed if the logo changes) |
| `apps/web/sw/service-worker.js` | The service worker source |
| `apps/web/src/app/sw.js/route.ts` | Serves it at `/sw.js` (root scope), stamping a per-deploy build id |
| `apps/web/src/lib/pwa/` | Install state (`install.ts`), UA/dismissal helpers (`platform.ts`), worker client (`sw-client.ts`) |
| `apps/web/src/components/pwa/` | Install banner + sidebar entry, iOS/Safari guide dialog, update + offline notices, worker registration |
| `apps/web/src/app/offline/` | The offline fallback page |
| `apps/web/e2e/pwa.spec.ts`, `pwa-unit.spec.ts` | Tests |

The manifest's `theme_color` is the brand orange (`--brand`) and `background_color` is the app canvas
(`--canvas`). The runtime `<meta name="theme-color">` still follows light/dark. `orientation` is
`any` on purpose: a manifest cannot lock phones only, and the simulators' charts want landscape.

## Caching and security model

OS Lab's API is on another origin (`NEXT_PUBLIC_API_URL`), uses a bearer token held in the browser,
and every page is rendered from the browser's own `localStorage`. The worker is built around that:

**The worker only ever handles same-origin `GET` requests.** It never sees the API, Google OAuth or
any request carrying an `Authorization` header, so no token, profile, progress or feedback response
can reach a cache.

| Request | Handling |
| --- | --- |
| `/_next/static/*` (hashed build assets, fonts) | cache-first |
| `/icons/*`, manifest, same-origin images and fonts | stale-while-revalidate |
| Page navigations (no query string) | network-first; a successful, public HTML response is cached per path; if offline serve that copy, else `/offline` |
| `/auth/*`, `/sign-in`, `/sign-up`, `/api/*`, `/backend/*`, `/sw.js`, `/_next/data/*`, `/_next/image` | never touched |
| Any URL with a query string, RSC/`_rsc` requests, non-GET requests | never touched |
| Non-200, redirected, opaque/cross-origin or `Cache-Control: no-store` responses | never stored |

Further guarantees:

- Cached HTML contains no per-user data (it is identical for every visitor), so caches cannot be
  shared between users in a harmful way. The OAuth token arrives in a URL *fragment* on `/auth/callback`,
  which is never sent to the server or the worker and is never cached.
- Nothing is queued or replayed. There is no background sync and no offline data synchronisation.
- On sign-out the page asks the worker to drop its page cache (defence in depth, since none of it is private).
- Caches are versioned by build id and deleted on activation of a new worker.
- `/sw.js` is served `no-cache, no-store` with `X-Content-Type-Options: nosniff` and a strict CSP.
- Backend authentication, CORS and tenant/user isolation are untouched.

## Offline behaviour

- A banner explains when the device is offline and what needs a connection (signing in or out, syncing
  progress, sending feedback, opening pages not visited yet).
- Pages already opened, plus the dashboard and `/offline`, load from cache. Anything else shows `/offline`.
- Simulators run entirely in the browser, so a cached simulator page works offline.
- Anything recorded offline stays in this browser. For a signed-in student it is **not** replayed to the
  server later (the existing client sends progress fire-and-forget); that is unchanged by this work.

## Updates

A worker is installed per deploy but waits. When one is ready, a notice offers **Update now** or **Later**.
Only **Update now** activates it and reloads. The notice warns that a simulation currently open will be reset
(saved progress is kept). Browsers re-check at most hourly and whenever the tab becomes visible.

The build id is a hash of the worker source plus `APP_BUILD_ID`, `VERCEL_GIT_COMMIT_SHA` or
`RENDER_GIT_COMMIT` when set. On hosts that set none of these, set `APP_BUILD_ID` in CI to get an update
notice on every deploy. Without it the notice appears only when the worker source itself changes
(the app still updates normally because pages are network-first and assets are hashed).

## Deployment requirements

- **HTTPS** in production (Vercel provides it). `localhost` counts as secure for local testing.
- The worker is registered in **production builds only**, so `next dev` never serves stale code. Test with
  `pnpm --filter @os-lab/web build && pnpm --filter @os-lab/web start`.
- **CSP:** none is set today. If one is added it needs `manifest-src 'self'`, `worker-src 'self'`, and
  `script-src`/`connect-src` that still allow the app and the API origin.
- Serve `/sw.js` and `/manifest.webmanifest` from the site root; do not put a CDN cache in front of `/sw.js`.
- The Render API needs no change. Web push is **not** implemented (no VAPID keys or subscriptions), though the
  root-scope worker leaves room for it.

## Testing

```bash
pnpm --filter @os-lab/web build
pnpm --filter @os-lab/web start &      # or let Playwright start it
pnpm --filter @os-lab/web test:e2e     # includes pwa.spec.ts and pwa-unit.spec.ts
```

Optional environment: `E2E_PORT` (default 3000) and `CHROMIUM_PATH` (use a specific Chromium) for Playwright;
`NEXT_DIST_DIR` to build into another folder so a running `next dev` is left alone (note Next may then add that
folder to `tsconfig.json`; undo that edit).

**Cannot be automated** (verify on hardware before announcing): the real Chrome/Edge install dialog, the
iOS Share sheet and "Add to Home Screen", the installed icon/splash/status bar on Android and iOS, and
maskable-icon cropping on a real launcher. The e2e suite simulates `beforeinstallprompt`, standalone mode and
iOS/macOS user agents.

## Known limitations

- iOS offers no install event and no way to detect an already-added home-screen app from Safari, so the
  banner can still appear there until dismissed.
- The install event can fire before the app has hydrated on very fast loads; the sidebar/banner then
  appear on the browser's next event or page load.
- Safari before 17 on macOS, and desktop Firefox, cannot install web apps.
