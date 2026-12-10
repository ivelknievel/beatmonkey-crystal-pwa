import { defineConfig } from '@playwright/test';
export default defineConfig({
 testDir:'./tests/wl-webkit', testMatch:'wl-webkit-ui.spec.ts', workers:1, timeout:45000,
 use:{baseURL:'http://127.0.0.1:4185', browserName:'webkit', viewport:{width:390,height:844}, serviceWorkers:'allow'},
 webServer:{command:'npx vite preview --config vite.wl.config.ts --host 127.0.0.1 --port 4185 --strictPort',url:'http://127.0.0.1:4185/wl-dev/',reuseExistingServer:false,timeout:30000}
});
