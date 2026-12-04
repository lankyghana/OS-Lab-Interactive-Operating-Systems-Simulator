// `NEXT_EXPORT=1 next build` writes a fully static site to apps/web/out/ for shared hosting (cPanel):
// see docs/DEPLOY-CPANEL.md. Normal dev, `next start` and the e2e tests are unaffected.
const exporting = process.env.NEXT_EXPORT === '1';

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Each page becomes <route>/index.html, which Apache serves for /<route>/ with no rewrite rules.
  ...(exporting && { output: 'export', trailingSlash: true, images: { unoptimized: true } }),
  // Lets a verification build run beside a live `next dev` without clobbering its .next folder.
  distDir: process.env.NEXT_DIST_DIR || (exporting ? '.next-cpanel' : '.next'),
  // The simulation engine is shipped as TypeScript source inside the monorepo.
  transpilePackages: ['@os-lab/engine'],
};
export default nextConfig;
