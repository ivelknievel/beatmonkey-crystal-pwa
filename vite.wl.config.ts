import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import type { Plugin } from 'vite';

// White Label development slice. Deliberately isolated from the production PWA:
// - own base path `/wl-dev/` (never `/app/`), so it can never fall under the
//   production service-worker scope or reuse its manifest identity;
// - `publicDir: false`, so the production `public/manifest.json` and
//   `public/service-worker.js` template are NOT copied into this build;
// - own output directory `dist-wl/` so `npm run build` (production) is untouched.
// The WL entry never registers a service worker in local dev or in the /wl-dev/
// preview; only the deployed build registers its own scoped worker (see main.tsx).
// WL_BASE / VITE_PUBLIC_ORIGIN may be set for a deployed BeatMonkey build (e.g. /app/ on go.beatmonkey.online).
export const WL_BASE = process.env.WL_BASE || '/wl-dev/';
// Which build is this device running? Studio → App shows it, so "did my phone get the
// new bundle?" is answerable from the device itself instead of from a hunch.
const buildInfo = (() => {
  const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version?: string };
  let commit = 'unknown';
  try {
    commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
  } catch { /* not a git checkout: keep unknown */ }
  return { version: pkg.version || '0.0.0', commit, builtAt: new Date().toISOString(), base: WL_BASE };
})();
// Manifest/worker paths must be directory-scoped: a scope without the trailing slash
// would claim `/app-something` siblings as well.
const WL_SCOPE = WL_BASE.endsWith('/') ? WL_BASE : `${WL_BASE}/`;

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

/**
 * Installability for the deployed White Label build (go.beatmonkey.online/app/).
 *
 * The WL slice keeps its hard isolation from the Crystal PWA: `publicDir: false`
 * still means Crystal's `public/manifest.json` and `public/service-worker.js` are
 * never copied in. This plugin generates WL-owned files instead, with WL_BASE baked
 * into every path (manifest id/scope/start_url and the worker's own scope), so:
 *   - a `/wl-dev/` build can never claim the `/app/` scope or Crystal's caches;
 *   - the deployed `/app/` build is a real installable app (iOS home screen web app,
 *     Android/desktop install prompt) with an offline app shell.
 */
function wlWebApp(base: string): Plugin {
  const assets = (file: string) => readFileSync(fileURLToPath(new URL(`./wl/${file}`, import.meta.url)));
  const manifest = {
    id: base,
    name: 'BeatMonkey',
    short_name: 'BeatMonkey',
    description: 'BeatMonkey — luister sets, ontdek crates.',
    lang: 'nl',
    start_url: base,
    scope: base,
    display: 'standalone',
    display_override: ['standalone'],
    orientation: 'portrait',
    // Matches the default White Label theme (`white-label` paper #EEE9DF), so the splash
    // and standalone window never flash dark before the app's own theme-color takes over.
    theme_color: '#EEE9DF',
    background_color: '#EEE9DF',
    categories: ['music', 'entertainment'],
    prefer_related_applications: false,
    icons: [
      { src: 'icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };

  // Network-first app shell. Hashed /assets/ files are immutable, so they are
  // cache-first; navigations stay network-first so a new deploy is never masked by
  // a stale shell. Nothing outside our own base is touched (audio and API are not).
  // Updates never activate on their own: a new worker waits for a WL_SKIP_WAITING
  // message, which the page only sends after explicit consent and a playback check.
  const serviceWorker = `'use strict';
// Generated by vite.wl.config.ts (wlWebApp) — do not edit the built copy.
const BASE = ${JSON.stringify(base)};
const CACHE = 'bm-wl-shell-v1';
const SHELL = [BASE, BASE + 'icon-192.png', BASE + 'icon-512.png'];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await Promise.all(SHELL.map(async (url) => {
      try {
        const response = await fetch(url, { cache: 'reload' });
        if (response.ok) await cache.put(url, response);
      } catch { /* first install may happen offline-supporting only */ }
    }));
  })());
});

// An update only takes over when the page asks for it (state/wlUpdate.ts checks playback first).
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'WL_SKIP_WAITING') { void self.skipWaiting(); }
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key.startsWith('bm-wl-') && key !== CACHE).map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (!url.pathname.startsWith(BASE)) return;

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        if (response.ok) {
          const cache = await caches.open(CACHE);
          await cache.put(request, response.clone());
        }
        return response;
      } catch {
        return (await caches.match(request)) || (await caches.match(BASE)) || Response.error();
      }
    })());
    return;
  }

  if (url.pathname.startsWith(BASE + 'assets/')) {
    event.respondWith((async () => {
      const cached = await caches.match(request);
      if (cached) return cached;
      const response = await fetch(request);
      if (response.ok) {
        const cache = await caches.open(CACHE);
        await cache.put(request, response.clone());
      }
      return response;
    })());
  }
});
`;

  return {
    name: 'bm-wl-web-app',
    apply: 'build',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'icon-192.png', source: assets('bm-192.png') });
      this.emitFile({ type: 'asset', fileName: 'icon-512.png', source: assets('bm-og.png') });
      this.emitFile({ type: 'asset', fileName: 'manifest.webmanifest', source: JSON.stringify(manifest, null, 2) });
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: serviceWorker });
    },
    transformIndexHtml(html: string) {
      const tags = [
        `<link rel="manifest" href="${base}manifest.webmanifest" />`,
        '<meta name="mobile-web-app-capable" content="yes" />',
      ].join('\n    ');
      return html.replace('</head>', `    ${tags}\n  </head>`);
    },
  };
}

const CURATED_BUTTERCHURN_PRESETS = [
  'Geiss - Thumb Drum',
  'Flexi - mindblob mix',
  'martin - angel flight',
  'Eo.S. + Phat - cubetrace - v2',
  '_Geiss - Desert Rose 2',
  'Aderrasi - Songflower (Moss Posy)',
  'Cope - The Neverending Explosion of Red Liquid Fire',
  'Eo.S. + Zylot - skylight (Stained Glass Majesty mix)',
  'Flexi - alien fish pond',
  'Flexi + Martin - astral projection',
  'Geiss - Spiral Artifact',
  'martin - frosty caves 2',
  'Martin - liquid arrows',
  'Rovastar + Loadus + Geiss - FractalDrop (Triple Mix)',
  'Zylot - Star Ornament',
  'Zylot - Paint Spill (Music Reactive Paint Mix)',
] as const;

/**
 * Precompiles the curated presets from the pinned local `butterchurn-presets@2.4.7`
 * package (MIT) into static ES module functions at build time so `butterchurn@2.6.7`
 * takes its `typeof preset.init_eqs === 'function'` path and NEVER invokes `new Function()`
 * or requires `'unsafe-eval'` at runtime.
 */
function wlButterchurnPresets(): Plugin {
  const virtualId = 'virtual:wl-butterchurn-presets';
  const resolvedId = `\0${virtualId}`;

  const fnExpr = (body: unknown): string => {
    const code = typeof body === 'string' ? body : '';
    return `function(a){${code}\nreturn a;}`;
  };

  const optionalFnExpr = (body: unknown): string => {
    const code = typeof body === 'string' ? body.trim() : '';
    return code ? `function(a){${code}\nreturn a;}` : `""`;
  };

  return {
    name: 'wl-butterchurn-presets',
    resolveId(id) {
      if (id === virtualId) return resolvedId;
      return null;
    },
    load(id) {
      if (id !== resolvedId) return null;
      const require = createRequire(import.meta.url);
      const pack = require('butterchurn-presets/lib/butterchurnPresets.min.js') as {
        getPresets: () => Record<string, Record<string, any>>;
      };
      const all = pack.getPresets();
      const names = CURATED_BUTTERCHURN_PRESETS;
      const missing = names.filter(name => !(name in all));
      if (missing.length) throw new Error(`Missing Butterchurn presets: ${missing.join(', ')}`);

      const entries = names.map((name) => {
        const p = all[name];
        const shapes = (Array.isArray(p.shapes) ? p.shapes : []).map((s: Record<string, any>) => {
          const enabled = s?.baseVals?.enabled !== 0;
          if (!enabled) return `{baseVals:${JSON.stringify(s?.baseVals ?? { enabled: 0 })}}`;
          return `{baseVals:${JSON.stringify(s.baseVals)},init_eqs:${fnExpr(s.init_eqs_str)},frame_eqs:${fnExpr(s.frame_eqs_str)}}`;
        });
        const waves = (Array.isArray(p.waves) ? p.waves : []).map((w: Record<string, any>) => {
          const enabled = w?.baseVals?.enabled !== 0;
          if (!enabled) return `{baseVals:${JSON.stringify(w?.baseVals ?? { enabled: 0 })}}`;
          return `{baseVals:${JSON.stringify(w.baseVals)},init_eqs:${fnExpr(w.init_eqs_str)},frame_eqs:${fnExpr(w.frame_eqs_str)},point_eqs:${optionalFnExpr(w.point_eqs_str)}}`;
        });
        const body = `{baseVals:${JSON.stringify(p.baseVals ?? {})},shapes:[${shapes.join(',')}],waves:[${waves.join(',')}],init_eqs:${fnExpr(p.init_eqs_str)},frame_eqs:${fnExpr(p.frame_eqs_str)},pixel_eqs:${optionalFnExpr(p.pixel_eqs_str)},warp:${JSON.stringify(p.warp ?? '')},comp:${JSON.stringify(p.comp ?? '')}}`;
        return `${JSON.stringify(name)}:${body}`;
      });

      return `export const PRESET_NAMES = ${JSON.stringify(names)};\nexport const PRESETS = {\n${entries.join(',\n')}\n};\n`;
    },
  };
}

export default defineConfig({
  root: fileURLToPath(new URL('./wl', import.meta.url)),
  base: WL_BASE,
  publicDir: false,
  plugins: [react(), tailwindcss(), shareMeta(), wlWebApp(WL_SCOPE), wlButterchurnPresets()],
  define: {
    __BM_PUBLIC_ORIGIN__: JSON.stringify(process.env.VITE_PUBLIC_ORIGIN || ''),
    // Which build is this device actually running? Printed in Studio → App.
    __WL_BUILD_INFO__: JSON.stringify(buildInfo),
  },
  server: { host: '127.0.0.1', port: 5180, strictPort: true },
  preview: { host: '127.0.0.1', port: 4185, strictPort: true },
  build: {
    outDir: process.env.WL_OUT ? fileURLToPath(new URL(`./${process.env.WL_OUT}`, import.meta.url)) : fileURLToPath(new URL('./dist-wl', import.meta.url)),
    emptyOutDir: true,
  },
});
