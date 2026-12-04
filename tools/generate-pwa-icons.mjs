/**
 * Renders the PWA icon set from the existing OS Lab mark (the three-bar Gantt logo in
 * apps/web/src/components/layout/app-shell.tsx) on the app's `--canvas` colour.
 *
 *   node tools/generate-pwa-icons.mjs
 *
 * Uses the Playwright already installed for the web app's e2e tests, so it adds no
 * dependency. Output is committed to apps/web/public/icons — rerun only if the logo changes.
 */
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(root, 'apps/web/package.json'));
const { chromium } = require('@playwright/test');

const CANVAS = '#faf9f5';
const OUT = join(root, 'apps/web/public/icons');

/** The mark's bars, in the logo's own 22 x 22 coordinate space. Bounding box is x 1..21, y 3..19. */
const BARS = [
  { x: 1, y: 3, w: 11, h: 4, fill: '#6a9bcc' },
  { x: 7, y: 9, w: 8, h: 4, fill: '#d97757' },
  { x: 11, y: 15, w: 10, h: 4, fill: '#c4a35a' },
];

/**
 * @param size   output edge in px
 * @param markW  fraction of the icon width the mark spans (maskable icons keep it small so
 *               it survives any launcher mask: the safe zone is a circle of 80% diameter)
 * @param radius corner radius as a fraction of size (0 = full bleed square)
 */
function svg(size, markW, radius) {
  const k = (size * markW) / 20;
  const tx = size / 2 - 11 * k;
  const ty = size / 2 - 11 * k;
  const bars = BARS.map((b) => `<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="2" fill="${b.fill}"/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
  <rect width="${size}" height="${size}" rx="${size * radius}" fill="${CANVAS}"/>
  <g transform="translate(${tx} ${ty}) scale(${k})">${bars}</g>
</svg>`;
}

const ICONS = [
  { file: 'icon-192.png', size: 192, markW: 0.62, radius: 0.22 },
  { file: 'icon-512.png', size: 512, markW: 0.62, radius: 0.22 },
  { file: 'icon-maskable-192.png', size: 192, markW: 0.5, radius: 0 },
  { file: 'icon-maskable-512.png', size: 512, markW: 0.5, radius: 0 },
  // iOS applies its own rounded mask and fills transparency with black, so this is full bleed.
  { file: 'apple-touch-icon.png', size: 180, markW: 0.6, radius: 0 },
];

mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
try {
  for (const icon of ICONS) {
    const page = await browser.newPage({ viewport: { width: icon.size, height: icon.size } });
    await page.setContent(`<html><body style="margin:0;background:transparent">${svg(icon.size, icon.markW, icon.radius)}</body></html>`);
    const png = await page.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: icon.size, height: icon.size } });
    writeFileSync(join(OUT, icon.file), png);
    await page.close();
    console.log(`wrote ${icon.file} (${icon.size}x${icon.size}, ${png.length} bytes)`);
  }
} finally {
  await browser.close();
}
