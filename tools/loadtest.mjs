#!/usr/bin/env node
/**
 * OS Lab API load test. No dependencies (Node 18+). See docs/LOAD-TESTING.md.
 *
 * Creates throw-away accounts, then measures: register -> login -> authenticated reads
 * (GET /me, GET /progress), reporting avg / median / p95 / p99 latency, requests per second,
 * and how many requests succeeded, failed, were rate limited (429), timed out or could not connect.
 * Accounts are deleted afterwards (DELETE /me) unless --keep is given.
 *
 * Safe by default: it only talks to localhost with small numbers. Anything else needs deliberate opt-in:
 *   node tools/loadtest.mjs --base-url https://api.example.com --allow-remote
 *   (and set LOADTEST_CONFIRM_HOST=api.example.com, the exact host you are authorised to test)
 *
 * Usage:
 *   node tools/loadtest.mjs [--base-url http://localhost:4000] [--users 20] [--concurrency 5]
 *                           [--phases register,login,api] [--requests-per-user 5] [--timeout 15000]
 *                           [--ramp 5,10,20] [--keep] [--json report.json] [--help]
 * Environment (flags win): LOADTEST_BASE_URL, LOADTEST_PASSWORD (default: random per run, never printed),
 *                          LOADTEST_CONFIRM_HOST.
 */
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';

const HELP = `OS Lab load test (see docs/LOAD-TESTING.md)

  --base-url <url>         API root. Default http://localhost:4000 (or LOADTEST_BASE_URL)
  --users <n>              Throw-away accounts to create. Default 20
  --concurrency <n>        Simultaneous requests. Default 5
  --ramp <a,b,c>           Run the login and api phases at each concurrency in turn (e.g. 5,10,20)
  --phases <list>          Any of register,login,api. Default register,login,api
  --requests-per-user <n>  Authenticated reads per account in the api phase. Default 5
  --timeout <ms>           Per-request timeout. Default 15000
  --keep                   Do not delete the test accounts afterwards
  --json <file>            Also write the full report as JSON
  --allow-remote           Permit a non-localhost target (also needs LOADTEST_CONFIRM_HOST=<that host>)
  --allow-large            Lift the caps used for remote targets (100 users / 25 concurrency)
`;

// ---------- arguments ----------
const argv = process.argv.slice(2);
const flags = new Map();
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (!a.startsWith('--')) fail(`Unexpected argument "${a}". Try --help.`);
  const key = a.slice(2);
  const boolean = ['keep', 'allow-remote', 'allow-large', 'help'].includes(key);
  if (boolean) flags.set(key, true);
  else {
    const v = argv[++i];
    if (v === undefined || v.startsWith('--')) fail(`--${key} needs a value.`);
    flags.set(key, v);
  }
}
if (flags.has('help')) {
  console.log(HELP);
  process.exit(0);
}

function fail(msg) {
  console.error(`loadtest: ${msg}`);
  process.exit(2);
}
const posInt = (name, fallback, max) => {
  const raw = flags.get(name);
  if (raw === undefined) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > max) fail(`--${name} must be a whole number between 1 and ${max}.`);
  return n;
};

const baseUrl = String(flags.get('base-url') ?? process.env.LOADTEST_BASE_URL ?? 'http://localhost:4000').replace(/\/+$/, '');
let target;
try {
  target = new URL(baseUrl);
} catch {
  fail(`"${baseUrl}" is not a valid URL.`);
}
if (!['http:', 'https:'].includes(target.protocol)) fail('The base URL must be http(s).');
const isLocal = ['localhost', '127.0.0.1', '[::1]', '::1'].includes(target.hostname);

const users = posInt('users', 20, 5000);
const rampRaw = flags.get('ramp');
const stages = rampRaw
  ? String(rampRaw).split(',').map((s) => Number(s.trim()))
  : [posInt('concurrency', 5, 1000)];
if (stages.some((n) => !Number.isInteger(n) || n < 1 || n > 1000)) fail('--ramp must be comma-separated whole numbers, each between 1 and 1000.');
const perUser = posInt('requests-per-user', 5, 1000);
const timeoutMs = posInt('timeout', 15_000, 300_000);
const phases = String(flags.get('phases') ?? 'register,login,api').split(',').map((s) => s.trim()).filter(Boolean);
for (const p of phases) if (!['register', 'login', 'api'].includes(p)) fail(`Unknown phase "${p}". Use register, login and/or api.`);

if (!isLocal) {
  if (!flags.has('allow-remote')) fail(`${target.hostname} is not localhost. Refusing to load-test a remote server without --allow-remote.`);
  if (process.env.LOADTEST_CONFIRM_HOST !== target.hostname) {
    fail(`To test ${target.hostname}, set LOADTEST_CONFIRM_HOST=${target.hostname} (confirms you are authorised to load this exact server).`);
  }
  if (!flags.has('allow-large') && (users > 100 || Math.max(...stages) > 25)) {
    fail('Remote targets are capped at 100 users and concurrency 25. Raise them only deliberately and in steps, with --allow-large.');
  }
}

const password = process.env.LOADTEST_PASSWORD || `Lt-${randomBytes(12).toString('base64url')}`;
if (password.length < 8 || password.length > 128) fail('LOADTEST_PASSWORD must be 8-128 characters.');
const runId = randomBytes(4).toString('hex');
const accounts = Array.from({ length: users }, (_, i) => ({ email: `loadtest-${runId}-${i}@loadtest.invalid`, name: `Load Test ${i}`, token: null }));

// ---------- measuring ----------
/** @typedef {{ ms: number, status: number | null, kind: 'ok' | 'rateLimited' | 'http' | 'timeout' | 'connection' }} Sample */

async function timed(method, path, { body, token } = {}) {
  const started = performance.now();
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(baseUrl + path, {
      method,
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), 'User-Agent': 'os-lab-loadtest' },
      body: body ? JSON.stringify(body) : undefined,
      signal: ctl.signal,
    });
    let json = null;
    try {
      json = await res.json();
    } catch {
      /* empty or non-JSON body */
    }
    const ms = performance.now() - started;
    const kind = res.status === 429 ? 'rateLimited' : res.ok ? 'ok' : 'http';
    return { sample: { ms, status: res.status, kind }, json };
  } catch (err) {
    const ms = performance.now() - started;
    return { sample: { ms, status: null, kind: err?.name === 'AbortError' ? 'timeout' : 'connection', code: err?.cause?.code ?? err?.code ?? err?.name }, json: null };
  } finally {
    clearTimeout(timer);
  }
}

/** Runs `jobs` (async functions returning a Sample) with at most `concurrency` in flight. */
async function pool(jobs, concurrency) {
  const samples = [];
  let next = 0;
  const started = performance.now();
  await Promise.all(
    Array.from({ length: Math.min(concurrency, jobs.length) }, async () => {
      while (next < jobs.length) samples.push(await jobs[next++]());
    }),
  );
  return { samples, seconds: (performance.now() - started) / 1000 };
}

const pct = (sorted, p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] : 0);

function summarise(label, { samples, seconds }, concurrency) {
  const ms = samples.map((s) => s.ms).sort((a, b) => a - b);
  const count = (k) => samples.filter((s) => s.kind === k).length;
  const statuses = {};
  const codes = {};
  for (const s of samples) {
    if (s.kind === 'http') statuses[s.status] = (statuses[s.status] ?? 0) + 1;
    if (s.code) codes[s.code] = (codes[s.code] ?? 0) + 1;
  }
  return {
    phase: label,
    concurrency,
    requests: samples.length,
    succeeded: count('ok'),
    rateLimited429: count('rateLimited'),
    otherHttpFailures: count('http'),
    otherHttpStatuses: statuses,
    timeouts: count('timeout'),
    connectionErrors: count('connection'),
    connectionErrorCodes: codes,
    seconds: Number(seconds.toFixed(2)),
    requestsPerSecond: Number((samples.length / Math.max(seconds, 0.001)).toFixed(1)),
    latencyMs: {
      avg: Number((ms.reduce((a, b) => a + b, 0) / Math.max(ms.length, 1)).toFixed(1)),
      median: Number(pct(ms, 50).toFixed(1)),
      p95: Number(pct(ms, 95).toFixed(1)),
      p99: Number(pct(ms, 99).toFixed(1)),
      max: Number((ms.at(-1) ?? 0).toFixed(1)),
    },
  };
}

// ---------- phases ----------
const results = [];
const record = (label, run, concurrency) => {
  const r = summarise(label, run, concurrency);
  results.push(r);
  printRow(r);
};

function printRow(r) {
  const failed = r.otherHttpFailures + r.timeouts + r.connectionErrors;
  console.log(
    `${r.phase.padEnd(18)} c=${String(r.concurrency).padEnd(4)} n=${String(r.requests).padEnd(6)} ok=${String(r.succeeded).padEnd(6)} 429=${String(r.rateLimited429).padEnd(5)} failed=${String(failed).padEnd(5)}` +
      ` (timeout ${r.timeouts}, conn ${r.connectionErrors})  ${String(r.requestsPerSecond).padStart(7)} req/s   avg ${r.latencyMs.avg}  median ${r.latencyMs.median}  p95 ${r.latencyMs.p95}  p99 ${r.latencyMs.p99}  max ${r.latencyMs.max} ms`,
  );
  if (Object.keys(r.otherHttpStatuses).length) console.log(`${' '.repeat(18)} other HTTP statuses: ${JSON.stringify(r.otherHttpStatuses)}`);
  if (Object.keys(r.connectionErrorCodes).length) console.log(`${' '.repeat(18)} connection errors: ${JSON.stringify(r.connectionErrorCodes)}`);
}

const registerJobs = () =>
  accounts.map((a) => async () => {
    const { sample, json } = await timed('POST', '/auth/register', { body: { name: a.name, email: a.email, password } });
    if (sample.kind === 'ok' && json?.accessToken) a.token = json.accessToken;
    a.exists ||= sample.kind === 'ok';
    return sample;
  });

const loginJobs = () =>
  accounts.map((a) => async () => {
    const { sample, json } = await timed('POST', '/auth/login', { body: { email: a.email, password } });
    if (sample.kind === 'ok' && json?.accessToken) a.token = json.accessToken;
    return sample;
  });

const apiJobs = () => {
  const jobs = [];
  for (const a of accounts) {
    if (!a.token) continue;
    for (let i = 0; i < perUser; i++) {
      const path = i % 2 === 0 ? '/progress' : '/me';
      jobs.push(async () => (await timed('GET', path, { token: a.token })).sample);
    }
  }
  return jobs;
};

async function cleanup() {
  const withToken = accounts.filter((a) => a.token);
  if (!withToken.length) return;
  const run = await pool(withToken.map((a) => async () => (await timed('DELETE', '/me', { token: a.token })).sample), 2);
  const gone = run.samples.filter((s) => s.kind === 'ok' || s.status === 204).length;
  console.log(`\nCleanup: deleted ${gone}/${withToken.length} test accounts.`);
  if (gone < withToken.length) console.log(`  ${withToken.length - gone} remain (rate limited or failed). They use the address pattern loadtest-${runId}-*@loadtest.invalid and can be removed from the database.`);
}

// ---------- run ----------
console.log(`OS Lab load test  target=${baseUrl}  users=${users}  stages=${stages.join(',')}  phases=${phases.join(',')}  timeout=${timeoutMs}ms  run=${runId}`);
if (!isLocal) console.log('Remote target: this adds real load to that server. Stop with Ctrl+C at any time.');

const abortCleanup = async () => {
  console.log('\nInterrupted, cleaning up...');
  await cleanup().catch(() => {});
  process.exit(130);
};
process.once('SIGINT', abortCleanup);

const health = await timed('GET', '/health');
if (health.sample.kind !== 'ok') fail(`${baseUrl}/health did not answer 200 (${health.sample.status ?? health.sample.code ?? health.sample.kind}). Is the API running?`);
console.log(`Health check ok (${health.sample.ms.toFixed(0)} ms)\n`);

if (phases.includes('register')) record('register', await pool(registerJobs(), stages[0]), stages[0]);
for (const c of stages) {
  if (phases.includes('login')) record('login', await pool(loginJobs(), c), c);
  if (phases.includes('api')) {
    if (!accounts.some((a) => a.token)) {
      // Nothing to authenticate with yet (e.g. --phases api): sign the accounts up and in first, unmeasured.
      await pool(registerJobs(), c);
      await pool(loginJobs(), c);
    }
    record('authenticated reads', await pool(apiJobs(), c), c);
  }
}

if (!flags.has('keep')) await cleanup();
else console.log(`\nKept the test accounts: loadtest-${runId}-*@loadtest.invalid`);

const total = results.reduce((n, r) => n + r.requests, 0);
const trouble = results.reduce((n, r) => n + r.otherHttpFailures + r.timeouts + r.connectionErrors, 0);
const limited = results.reduce((n, r) => n + r.rateLimited429, 0);
console.log(`\nTotal ${total} requests: ${trouble} failed, ${limited} rate limited (429).`);
if (limited) console.log('429s mean the API protected itself (see RATE_LIMIT_* in docs/DEPLOY-CPANEL.md). They are not errors, but they are not served requests either.');
console.log('This measures one client machine against the target. It is evidence for that setup only, not a guarantee for other conditions.');

if (flags.has('json')) {
  writeFileSync(String(flags.get('json')), JSON.stringify({ baseUrl, runId, users, stages, timeoutMs, finishedAt: new Date().toISOString(), results }, null, 2));
  console.log(`Report written to ${flags.get('json')}`);
}
process.exit(trouble > 0 ? 1 : 0);
