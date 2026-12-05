import { defineConfig } from '@playwright/test';

// Fixture-only interactive browser. The static server is LOOPBACK ONLY and is not a
// safe standalone URL: always launch the browser through this harness.
export default defineConfig({
  testDir: './tests/wl-preview', workers: 1, timeout: 0,
  use: {
    baseURL: 'http://127.0.0.1:4185', browserName: 'chromium', headless: false,
    viewport: { width: 390, height: 844 }, serviceWorkers: 'block',
    proxy: { server: 'http://wl-preview-proxy.invalid:9', bypass: '127.0.0.1' },
    launchOptions: { args: ['--disable-quic', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] },
  },
  webServer: {
    command: 'npx vite preview --config vite.wl.config.ts --host 127.0.0.1 --port 4185 --strictPort',
    url: 'http://127.0.0.1:4185/wl-dev/', reuseExistingServer: false, timeout: 30000,
  },
});
