# Standalone synthetic White Label demo

This is not the production PWA. No account or real library is used. It runs on its own loopback origin with a mock backend; unknown API routes do not forward. Audio is an audible, fully synthetic 124 BPM test groove generated inside the demo server (no recordings, no sample files). Some controls are placeholders and server writes are acknowledged without persistence. No manifest, service worker, installation or offline support is provided. Do not enter real credentials.

On the Beelink, with Node 22 and dependencies already installed:

```sh
export PATH="$HOME/.nvm/versions/node/v22.23.2/bin:$PATH"
npx vite build --config vite.wl-demo.config.ts
node scripts/wl-demo-server.mjs
```

Open http://127.0.0.1:4186/wl-demo/ on the same machine. For another machine, an authenticated SSH tunnel is required: `ssh -L 4186:127.0.0.1:4186 ivo@10.0.0.3`, then open the same URL locally. Stop the server with Ctrl-C. This is a local development demo, not a public-facing server; never expose its port publicly. Use a fresh browser profile/origin; a pre-existing service worker on the same origin could interfere. No changes are made to live services.

## Butterchurn visualiser proof (demo build only)

In the booth, the Visualiser button (bottom-left) opens a full-screen Butterchurn 2.6.7 (MIT, MilkDrop-in-WebGL) overlay with 5 presets (◀/▶), Play/Pause, Visual on/off and close (✕ or Esc). The source is `src/whitelabel/demo/butterchurnLab.ts`. Only `vite.wl-demo.config.ts` imports it and rewires the placeholder button; that rewiring is guarded so the build fails if the button code changes. The production PWA and `/wl-dev/` builds do not contain it. On first open, the player's own `<audio>` element is captured once (`MediaElementAudioSource` → speakers + analyser + Butterchurn). The header shows the live signal level and Butterchurn's own sampled level; when paused it reads `SILENT`. Butterchurn and the presets (~840 kB, ~170 kB gzip) load lazily.

Limitations:
- Verified only in headless Chromium on Linux with SwiftShader WebGL (Playwright, `tests/wl-demo/visualizer.spec.ts`). It has not been tested on a real Android phone, a real iPhone, Safari/WebKit or a GPU. iOS Safari has its own rules for AudioContext unlock and background audio; GPU, battery and heat on phones are unknown.
- Headless tests cannot hear anything. Audibility is inferred from a non-muted element, a non-zero volume, the graph being connected to the destination, and the signal RMS. A human still has to listen.
- This is not projectM. The Android app uses projectM (native C++/OpenGL ES). Butterchurn is a separate JavaScript port of MilkDrop: different engine, preset compatibility and beat detection. No side-by-side comparison of visuals, audio reactivity or performance was made.
- After the first open, playback stays routed through Web Audio for the rest of the page, because a media element can only be captured once. "Visual off" stops rendering but does not undo that routing.
- The demo CSP adds `'unsafe-eval'`, because Butterchurn 2.x compiles preset equations with `new Function()`. This is acceptable for this loopback demo only and is not suitable for production.
- Same-origin synthetic audio only. Real cross-origin streams would need CORS headers for the analyser to receive data.
