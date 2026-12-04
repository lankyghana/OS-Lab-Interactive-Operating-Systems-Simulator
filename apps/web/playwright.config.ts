import { defineConfig, devices } from '@playwright/test';

const PORT = Number(process.env.E2E_PORT ?? 3000);

export default defineConfig({
  testDir: './e2e',
  // CHROMIUM_PATH lets a machine without the matching Playwright browser build point at another Chromium.
  use: { baseURL: `http://localhost:${PORT}`, launchOptions: { executablePath: process.env.CHROMIUM_PATH || undefined } },
  webServer: { command: `pnpm start --port ${PORT}`, url: `http://localhost:${PORT}`, reuseExistingServer: true, timeout: 120_000 },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
  ],
});
