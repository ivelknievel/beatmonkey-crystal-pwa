# WL_PROGRESS — White Label PWA, eerste verticale ontwikkelschijf

Werkmap: `/mnt/data/beatmonkey-wl-pwa-dev` (lokale git, baseline `baa1248`). Geen push, geen deploy.

## Log
- 2026-12-05 10:57 — Gelezen: `HANDOFF.md`, `beatmonkey-whitelabel.html` (CSS + JS views), `vooronderzoek-claude.md`, repo-src, tests. Systeem: Android-emulator actief (idle), geen Gradle-build → bouwen/testen toegestaan.
- 10:58 — Baseline `npm run test:unit`: 205/205 groen.
- 11:00 — Architectuur gekozen (zie onder). Fonts (OFL / Apache-2.0) uit Android `res/font` gebundeld; ape-seal verkleind naar 128 px.
- 11:08 — Code WL-slice geschreven; `npm run typecheck` groen; `vite build --config vite.wl.config.ts` groen (geen SW/manifest in `dist-wl`).
- 11:15 — `tests/unit/wl-logic.test.mjs`: 10/10 groen (logica, AA-contrast 4 thema's, isolatie, prod-bestanden ongewijzigd t.o.v. baseline).
- 11:16 — Eerste Playwright-run: 4/6 desktop. Gevonden en gefixt: rijen verdwenen achter zwevende tabbalk bij scroll-into-view
  (`scroll-padding` toegevoegd, ook voor toetsenbordfocus); verticale sleep met muis telde als tik/seek (sleep onderdrukt nu tik);
  krat-reset race tijdens snap-animatie (`crate.seq` + remount).
- 11:22 — Hergebruikte Crystal-player renderde ongestyled in WL-build (Tailwind scande alleen Vite-root `wl/`): `@source ".."` toegevoegd.
- 11:25 — Volledige ronde groen (zie Status).

## Architectuur (besluiten)
- **Zelfde repo, aparte entry**: `wl/index.html` → `src/whitelabel/main.tsx`, eigen Vite-config `vite.wl.config.ts`
  (base `/wl-dev/`, `publicDir: false`, output `dist-wl/`). `npm run build` (productie, `/app/`) blijft byte-voor-byte de oude pipeline.
- **Geen service worker, geen manifest** in WL. Entry ruimt alleen registraties binnen de eigen `/wl-dev/`-scope op.
  Eigen localStorage-namespace (`wl-dev:*`). Google-login uitgeschakeld (callback hoort bij productie).
- **Hergebruik**: `playerStore`, `AudioEngine`, `useAuthStore`, `discoveryApi`, `subsonic`, `shareLinks`, bestaande `FullscreenPlayerOverlay` (Crystal-look, booth = latere fase).
- **Productiecode niet aangeraakt**: alleen nieuwe bestanden + npm-scripts + `tsconfig.node.json` include + `.gitignore`.

## Status (2026-12-05, eind sessie)

### Werkt en is getest
| Check | Resultaat |
|---|---|
| `npm run typecheck` | groen |
| `npm run test:unit` | 215/215 (205 bestaand + 10 WL) |
| `npm run build` (productie `/app/`) | groen, SW + manifest zoals voorheen, geen WL-code |
| `npm run build:wl` (`dist-wl/`, base `/wl-dev/`) | groen, géén `service-worker.js`/`manifest.json` |
| `npm run test:wl` (Chromium mobiel 390×844 + desktop 1440×900) | 12/12 |
| Bestaande `tests/browser/local-app.spec.ts` (chromium-desktop) | 5/5 (login/logout, playback, restore, SW prod) |
| `oxlint` op WL-code | exit 0, 14 waarschuwingen (fast-refresh/set-state-in-effect) |

In elke WL-browsertest wordt afgedwongen: 0 productie-responses zonder fixture-tag, 0 externe requests, 0 requests naar `/app/`,
0 page errors, 0 console errors (enige uitzondering: 404 op lokale `/api/auth/*`-probe van de bestaande auth-service),
0 service-worker-registraties en geen controller.

### Functioneel in de slice (echte code op bestaande services/store)
- Shell: 4 tabs Dig / Catalogue / Record bag / Studio, `aria-current`, per-tab onthouden locatie, re-tap → tab-root.
- Dig: logo, "On the turntable" (alleen echte herstelde/actieve positie), krat-chips (New in / Unsorted · n / Surprise me / festivals),
  CrateDigger (drag beide assen, snap+fling, knoppen, pijltoetsen, tik voorste hoes → set), 3 hoesstijlen, festival spotlight
  (bron `/api/festivals`, gemarkeerd), catalogus-teller, festival-kratten, DJ-rij.
- Catalogue: zoeken, segmenten Sets/DJs/Festivals, filters (<1u, 1–2u, 2u+, No event, In bag), sortering.
- Record bag: Sets (Subsonic stars); Hot cues/Offline = expliciete PLACEHOLDER.
- Studio: 4 thema's (HANDOFF §10.1, AA-getest), uitloggen, dev-scope-info (SW-status live gecontroleerd).
- Set-pagina: hoes + vinyl, pills, Play/Resume/Pause, bag-toggle (bestaande `toggleLike`), delen, tracklist.
- Tracklist: tik = afspelen vanaf; swipe links = delen, rechts = Spotify-zoek (uit bij ID), as-lock, sleep ≠ tik; ⋯-menu met dezelfde acties.
- MiniDeck: huidige track uit tracklist ("ID – ID · what is this?"), DJ @ event · tijd, −15, play/pause, voortgang, draaiend minirecord;
  tik opent de bestaande (Crystal) full player.

### Open / bewust niet gedaan
- WL-booth (draaitafel, waveform, undo-pil, tracklist-sheet) — de bestaande Crystal-player wordt hergebruikt.
- Catalogus-paging >20, `search3`, Unplayed/Offline-filters; `/api/spotlight`; hot cues (pins-contract); offline audio; notificaties; splash.
- Festival-detectie is een titel-heuristiek; DJ-pagina's ontbreken (DJ-tik = zoeken in catalogus).
- Swipe-richting volgt voorstel vooronderzoek §5 (links = delen, rechts = Spotify) — productbesluit nog open.
- Niet getest: echte iPhone/Safari, WebKit (niet gedraaid), echte backend/data (bewust).
- Lint-waarschuwingen (14) niet opgelost.

### Draaien
```
npm run build:wl && npm run test:wl      # tests + screenshots → docs/wl-slice/screens/
npm run dev:wl                           # http://127.0.0.1:5180/wl-dev/  (praat met echte backend na login!)
```
Let op: `dev:wl` zonder Playwright-fixtures gebruikt de echte backend-URL uit de bestaande services. Niet gebruikt in deze sessie.
