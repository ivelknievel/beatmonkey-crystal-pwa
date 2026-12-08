import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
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

const CURATED_BUTTERCHURN_PRESETS = [
  'Geiss - Thumb Drum',
  'Flexi - mindblob mix',
  'martin - angel flight',
  'Eo.S. + Phat - cubetrace - v2',
  '_Geiss - Desert Rose 2',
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
      const names = CURATED_BUTTERCHURN_PRESETS.filter(n => n in all);
      if (names.length === 0) {
        throw new Error('wl-butterchurn-presets: none of the curated presets were found in butterchurn-presets');
      }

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
  plugins: [react(), tailwindcss(), shareMeta(), wlButterchurnPresets()],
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
