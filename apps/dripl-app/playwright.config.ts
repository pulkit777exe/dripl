import { defineConfig, devices } from '@playwright/test';

const requestedE2ePort = Number(process.env.E2E_PORT ?? 3100);
const e2ePort =
  Number.isInteger(requestedE2ePort) && requestedE2ePort > 0 ? requestedE2ePort : 3100;

const externalBaseUrl = process.env.E2E_BASE_URL;
const e2eBaseUrl = externalBaseUrl ?? `http://127.0.0.1:${e2ePort}`;

const requestedScale = Number(process.env.E2E_DEVICE_SCALE_FACTOR ?? 1);
const deviceScaleFactor =
  Number.isFinite(requestedScale) && requestedScale > 0 ? requestedScale : 1;

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: 1,
  reporter: 'html',
  use: {
    baseURL: e2eBaseUrl,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], deviceScaleFactor },
    },
  ],
  ...(externalBaseUrl
    ? {}
    : {
        webServer: {
          command: `pnpm dev --port ${e2ePort}`,
          url: e2eBaseUrl,
          reuseExistingServer: false,
          timeout: 120000,
        },
      }),
});
