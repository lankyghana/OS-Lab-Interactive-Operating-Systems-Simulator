# Load testing the API

`tools/loadtest.mjs` measures how the API behaves under concurrent use. It needs only Node 18+, no installs.

```bash
node tools/loadtest.mjs --help
pnpm loadtest -- --users 20 --concurrency 5     # same thing, via the root script
```

It creates throw-away accounts (`loadtest-<run>-<n>@loadtest.invalid`, which cannot receive mail), then runs three phases and prints one line per phase:

| Phase | Requests | What it exercises |
|---|---|---|
| `register` | `POST /auth/register` x users | password hashing, database writes, sign-up limits |
| `login` | `POST /auth/login` x users | password verification (the CPU-heavy part), sign-in limits |
| `authenticated reads` | `GET /progress` and `GET /me` x `--requests-per-user` per account | token check, database reads, the general per-account limit |

For each phase it reports requests, succeeded, **429** (the API's own rate limit), other failures, **timeouts**, **connection errors**, requests per second, and latency **avg / median / p95 / p99 / max** in milliseconds. Afterwards it deletes the accounts (`DELETE /me`), unless `--keep`. Exit code is 0 when nothing failed, 1 otherwise (429s are reported separately and do not count as failures).

## Options

| Flag | Default | Meaning |
|---|---|---|
| `--base-url` | `http://localhost:4000` | API root (also `LOADTEST_BASE_URL`) |
| `--users` | `20` | Accounts to create |
| `--concurrency` | `5` | Simultaneous requests |
| `--ramp 5,10,20` | none | Run login + reads at each concurrency in turn |
| `--phases` | `register,login,api` | Any subset |
| `--requests-per-user` | `5` | Reads per account |
| `--timeout` | `15000` | ms before a request counts as a timeout |
| `--json report.json` | none | Also save the full results |
| `--keep` | off | Leave the test accounts in place |

The password for the test accounts is random for each run and never printed; set `LOADTEST_PASSWORD` (8-128 characters) to choose one. Nothing is hard-coded.

## Safety rules built in

- **Localhost only by default.** Any other host is refused unless you pass `--allow-remote` **and** set `LOADTEST_CONFIRM_HOST` to that exact hostname. That second step is a deliberate "I am authorised to load this server".
- Remote targets are capped at 100 users and concurrency 25 unless you add `--allow-large`.
- It checks `/health` first and stops if the API does not answer.
- Ctrl+C stops it and still cleans up the accounts.

**Do not run it against the live site without the hosting owner's go-ahead, and not during teaching hours.** Tests add real load, create and delete real rows, and can trip the host's CPU/memory caps (508) or the database connection cap. Prefer a staging copy of the app with its own database.

## Reading the results

- **429 is expected from one machine.** All requests come from one IP address, so the per-IP limits (default 120 sign-ins a minute) will answer 429 once exceeded. That proves the limiter works; it is not a failure of capacity. To measure raw capacity of a *staging* instance, start it with higher `RATE_LIMIT_*` values (see `docs/DEPLOY-CPANEL.md`), run the test, and then restore the real values. Never disable the limits on the live site to make a test pass.
- **p95 / p99 matter more than the average.** If the median is 100 ms but p99 is 8 s, some students wait eight seconds.
- **Login is the expensive one.** Expect login throughput to be much lower than reads; password hashing is deliberately slow (about 100 ms of CPU per sign-in at the default setting), and the API limits how many hashes run at once. Reads should be many times faster.
- **Timeouts and connection errors** point at the host or network: a Passenger queue that is full, the app being killed by a memory cap, or the app not running. Check the API's `stderr.log` and cPanel **Resource Usage**.
- A **503** with a "server is busy" message is the API's hashing queue overflowing, deliberately failing fast.

## Ramping up safely

Increase in steps and stop when something degrades. Do not jump to the final number.

```bash
# 1. Smoke test on your own machine (a local API with a local database)
node tools/loadtest.mjs --users 20 --concurrency 5

# 2. Find the knee on a staging copy: concurrency climbs while users stay fixed
node tools/loadtest.mjs --users 100 --ramp 5,10,20,40 --json ramp.json

# 3. Real server, only with permission, small first
LOADTEST_CONFIRM_HOST=simulator-api.example.com \
  node tools/loadtest.mjs --base-url https://simulator-api.example.com --allow-remote --users 25 --ramp 2,5,10

# 4. Only if step 3 was clean, widen it, one step at a time
LOADTEST_CONFIRM_HOST=simulator-api.example.com \
  node tools/loadtest.mjs --base-url https://simulator-api.example.com --allow-remote --allow-large --users 200 --ramp 10,25,50
```

Watch cPanel **Resource Usage** and `stderr.log` while it runs, and stop if faults, 508s or database errors appear.

## What a result does and does not show

A passing run shows that **this server, with this configuration, from this one machine, handled this many requests with these latencies at that moment.** It does not show that a thousand different students, on different networks and phones, at the same instant, will all be served. One load generator cannot reproduce a thousand real IP addresses, so the per-IP limits behave differently in a real class than in a single-machine test. Run the tests that match your real expectation (how many sign in during the first minute of a lesson, and how many then use the simulators) and judge the numbers against that, not against a headline figure.

The simulators themselves run in the browser and put no load on the API. Only sign-in, sign-up, progress sync and feedback do.
