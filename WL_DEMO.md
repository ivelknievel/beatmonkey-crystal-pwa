# Standalone synthetic White Label demo

This is not the production PWA. No account or real library is used. It runs on its own loopback origin with a mock backend; unknown API routes do not forward. Audio is a silent synthetic WAV. Some controls are placeholders and server writes are acknowledged without persistence. No manifest, service worker, installation or offline support is provided. Do not enter real credentials.

On the Beelink, with Node 22 and dependencies already installed:

```sh
export PATH="$HOME/.nvm/versions/node/v22.23.2/bin:$PATH"
npx vite build --config vite.wl-demo.config.ts
node scripts/wl-demo-server.mjs
```

Open http://127.0.0.1:4186/wl-demo/ on the same machine. For another machine, an authenticated SSH tunnel is required: `ssh -L 4186:127.0.0.1:4186 ivo@10.0.0.3`, then open the same URL locally. Stop the server with Ctrl-C. This is a local development demo, not a public-facing server; never expose its port publicly. Use a fresh browser profile/origin; a pre-existing service worker on the same origin could interfere. No changes are made to live services.
