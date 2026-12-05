import { defineConfig, mergeConfig } from 'vite';
import base from './vite.wl.config';
import { fileURLToPath } from 'node:url';
const service = fileURLToPath(new URL('./src/whitelabel/demoAuthService.ts', import.meta.url));
const auth = fileURLToPath(new URL('./src/whitelabel/demoAuth.ts', import.meta.url));
export default mergeConfig(base, defineConfig({
  base: '/wl-demo/',
  plugins: [{ name: 'synthetic-only', enforce: 'pre',
    resolveId(source, importer) {
      if (importer && /(?:^|\/)useAuthStore$/.test(source)) return auth;
      if (importer && /(?:^|\/)authService$/.test(source)) return service;
    },
    transformIndexHtml(html) { return html.replace('<body>', `<body><div style="position:fixed;z-index:2147483647;bottom:0;left:0;background:#ffdf00;color:#111;font:bold 10px sans-serif;padding:2px 6px;pointer-events:none">SYNTHETIC DEMO · SILENT AUDIO · NO REAL DATA</div>`); },
    transform(code, id) {
      if (id.endsWith('/whitelabel/main.tsx')) code = `window.open = () => null; try { Object.defineProperty(navigator, 'share', { value: undefined }); } catch {}\n` + code;
      if (id.endsWith('/services/subsonic.ts')) {
        const before = "let BASE = safeStored('bm_server') || 'https://music.cyberspeeze.online/rest';";
        if (!code.includes(before)) throw Error('demo subsonic guard mismatch');
        code = code.replace(before, "let BASE = location.origin + '/rest';");
        code = code.replace(/BASE = url\.replace\(/, "BASE = (location.origin + '/rest').replace(");
      }
      if (id.endsWith('/utils/shareLinks.ts')) code = code.replaceAll('https://music.cyberspeeze.online', 'http://127.0.0.1:4186');
      if (id.endsWith('/services/discoveryApi.ts')) code = code.replaceAll('https://music.cyberspeeze.online', '');
      return code;
    }
  }],
  build: { outDir: fileURLToPath(new URL('./dist-wl-demo', import.meta.url)), emptyOutDir: true },
}));
