import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  base: '/app/',
  // Public origin for share links and the default Subsonic endpoint. Empty in
  // normal builds (production origin); set VITE_PUBLIC_ORIGIN for a test host.
  define: {
    __BM_PUBLIC_ORIGIN__: JSON.stringify(process.env.VITE_PUBLIC_ORIGIN || ''),
  },
  build: {
    outDir: 'dist',
  },
});
