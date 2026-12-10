import { defineConfig } from '@playwright/test';

// White Label dev slice — own test environment, own port, own build (dist-wl, base /wl-dev/).
// Run `npm run build:wl` first. All non-local traffic is aborted or answered by synthetic
// fixtures inside the spec; nothing may reach production. Chromium only: a mobile-sized
// Chromium viewport is a layout check, NOT iPhone/Safari runtime verification.
export default defineConfig({
  testDir: './tests/wl-browser',
  testMatch: '**/*.spec.ts',
  outputDir: 'test-results/wl',
  timeout: 45000,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list'], ['json', { outputFile: 'test-results/wl-browser-results.json' }]],
  use: {
    baseURL: 'http://127.0.0.1:4185',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    serviceWorkers: 'allow',
  },
  webServer: {
    command: 'npx vite preview --config vite.wl.config.ts --host 127.0.0.1 --port 4185 --strictPort',
    url: 'http://127.0.0.1:4185/wl-dev/',
    reuseExistingServer: false,
    timeout: 30000,
  },
  projects: [
    { name: 'wl-chromium-mobile', use: { browserName: 'chromium', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } },
    { name: 'wl-chromium-desktop', use: { browserName: 'chromium', viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 } },
  ],
});
