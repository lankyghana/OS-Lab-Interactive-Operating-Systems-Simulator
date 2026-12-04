import type { MetadataRoute } from 'next';

/**
 * Web App Manifest, served at /manifest.webmanifest and linked automatically by Next.js.
 *
 * theme_color is the brand orange (--brand in globals.css); background_color is the app canvas
 * (--canvas), which is what the splash screen shows. At runtime the <meta name="theme-color">
 * tags in layout.tsx still follow the light/dark theme.
 *
 * `orientation` is left at "any" on purpose: a manifest cannot lock phones only, and the
 * simulators' Gantt charts and tables are much better in landscape.
 */
// Required by `output: 'export'` (the cPanel build); a no-op for normal builds, where it is static anyway.
export const dynamic = 'force-static';

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'OS LAB',
    short_name: 'OS LAB',
    description: 'OS Learning made simple.',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    orientation: 'any',
    theme_color: '#d97757',
    background_color: '#faf9f5',
    lang: 'en',
    categories: ['education'],
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-maskable-192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
      { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
