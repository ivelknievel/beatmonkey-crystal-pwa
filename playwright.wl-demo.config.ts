import { defineConfig } from '@playwright/test';
export default defineConfig({ testDir: './tests/wl-demo', workers: 1, use: { browserName: 'chromium', headless: true, viewport: { width: 390, height: 844 }, serviceWorkers: 'block' } });
