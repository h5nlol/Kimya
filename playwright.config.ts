import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  outputDir: 'test-results',
  reporter: 'list',
  use: {
    baseURL: 'http://localhost:5179',
    // the first-visit intro window is off by default (it would cover the app); e2e/intro.spec.ts opts back in
    storageState: { cookies: [], origins: [{ origin: 'http://localhost:5179', localStorage: [{ name: 'kimya.intro.v1', value: '1' }] }] },
  },
  webServer: {
    command: 'npx vite --port 5179 --strictPort',
    url: 'http://localhost:5179',
    reuseExistingServer: true,
    env: { VITE_KIMYA_SERVER: '' }, // specs run offline unless they set a server themselves (e2e/serverMock.ts)
    timeout: 60000,
  },
  projects: [
    {
      name: 'desktop-light',
      use: {
        browserName: 'chromium',
        viewport: { width: 1440, height: 900 },
        colorScheme: 'light',
      },
    },
    {
      name: 'desktop-dark',
      use: {
        browserName: 'chromium',
        viewport: { width: 1440, height: 900 },
        colorScheme: 'dark',
      },
    },
    {
      name: 'phone-light',
      use: {
        browserName: 'chromium',
        viewport: { width: 375, height: 812 },
        deviceScaleFactor: 2,
        isMobile: true,
        hasTouch: true,
        colorScheme: 'light',
      },
    },
    {
      name: 'phone-dark',
      use: {
        browserName: 'chromium',
        viewport: { width: 375, height: 812 },
        deviceScaleFactor: 2,
        isMobile: true,
        hasTouch: true,
        colorScheme: 'dark',
      },
    },
    // real iOS engine for the touch gestures (install: npx playwright install webkit)
    {
      name: 'phone-webkit',
      testMatch: /touch\.spec\.ts/,
      use: { ...devices['iPhone 14'], colorScheme: 'light' },
    },
  ],
});
