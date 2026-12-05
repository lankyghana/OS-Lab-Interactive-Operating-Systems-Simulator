# Deploying OS Lab on cPanel

This guide takes OS Lab from this repository to **https://simulator.lankystocks.com** on a cPanel host. Menu names below follow cPanel's standard layout; the wording differs slightly between cPanel versions and themes.

## What gets deployed

| Part | What it is | Where | Address |
|---|---|---|---|
| Website | Static files (HTML/JS/CSS), no server process | Document root of the domain | https://simulator.lankystocks.com |
| API | NestJS app: accounts, Google sign-in, progress, feedback email | cPanel **Setup Node.js App** | https://simulator-api.lankystocks.com |
| Database | MySQL / MariaDB | cPanel **MySQL Databases** | `localhost`, used only by the API |

The website calls the API from the browser, so the API needs its own HTTPS address. The name `simulator-api.lankystocks.com` is a suggestion; if you pick another, pass it to the build in step 1 and use it everywhere below.

Without the API the website still works as a guest: every simulator runs in the browser and progress is saved in that browser. The API adds accounts, Google sign-in, synced progress and the feedback form.

## 1. Build the upload packages (on your computer)

You need Node.js 20+ and pnpm 9 (`corepack enable`), and an internet connection.

```bash
pnpm install
pnpm package:cpanel                            # API at https://simulator-api.lankystocks.com
pnpm package:cpanel https://api.example.com    # or give a different API address
```

This produces, in `dist/cpanel/`:

- `os-lab-web.zip`: the website, including the `.htaccess` file.
- `os-lab-api.zip`: the compiled API, its `package.json`, the Prisma schema and the database migration.

The API address is compiled into the website, so **rebuild and re-upload the website whenever it changes.**

## 2. Create the database

1. cPanel → **MySQL Databases**. Create a database (for example `oslab`), then a user with a strong password, then **Add User To Database** with *All Privileges*.
2. cPanel prefixes both names with your account name, so they will look like `acct_oslab` and `acct_oslabu`. Note the exact names and the password.
3. Extract `os-lab-api.zip` on your computer and open the folders under `prisma/migrations/`. Each holds a `migration.sql`; they apply **in folder-name order** (`..._init` first).
4. cPanel → **phpMyAdmin** → click your database on the left → **Import** → choose the first `migration.sql` → **Import**, then the next one, and so on. You should see 7 new tables (`User`, `SimulationRun`, and so on). Every migration after `init` only adds things (for example an index), so it is safe to import while the site is running. Never re-import one that has already run.

Your connection string is then:

```
mysql://acct_oslabu:PASSWORD@localhost:3306/acct_oslab
```

Special characters in the password must be URL-encoded (`@` → `%40`, `#` → `%23`, `/` → `%2F`, `:` → `%3A`).

## 3. Create the API

1. cPanel → **Domains** → **Create A New Domain** (older cPanel: **Subdomains**). Enter `simulator-api.lankystocks.com`. Untick *Share document root* and accept the suggested folder; nothing is served from it.
2. cPanel → **SSL/TLS Status** → **Run AutoSSL**, and wait until both `simulator.lankystocks.com` and `simulator-api.lankystocks.com` show a valid certificate. Google sign-in requires HTTPS.
3. cPanel → **File Manager**. Go to your home folder (not `public_html`), create a folder `oslab-api`, upload `os-lab-api.zip` into it and **Extract**.
4. cPanel → **Setup Node.js App** → **Create Application**:
   - **Node.js version:** 20 or newer
   - **Application mode:** Production
   - **Application root:** `oslab-api`
   - **Application URL:** `simulator-api.lankystocks.com`
   - **Application startup file:** `dist/main.js`
5. In the same screen add these **Environment variables** (do not set `PORT`: the host provides it):

   | Name | Value |
   |---|---|
   | `NODE_ENV` | `production` |
   | `DATABASE_URL` | the connection string from step 2 |
   | `JWT_SECRET` | a long random value, **at least 32 characters**: `openssl rand -hex 32` (or `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`). In production the API refuses to start with a shorter or placeholder value (for example `change-me`) |
   | `WEB_URL` | `https://simulator.lankystocks.com` (no trailing slash) |
   | `GOOGLE_CLIENT_ID` | from step 4 below |
   | `GOOGLE_CLIENT_SECRET` | from step 4 below |
   | `GOOGLE_CALLBACK_URL` | `https://simulator-api.lankystocks.com/auth/google/callback` |
   | `FEEDBACK_TO` | `feedback@simulator.lankystocks.com` |
   | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | from step 6 below |
   | `TRUST_PROXY`, `IP_DIAGNOSTICS_TOKEN` | optional now, but check them before launch: see *Client IP address* below |

   The connection pool, rate limits and password hashing have safe defaults and need no variables. The tuning knobs are listed under *Performance, limits and monitoring* below and in `apps/api/.env.example`.

6. Click **Run NPM Install**. This installs the dependencies and builds the database client for the server; it can take a few minutes and needs outbound internet from the server. **On many cPanel hosts this button fails** (see *Troubleshooting*, "Run NPM Install fails with *Could not find Prisma Schema*"). If it does, do step 7 instead.
7. **Install from Terminal** (cPanel → **Terminal**), then fix the engine link. Use the activation command shown on the Node.js App screen ("Enter to the virtual environment"); the version number in the path is the Node version you chose:

   ```bash
   source ~/nodevenv/oslab-api/22/bin/activate && cd ~/oslab-api
   npm install --ignore-scripts
   npx prisma generate --schema=$HOME/oslab-api/prisma/schema.prisma
   rm -rf node_modules/@os-lab/engine && cp -r engine node_modules/@os-lab/engine
   find . -path ./node_modules -prune -o -type d -exec chmod 755 {} +
   find . -path ./node_modules -prune -o -type f -exec chmod 644 {} +
   ```

   Repeat the last four commands (and not **Run NPM Install**) every time you reinstall or upload a new API zip.
8. Click **Restart**, then open **https://simulator-api.lankystocks.com/health**. It should answer `{"status":"ok", ...}`. If it does not, see *Troubleshooting*.

**Prefer a file?** Instead of typing them into that screen, put the same names and values in a file called `.env` inside `oslab-api/`: rename `env.example` from the zip and fill it in. The app reads it on start-up; a value set on the cPanel screen wins over the same name in the file. Keep it in the app folder, never in `public_html`.

Whenever you change an environment variable, click **Restart**.

## 4. Set up Google sign-in

1. Open the [Google Cloud console](https://console.cloud.google.com/), create or choose a project, then **APIs & Services → OAuth consent screen**. Fill in the app name (OS Lab), a support email and a developer contact email. Add `simulator.lankystocks.com` as an authorised domain.
2. Set the publishing status to **In production**. While it says *Testing*, only the test users you list can sign in. The `email` and `profile` scopes do not require Google's verification review.
3. **APIs & Services → Credentials → Create credentials → OAuth client ID**, type **Web application**.
   - **Authorised redirect URIs:** `https://simulator-api.lankystocks.com/auth/google/callback`. It must match `GOOGLE_CALLBACK_URL` exactly, character for character.
   - **Authorised JavaScript origins:** leave empty; the redirect happens on the server.
4. Copy the **Client ID** and **Client secret** into `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in step 3.5, then **Restart** the app.

How it behaves: only a *verified* Google email is accepted. If someone already registered that email with a password, signing in with Google links to that account and removes the password, since email/password sign-up does not verify addresses. If Google is not configured or the user cancels, they are returned to the website with a message.

## 5. Upload the website

1. cPanel → **File Manager**. Open the **document root of `simulator.lankystocks.com`** (it is shown under *Domains*, often `public_html` or `public_html/simulator`).
2. Open **Settings** (top right) and tick **Show Hidden Files (dotfiles)**: the site depends on a `.htaccess` file.
3. Upload `os-lab-web.zip` there and **Extract**. The folder should now contain `index.html`, `_next/`, `help/`, `.htaccess` and so on directly (not inside another folder).
4. Open https://simulator.lankystocks.com. You should see the dashboard, and **Sign in → Continue with Google** should go to Google.

The `.htaccess` file forces HTTPS, serves the custom 404 page, sets caching (hashed files for a year, pages revalidated, the service worker never cached) and basic security headers.

## 6. Feedback email

The Help & Feedback form posts to the API, which sends the message by SMTP to `feedback@simulator.lankystocks.com`.

1. cPanel → **Email Accounts** → create `feedback@simulator.lankystocks.com`.
   - cPanel can only create mailboxes on domains it manages as a full domain (the main domain or an *addon* domain). If `simulator.lankystocks.com` was added as a subdomain it will not be offered. Either add it as an addon domain, or create `feedback@lankystocks.com` instead, set `FEEDBACK_TO` to it, change `feedbackEmail` in `apps/web/src/content/about.ts` to match, and rebuild the website.
2. Next to that mailbox click **Connect Devices** and read the **Outgoing** (SMTP) settings. Use them as:

   | Variable | Value |
   |---|---|
   | `SMTP_HOST` | the mail server name shown there |
   | `SMTP_PORT` | `465` (SSL) |
   | `SMTP_USER` | the full mailbox address |
   | `SMTP_PASS` | that mailbox's password |
   | `SMTP_FROM` | `OS Lab <feedback@simulator.lankystocks.com>` |

3. cPanel → **Email Deliverability**: make sure SPF and DKIM show as valid for the domain, or messages may land in spam. The page offers a *Repair* button.
4. Restart the Node.js app, then send a test from https://simulator.lankystocks.com/help/.

If SMTP is not configured, the form tells the visitor and offers a link that opens their mail app addressed to the feedback address, so no message is silently lost.

## Performance, limits and monitoring

Read this before announcing the site to a large group. Shared hosting has hard ceilings that no code change removes; this section says what the API now does to stay inside them and what to check on your host.

### Environment variables for scale

All optional; the defaults suit a classroom. Real environment variables (the Node.js App screen), not only a `.env` file, are the reliable place. Restart after a change.

| Variable | Default | Purpose |
|---|---|---|
| `DATABASE_URL` | none (required) | Add `?connection_limit=N` to pick the pool size yourself |
| `DATABASE_CONNECTION_LIMIT` | `5` | Pool size used when the URL has no `connection_limit` |
| `TRUST_PROXY` | loopback + private ranges | Which proxies' `X-Forwarded-For` is believed (*Client IP address*) |
| `IP_DIAGNOSTICS_TOKEN` | unset (endpoint off) | Temporarily enables `/diagnostics/client-ip` |
| `RATE_LIMIT_LOGIN_PER_IP_PER_MINUTE` | `120` | Sign-in attempts of any kind per IP per minute |
| `RATE_LIMIT_LOGIN_FAILURES_PER_IP` | `200` | Failed sign-ins per IP per 15 minutes |
| `RATE_LIMIT_LOGIN_FAILURES_PER_ACCOUNT` | `10` | Failed sign-ins per account per 15 minutes |
| `RATE_LIMIT_REGISTER_PER_IP_PER_HOUR` | `200` | Sign-ups per IP per hour |
| `RATE_LIMIT_REGISTER_PER_ACCOUNT_PER_HOUR` | `5` | Sign-up attempts per email address per hour |
| `RATE_LIMIT_API_PER_USER_PER_MINUTE` | `240` | Other API calls per signed-in account per minute |
| `RATE_LIMIT_API_PER_IP_PER_MINUTE` | `600` | Other API calls per IP per minute (visitors not signed in) |
| `RATE_LIMIT_FEEDBACK_PER_HOUR` | `15` | Feedback messages per client per hour |
| `PASSWORD_SCRYPT_LOG_N` | `15` | Password hashing cost (about 100 ms, 32 MB per hash) |
| `PASSWORD_HASH_CONCURRENCY` / `PASSWORD_HASH_MAX_QUEUE` | `2` / `400` | Hashes at once / how many may wait before the API answers 503 |
| `AUTH_USER_CACHE_SECONDS` | `30` | How long "this account still exists" is remembered (`0` = check every request) |
| `SIMULATION_HISTORY_LIMIT` | `1000` | Newest simulation runs kept per student |

How the limits are shaped: a class shares one public IP, so the per-IP allowances are generous and the strict brake is **per account** (email addresses are compared ignoring case, `+tag` suffixes, and Gmail dots, so trivial spelling changes do not earn extra tries). Signed-in requests are counted per account, so students never throttle each other. A refused request answers **429** with a `Retry-After` header and a message the website shows as is.

The counters live in the API process's memory. They reset when the app restarts and are not shared between processes: if your host runs several instances of the app, each enforces its own limit (the effective limit is the number of instances times the setting). A restart therefore clears a lockout. That is acceptable for this purpose, but it is not a durable ban list.

### Database connections

Prisma opens a pool per process, and one `PrismaService` is shared by the whole API. By default it is capped at `connection_limit=5` with a 20 s wait. The API also closes the pool on shutdown (restart or deploy) so connections are not left dangling.

Choose the number from your host's limit, not from guesswork. In phpMyAdmin → **SQL** run:

```sql
SHOW VARIABLES LIKE 'max_user_connections';
SHOW VARIABLES LIKE 'max_connections';
SHOW STATUS LIKE 'Threads_connected';
```

- `max_user_connections` is the ceiling for your whole cPanel account (the API, phpMyAdmin, and any other site share it). Keep `connection_limit` x (number of API processes) comfortably below it, leaving room for yourself. A value of `0` means no per-user cap.
- Too low: requests wait for a connection and then fail with a *pool timeout* in `stderr.log`. Too high: MySQL answers *too many connections* (`max_user_connections` exceeded) and the API starts failing for everyone. Change it by editing `DATABASE_URL` or `DATABASE_CONNECTION_LIMIT`, then restart.
- The startup log prints the pool settings in effect, never the password or host.

### Client IP address (`TRUST_PROXY`)

Per-IP limits only work if the API sees each visitor's real address. Behind cPanel the request reaches Node through Apache/LiteSpeed and Passenger, so the address arrives in `X-Forwarded-For`, but the API must be told whose word to take for that header. Trusting too much lets any visitor invent an address and dodge limits; trusting nothing makes everyone look like the server.

By default the API believes `X-Forwarded-For` only from loopback and private-network senders, which is what a same-server proxy looks like. If it cannot determine an address at all, per-IP limits are switched off (with a warning in `stderr.log`) and the per-account limits keep working, rather than locking everybody out together.

Verify it once on the real server, before launch:

1. Set `IP_DIAGNOSTICS_TOKEN` to a random value of at least 16 characters and restart.
2. From your computer: `curl -H "X-Diagnostics-Token: YOURTOKEN" https://simulator-api.lankystocks.com/diagnostics/client-ip`
3. Run it again from a different network (phone data instead of Wi-Fi). Compare:
   - `ip` should be each network's own public address (check with any "what is my IP" site) and differ between the two. If both are the same or are `127.0.0.1` / `10.x` / `192.168.x`, the real address is not reaching the app.
   - `socketAddress` is the proxy that connected to Node, `forwardedFor` is what the proxy sent. `notes` explains the likely cause.
4. Fix `TRUST_PROXY` from the result and repeat: a number such as `1` trusts that many proxy hops (the right-most address wins, so a visitor cannot prepend a fake one); a list such as `loopback, 10.0.0.0/8` trusts only those senders; `false` trusts nothing. Avoid `true`.
5. Also try a forged header: `curl -H "X-Diagnostics-Token: ..." -H "X-Forwarded-For: 1.2.3.4" ...`. `ip` must **not** become `1.2.3.4` unless the real connection came from a proxy you trust, and then only as that proxy would report it.
6. **Remove `IP_DIAGNOSTICS_TOKEN` and restart.** Without it the endpoint answers 404 to everyone. It reveals only what the caller's own request contains, and the API warns at start-up while it is enabled.

If your host forwards the visitor address in a header other than `X-Forwarded-For`, or not at all, ask their support how the real address is passed; the per-account limits protect sign-in meanwhile.

### Passenger and shared-hosting limits

What to expect depends on your host and plan, so confirm these with your provider instead of assuming:

- **Settings on the Node.js App screen.** Some cPanel versions let you edit nothing beyond version, mode, root, URL, startup file and variables. Others expose Passenger options (maximum instances, request queue size, startup timeout) or let you add them to the app's `.htaccess`/`Passengerfile.json`. Where available, a small number of instances (1-2) with a request queue of 100 or more suits this API; more instances multiply memory and database use. If you cannot set them, the host's defaults apply.
- **Memory and CPU caps** (CloudLinux LVE is common): plans commonly allow somewhere around 1-2 GB of RAM, one CPU core and a few dozen processes, but check yours. A hash needs about 32 MB for 100 ms, a few at once is fine, and the API limits how many run concurrently (`PASSWORD_HASH_CONCURRENCY`).
- **Cold starts.** Passenger stops an idle app and starts it on the next request, so the first visitor after a quiet period waits several seconds (Node boot plus database connect). To avoid it before a lesson, open `/health` a minute beforehand, or set up an uptime monitor (cPanel cron with `curl`, or a free external monitor) to call `https://simulator-api.lankystocks.com/health` every 5 minutes. Check your host's policy on keep-alive pings.
- **Single event loop.** Node handles requests concurrently but runs JavaScript on one thread. Password hashing is done off that thread so sign-ins do not freeze other requests; very large bursts are queued, and past the queue the API answers 503 with `Retry-After` rather than timing out.

### Telling failures apart

| What you see | Meaning | What to do |
|---|---|---|
| **429** with `Retry-After`, from the API | The API's own limit. Working as designed | Wait; raise a `RATE_LIMIT_*` value only if real students are hit |
| **503** with the message *"The server is busy signing in a lot of people"* and `Retry-After` | The API's hashing queue is full | Students retry in a few seconds; consider a higher plan if frequent |
| **503** with a plain host-styled page, or *Service Unavailable* before the app loads | Passenger could not start the app or its queue is full | Open `stderr.log`; check for a crash at start (bad `DATABASE_URL`, missing `JWT_SECRET`) and for memory kills |
| **508 Resource Limit Reached** | The host's CPU/memory/process cap for your account was hit (CloudLinux LVE) | cPanel → **Resource Usage** shows which; reduce load or upgrade the plan |
| **500** and `Can't reach database server` / `pool timeout` / `too many connections` in `stderr.log` | Database unreachable or the connection cap is hit | See *Database connections*; lower `connection_limit` or free other connections |
| First request after idle is slow, later ones are fast | Cold start | See *Passenger and shared-hosting limits* |

### Monitoring

- cPanel → **Resource Usage**: CPU, memory, entry processes, and the count of "faults" (the moments a cap was hit). Check it during and after a busy lesson.
- The Node.js app's `stderr.log` (linked from **Setup Node.js App** or in the application root): start-up pool settings, `RateLimit` and `AuthRateLimiter` warnings, database errors.
- phpMyAdmin → **Status** or `SHOW PROCESSLIST;` for open connections and slow queries; `SHOW STATUS LIKE 'Threads_connected';` during load.
- `https://simulator-api.lankystocks.com/health` for a quick up/down check.

### Testing capacity before a launch

Do not guess whether the setup copes with a whole class: measure it, in steps and with the host's permission, using `tools/loadtest.mjs` (see `docs/LOAD-TESTING.md`). It refuses to touch anything but localhost unless you opt in. Remember that one machine's tests share one IP address, so the per-IP limits will (correctly) answer 429 beyond their allowance.

## Updating later

- **Website changed:** `pnpm package:cpanel`, then upload and extract `os-lab-web.zip` over the document root (overwrite).
- **API changed:** `pnpm package:cpanel`, extract `os-lab-api.zip` over `oslab-api` (overwrite). If `package.json` changed, repeat the install commands of step 3.7 (not **Run NPM Install**). Then re-apply the permission commands from step 3.7 and **Restart**.
- **Database changed:** after editing `apps/api/prisma/schema.prisma` run `pnpm db:migrate`, commit the new folder under `apps/api/prisma/migrations/`, and import that folder's `migration.sql` in phpMyAdmin (migrations apply in order; never re-import one you already ran). An existing site needs the `..._quiz_attempt_recent_index` migration, which only adds an index.
- **Passwords:** nothing to do. Accounts created before this version keep their old (bcrypt) password hashes, which still work, and each is replaced by a stronger scrypt hash the next time its owner signs in. Sessions already signed in are not interrupted.

Browsers that have installed the app show an *update ready* prompt after a new website upload.

## Troubleshooting

| Symptom | Likely cause and fix |
|---|---|
| Website pages other than the home page give 404 | `.htaccess` or the page folders were not extracted into the document root. Show hidden files and check. |
| Site works but sign-in says the server cannot be reached | The API is down, its SSL is not ready, or the website was built with a different API address. Check `/health`, then rebuild with the right address. |
| Browser console shows a CORS error | `WEB_URL` is not exactly `https://simulator.lankystocks.com` (scheme, no trailing slash). Fix it and restart. |
| Google shows `redirect_uri_mismatch` | The redirect URI in Google Cloud differs from `GOOGLE_CALLBACK_URL`. They must be identical. |
| Google says the app is blocked or only for testers | The consent screen is still in *Testing*; publish it to *In production*. |
| After Google, the site says sign-in is not set up on this server | `GOOGLE_CLIENT_ID` or `GOOGLE_CLIENT_SECRET` is missing in the Node.js app. Add it and restart. |
| `/health` shows an error page or *Incomplete response* | Open the app's log (the Node.js app screen links to `stderr.log`, or look in the application root). `Can't reach database server`: wrong `DATABASE_URL`, forgotten user privileges, or special characters not URL-encoded. |
| `Run NPM Install` fails or is killed | The host limits memory/CPU for that process. Retry once; if it persists ask the host to raise the limit temporarily or enable outbound internet for the account (needed to fetch the Prisma engine). |
| `Prisma Client could not locate the Query Engine` | The install did not finish `prisma generate`. Run **NPM Install** again and restart. |
| **Run NPM Install** fails with `Could not find Prisma Schema` or an `AggregateError` | cPanel keeps `node_modules` in `~/nodevenv/...`, and `prisma generate` runs from there instead of the app folder. Install from Terminal as in step 3.7 (`npm install --ignore-scripts`, then `prisma generate --schema=...`). |
| `stderr.log`: `Cannot find module '@os-lab/engine'` | The install linked `engine` to a folder that does not exist. Copy it: `rm -rf node_modules/@os-lab/engine && cp -r engine node_modules/@os-lab/engine`, then restart. |
| `stderr.log`: `JWT_SECRET must be a random value of at least 32 characters` | The secret is too short or a placeholder. Set a new one with `openssl rand -hex 32`, save, restart. Changing it signs everyone out. |
| `stderr.log`: `Nest can't resolve dependencies of the AuthRateLimiter` | An old API build. Upload the current `os-lab-api.zip`. |
| After extracting a zip the site shows 404, 403 or 500 | The zip's folders arrive as `0777`/files as `0666`, which LiteSpeed rejects. In Terminal: `find DIR -type d -exec chmod 755 {} +` and `find DIR -type f -exec chmod 644 {} +`. |
| A page works but a request to the API is blocked in the browser console with *Content Security Policy* | The site's `.htaccess` only allows the API address compiled into it. If you use a different API address, rebuild with `pnpm package:cpanel https://your-api` and re-upload the website, including its `.htaccess`. |
| Google sign-in ends with *Invalid or expired sign-in request* | The browser did not keep the short-lived `os_oauth_state` cookie (blocked cookies, or the sign-in took over 10 minutes). Try again in the same tab. |
| Feedback form says it cannot be sent | SMTP values missing or wrong. The log shows `Could not deliver feedback:` with the reason. |
| Old version still shown after an upload | Hard refresh (Ctrl+Shift+R). Installed copies update from the in-app prompt. |

## Notes

- The API runs as a normal Passenger/Node process managed by cPanel; there is nothing to start by hand: it is started on demand by the first request.
- Do not put `.env` files or the API folder inside `public_html`; the API folder belongs in your home directory.
- The website folder should hold only the built site. If you also deploy a Git checkout there, point cPanel's Git deployment at a different folder. As a safety net the site's `.htaccess` answers 403 for hidden files, the repository's folders and top-level project files, and source/config/backup file types, but a separate folder is the real fix.
- Security headers: the website sends HSTS (one year, no `includeSubDomains`) and a Content-Security-Policy that allows only its own files, Google profile photos, the API and Google AdSense (its hosts are listed by name, and ad images may come from any `https:` host). Ads are configured in `apps/web/src/content/ads.ts`; `public/ads.txt` is served at `/ads.txt` for AdSense. After deploying, open a simulator page with the browser console open and check for Content-Security-Policy violations; if ads are blocked, temporarily change the header to `Content-Security-Policy-Report-Only` to see which host is missing. The API sends a locked-down policy of its own and does not reveal that it runs Express.
- Google sign-in binds each attempt to the browser that started it with a 10-minute `HttpOnly` cookie (`os_oauth_state`), which stops a crafted link from signing a victim in as someone else.
- `pnpm.overrides` in the root `package.json` pin patched versions of transitive dependencies (`multer`, `lodash`, `qs`, `body-parser`, `file-type`, `postcss`). `pnpm package:cpanel` copies them into the API's `package.json`, so the server install gets them too. Run `pnpm audit --prod` now and then; the one known remaining finding (`@nestjs/core`, Server-Sent Events only) does not apply because the API has no SSE endpoints and needs a major NestJS upgrade to clear.
- On MariaDB, Prisma stores the exercise answers column as `JSON` (an alias for long text). This works; it is only mentioned because phpMyAdmin will show it as text.
