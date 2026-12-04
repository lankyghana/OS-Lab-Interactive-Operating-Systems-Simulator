import type { Metadata, Viewport } from 'next';
import { Source_Code_Pro, Source_Sans_3 } from 'next/font/google';
import type { ReactNode } from 'react';
import { Providers } from './providers';
import { THEME_SCRIPT } from '@/lib/theme-script';
import './globals.css';

const sans = Source_Sans_3({ subsets: ['latin'], variable: '--font-source' });
const mono = Source_Code_Pro({ subsets: ['latin'], variable: '--font-source-code' });

export const metadata: Metadata = {
  title: { default: 'OS Lab — Interactive Operating Systems Simulator', template: '%s · OS Lab' },
  description:
    'Learn operating system concepts through interactive simulations of process management, CPU scheduling, memory allocation, page replacement and disk scheduling.',
  applicationName: 'OS LAB',
  // <link rel="manifest"> is added automatically from src/app/manifest.ts.
  icons: {
    icon: [
      { url: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
    apple: [{ url: '/icons/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
  },
  // iOS home-screen launch: standalone, with the same name as the manifest.
  appleWebApp: { capable: true, title: 'OS LAB', statusBarStyle: 'default' },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#faf9f5' },
    { media: '(prefers-color-scheme: dark)', color: '#1f1e1d' },
  ],
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" data-theme="light" suppressHydrationWarning className={`${sans.variable} ${mono.variable}`}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
