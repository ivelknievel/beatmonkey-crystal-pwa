# White Label fixture-only interactive preview

This is **not the live PWA**, not a public URL, and not a real-backend integration. It opens a temporary Chromium window with a synthetic library, synthetic login, and silent synthetic audio. Star/playqueue writes are acknowledged by in-memory fixtures; they do not persist. No Google login, live accounts, real library, real streams, installation or offline support. Placeholders remain placeholders.

## Run with a graphical desktop

From this isolated repository, with Node 22, installed dependencies, Playwright Chromium and a graphical display:

```sh
export PATH="$HOME/.nvm/versions/node/v22.23.2/bin:$PATH" # Beelink's installed Node
npm run build:wl
npx playwright test --config playwright.wl-preview.config.ts
```

A window opens already signed in as `fixture-user`; close it to stop. If running remotely, use a securely configured graphical desktop or SSH X forwarding with a local X server; a headless SSH terminal alone cannot show the window. `WL_PREVIEW_SMOKE=1 xvfb-run -a npx playwright test --config playwright.wl-preview.config.ts` runs an automated display-less smoke test, not a human-accessible preview.

**Do not enter real credentials. Do not open the static server URL in an ordinary browser. Do not expose or forward port 4185.** The server is loopback-only and serves the build, not the fixtures. Isolation applies only inside the Playwright-controlled Chromium window: fresh temporary browser context, service workers blocked, synthetic routing, and an intentionally unresolvable proxy plus DNS restriction for non-loopback traffic. This is a development guard, not an OS-level network sandbox or a public-facing security architecture. Close the window after use. The marker in the window identifies synthetic data.

Fixture tests guard unexpected external requests and real production responses; media routing is covered in Chromium, not WebKit. The smoke additionally checks that an un-routed TEST-NET browser navigation through the configured invalid proxy fails. This does not establish a comprehensive network-isolation proof against hostile content or a compromised browser.

## Real integration blocker

The shared Subsonic client defaults to the live host and includes state-changing star/unstar and save-playqueue requests. Auth also probes same-origin `/api/auth/*`. A separate `/wl-dev/` path is **not** an origin or security boundary. A real-data personal preview therefore needs a separately authenticated origin and an independently verified read-only/synthetic backend or strictly allowlisted fail-closed gateway (including credentials, streaming, CORS, cookies, redirect and service-worker isolation); a non-production test account and explicit approval are required before any real integration. No gateway, Caddy change, public hostname or real-data access is supplied here. Full installability requires its own separate manifest/SW design and device testing.

## Evidence

- `npx playwright test --config playwright.wl.config.ts`: synthetic Chromium, mobile and desktop.
- `npx playwright test --config playwright.wl-webkit.config.ts`: synthetic UI-only WebKit; no audio. On Beelink, WebKit currently lacks system libraries; the same isolated build was exercised on another Linux host with those libraries. It is not Safari or an iPhone.
- `tests/wl-browser/wl-undo-layout.spec.ts` measures the undo control against microbar and waveform; screenshots in `docs/wl-booth/screens/*undo-layout.png`.
