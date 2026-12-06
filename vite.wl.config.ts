import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';

// White Label development slice. Deliberately isolated from the production PWA:
// - own base path `/wl-dev/` (never `/app/`), so it can never fall under the
//   production service-worker scope or reuse its manifest identity;
// - `publicDir: false`, so the production `public/manifest.json` and
//   `public/service-worker.js` template are NOT copied into this build;
// - own output directory `dist-wl/` so `npm run build` (production) is untouched.
// The WL entry never registers a service worker (see src/whitelabel/main.tsx).
// WL_BASE / VITE_PUBLIC_ORIGIN may be set for a deployed BeatMonkey build (e.g. /app/ on go.beatmonkey.online).
export const WL_BASE = process.env.WL_BASE || '/wl-dev/';

export default defineConfig({
  root: fileURLToPath(new URL('./wl', import.meta.url)),
  base: WL_BASE,
  publicDir: false,
  plugins: [react(), tailwindcss()],
  define: {
    __BM_PUBLIC_ORIGIN__: JSON.stringify(process.env.VITE_PUBLIC_ORIGIN || ''),
  },
  server: { host: '127.0.0.1', port: 5180, strictPort: true },
  preview: { host: '127.0.0.1', port: 4185, strictPort: true },
  build: {
    outDir: process.env.WL_OUT ? fileURLToPath(new URL(`./${process.env.WL_OUT}`, import.meta.url)) : fileURLToPath(new URL('./dist-wl', import.meta.url)),
    emptyOutDir: true,
  },
});
