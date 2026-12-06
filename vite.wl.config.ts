import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import type { Plugin } from 'vite';

// White Label development slice. Deliberately isolated from the production PWA:
// - own base path `/wl-dev/` (never `/app/`), so it can never fall under the
//   production service-worker scope or reuse its manifest identity;
// - `publicDir: false`, so the production `public/manifest.json` and
//   `public/service-worker.js` template are NOT copied into this build;
// - own output directory `dist-wl/` so `npm run build` (production) is untouched.
// The WL entry never registers a service worker (see src/whitelabel/main.tsx).
// WL_BASE / VITE_PUBLIC_ORIGIN may be set for a deployed BeatMonkey build (e.g. /app/ on go.beatmonkey.online).
export const WL_BASE = process.env.WL_BASE || '/wl-dev/';

// Link previews (WhatsApp, Telegram, iMessage): fixed-name og image + BeatMonkey meta tags.
function shareMeta(): Plugin {
  const origin = (process.env.VITE_PUBLIC_ORIGIN || '').replace(/\/$/, '');
  const imageUrl = `${origin}${WL_BASE}og-image.png`;
  return {
    name: 'bm-share-meta',
    apply: 'build',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'og-image.png',
        source: readFileSync(fileURLToPath(new URL('./wl/bm-og.png', import.meta.url))),
      });
    },
    transformIndexHtml(html) {
      const tags = [
        ['og:site_name', 'BeatMonkey'],
        ['og:title', 'BeatMonkey'],
        ['og:description', 'Luister deze set op BeatMonkey'],
        ['og:type', 'website'],
        ['og:image', imageUrl],
        ['og:image:width', '512'],
        ['og:image:height', '512'],
      ].map(([p, c]) => `    <meta property="${p}" content="${c}" />`);
      tags.push('    <meta name="twitter:card" content="summary" />');
      tags.push(`    <meta name="twitter:image" content="${imageUrl}" />`);
      return html.replace('</head>', `${tags.join('\n')}\n  </head>`);
    },
  };
}

export default defineConfig({
  root: fileURLToPath(new URL('./wl', import.meta.url)),
  base: WL_BASE,
  publicDir: false,
  plugins: [react(), tailwindcss(), shareMeta()],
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
