import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Serves the service worker at /sw.js (root scope, so it can control the whole app).
 *
 * Rendered once at build time. The build id is baked into the worker so each deploy yields
 * different bytes, which is how browsers notice an update. It is the host's commit SHA when
 * one is available (Vercel, Render) or APP_BUILD_ID if set, plus a hash of the worker source.
 */
export const dynamic = 'force-static';

export function GET() {
  const source = readFileSync(path.join(process.cwd(), 'sw', 'service-worker.js'), 'utf8');
  const deploy = process.env.APP_BUILD_ID || process.env.VERCEL_GIT_COMMIT_SHA || process.env.RENDER_GIT_COMMIT || '';
  const buildId = createHash('sha256').update(deploy).update(source).digest('hex').slice(0, 12);
  const placeholder = "const BUILD_ID = '__BUILD_ID__';";
  if (!source.includes(placeholder)) throw new Error('sw/service-worker.js is missing its BUILD_ID placeholder');
  return new Response(source.replace(placeholder, `const BUILD_ID = '${buildId}';`), {
    headers: {
      'Content-Type': 'text/javascript; charset=utf-8',
      // Browsers must always revalidate the worker, or a bad one could stick around.
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      'X-Content-Type-Options': 'nosniff',
      // The worker only ever loads same-origin code and fetches same-origin URLs.
      'Content-Security-Policy': "default-src 'self'; script-src 'self'",
    },
  });
}
