// Builds OS Lab for cPanel hosting and writes upload-ready folders and zips to dist/cpanel/:
//
//   dist/cpanel/web/   static site  -> the domain's document root (public_html)
//   dist/cpanel/api/   Node.js API  -> the "Setup Node.js App" application root
//   dist/cpanel/os-lab-web.zip, os-lab-api.zip   the same, ready for File Manager > Upload > Extract
//
// Usage:  node tools/package-cpanel.mjs [https://api-host]     (or set API_URL)
// See docs/DEPLOY-CPANEL.md for the full walkthrough.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const apiUrl = (process.argv[2] || process.env.API_URL || 'https://simulator-api.lankystocks.com').replace(/\/+$/, '');
if (!/^https:\/\/[^/\s]+$/.test(apiUrl)) throw new Error(`The API address must be an https:// origin with no path, got "${apiUrl}"`);

const out = path.join(root, 'dist/cpanel');
const web = path.join(root, 'apps/web');
const api = path.join(root, 'apps/api');
const engine = path.join(root, 'packages/engine');
const buildDir = '.next-cpanel'; // not .next, so this never disturbs a running `next dev`

function run(cmd, args, opts = {}) {
  console.log(`\n$ ${cmd} ${args.join(' ')}`);
  const r = spawnSync(cmd, args, { cwd: root, stdio: 'inherit', shell: process.platform === 'win32', ...opts, env: { ...process.env, ...opts.env } });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} failed`);
}
const copy = (from, to) => fs.cpSync(from, to, { recursive: true });

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

// ── Web: static export ────────────────────────────────────────────────────────
// NEXT_PUBLIC_API_URL is baked into the JavaScript at build time.
// APP_BUILD_ID gives the service worker different bytes on every build, which is how browsers notice an update.
// `next build` rewrites tsconfig.json to mention its build folder; put it back afterwards.
const tsconfig = path.join(web, 'tsconfig.json');
const tsconfigBefore = fs.readFileSync(tsconfig);
fs.rmSync(path.join(web, buildDir), { recursive: true, force: true });
// An incremental type-check file shared with `next dev` can list generated files that no longer exist and fail the build.
fs.rmSync(path.join(web, 'tsconfig.tsbuildinfo'), { force: true });
try {
  run('pnpm', ['--filter', '@os-lab/engine', 'build']);
  run('pnpm', ['--filter', '@os-lab/web', 'exec', 'next', 'build'], {
    env: { NEXT_EXPORT: '1', NEXT_DIST_DIR: buildDir, NEXT_PUBLIC_API_URL: apiUrl, APP_BUILD_ID: new Date().toISOString() },
  });
} finally {
  fs.writeFileSync(tsconfig, tsconfigBefore);
}
copy(path.join(web, buildDir), path.join(out, 'web'));
// The Content-Security-Policy in .htaccess must allow calls to exactly the API address compiled into the site.
fs.writeFileSync(path.join(out, 'web/.htaccess'), fs.readFileSync(path.join(root, 'tools/cpanel/htaccess'), 'utf8').replaceAll('__API_ORIGIN__', apiUrl));

// ── API: compiled Nest app + a package.json that installs on the server ───────
run('pnpm', ['--filter', '@os-lab/api', 'prisma:generate']);
run('pnpm', ['--filter', '@os-lab/api', 'build']);

const apiOut = path.join(out, 'api');
copy(path.join(api, 'dist'), path.join(apiOut, 'dist'));
copy(path.join(api, 'prisma'), path.join(apiOut, 'prisma'));
copy(path.join(engine, 'dist'), path.join(apiOut, 'engine/dist'));
const enginePkg = JSON.parse(fs.readFileSync(path.join(engine, 'package.json'), 'utf8'));
fs.writeFileSync(
  path.join(apiOut, 'engine/package.json'),
  JSON.stringify({ name: enginePkg.name, version: enginePkg.version, main: './dist/index.js', types: './dist/index.d.ts' }, null, 2),
);

const apiPkg = JSON.parse(fs.readFileSync(path.join(api, 'package.json'), 'utf8'));
const rootPkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const dependencies = { ...apiPkg.dependencies, '@os-lab/engine': 'file:./engine', prisma: apiPkg.devDependencies.prisma };
fs.writeFileSync(
  path.join(apiOut, 'package.json'),
  JSON.stringify(
    {
      name: 'os-lab-api',
      version: apiPkg.version,
      private: true,
      description: 'OS Lab API, packaged for cPanel (Setup Node.js App). Entry point: dist/main.js',
      main: 'dist/main.js',
      scripts: {
        start: 'node dist/main.js',
        // Builds the Prisma client for the server's own operating system and OpenSSL.
        postinstall: 'prisma generate',
        'prisma:deploy': 'prisma migrate deploy',
      },
      engines: { node: '>=20' },
      dependencies,
      // The same security-fix pins pnpm applies in the workspace (root package.json), in the form npm reads on the server.
      overrides: rootPkg.pnpm?.overrides ?? {},
    },
    null,
    2,
  ),
);
fs.copyFileSync(path.join(api, '.env.example'), path.join(apiOut, 'env.example'));

// ── Zips (Windows 10+ and macOS ship bsdtar, which can write zip with -a; Git Bash's GNU tar cannot) ──
const tarBin = process.platform === 'win32' ? path.join(process.env.SystemRoot ?? 'C:/Windows', 'System32', 'tar.exe') : 'tar';
for (const name of ['web', 'api']) {
  const zip = path.join(out, `os-lab-${name}.zip`);
  const r = spawnSync(tarBin, ['-a', '-c', '-f', zip, '-C', path.join(out, name), '.'], { stdio: 'inherit' });
  if (r.status !== 0) console.warn(`(could not create ${zip}; upload the ${name} folder instead)`);
}

const mb = (p) => (fs.existsSync(p) ? (fs.statSync(p).size / 1048576).toFixed(1) + ' MB' : 'n/a');
console.log(`
Done. API address baked into the site: ${apiUrl}

  ${path.join(out, 'os-lab-web.zip')}  (${mb(path.join(out, 'os-lab-web.zip'))})  -> extract into the site's document root
  ${path.join(out, 'os-lab-api.zip')}  (${mb(path.join(out, 'os-lab-api.zip'))})  -> extract into the Node.js app's root

Next: docs/DEPLOY-CPANEL.md
`);
