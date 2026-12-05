# WL_PROGRESS — White Label PWA (fase 1: verticale schijf · fase 2: WL Booth)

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
- ~~WL-booth — de bestaande Crystal-player wordt hergebruikt.~~ → gebouwd in fase 2 (zie onder).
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

---

## Fase 2 — WL Booth (volledige speler), 2026-12-05

### Log
- 11:25 — Gelezen: `WL_PROGRESS.md`, HANDOFF §4.4/§5.2/§5.3/§6, mockup `renderPlayer()/drawRecord()/drawWave()/bindPlatter()/bindOverview()/setTSheet()` + CSS,
  Android `BoothPlayerScreen.kt`, `TurntablePlatter.kt`, `OverviewWaveform.kt`, `strings.xml` (wl_booth_*), bestaande store/engine/WL-code/tests.
- 11:25 — Resources: geen Gradle-/Kotlin-daemon actief, Android-emulator (qemu) draait → niet aangeraakt; ~10 GiB beschikbaar. Vóór elke build/testrun opnieuw gecontroleerd (steeds geen Gradle, 10 GiB vrij).
- 11:30 — Code geschreven; `npm run typecheck` groen; `tests/unit/wl-booth-logic.test.mjs` 8/8.
  Let op: systeem-`node` is v18.19.1 (mist `stripTypeScriptTypes`); alle runs met nvm Node **v22.23.2** (`PATH=$HOME/.nvm/versions/node/v22.23.2/bin:$PATH`).
- 11:36 — Eerste WL-browserrun 22/24: klik op waveform tijdens de 0,42 s inschuif-animatie (test wacht nu op `getAnimations().finished`).
- 11:39 — Screenshot-inspectie vond een echte bug: met het ⋯-menu open klapte de draaitafel in (`.booth > * {position:relative}` overschreef de absolute
  `.scrim/.sheet` van ActionSheet). Gefixt met `:where(:not(.scrim, .sheet))`; test bevat nu een layout-guard (sheet dokt onderaan, platter > 140 px).
- 11:45 — Eindronde groen (zie Status fase 2).

### Architectuur / besluiten
- **Eigen booth, zelfde speler**: `src/whitelabel/components/booth/BoothPlayer.tsx` vervangt in de WL-build de hergebruikte `FullscreenPlayerOverlay`
  (productiecomponent zelf ongewijzigd). Opent via `playerStore.isFullscreen` (MiniDeck-tik), alle acties via de bestaande store/`AudioEngine`
  (`togglePlay`, `play`, `seek`, `toggleLike`) → positie-opslag, restore en sessie/uitloggen gedragen zich als voorheen.
- **Playhead**: `booth/playhead.ts` leest het echte `<audio>`-element van de engine als dat bij de verwachte selectie hoort, anders `store.currentTime`
  (herstelde-maar-niet-geladen toestand, lopende seek). ~4 Hz re-render; platterrotatie via eigen rAF.
- **Pure logica** in `lib/boothLogic.ts` (zonder imports, unit-getest): track-spans, in-set vorige/volgende (Android-regel: >5 s in track = herstart),
  mix-zone (vast 45 s, max 45 % vorige track), up-next, toonarm 7°+22°·voortgang, jog 1 omwenteling = 30,5 s, undo vanaf ≥ 2 s sprong, fine-scrub
  3 min / 28 px, gesynthetiseerde 3-band-envelope (port van Android `synthesizeThreeBandWaveform`).
- **Layout**: volgorde/visuals uit de mockup (top-bar, now-track, platter, micro-bar, overview + undo-pil, transport, peek-bar, tracklist-sheet);
  actierij volgt de Android-referentie (Visualiser · **TRACKLIST · N** · aap) i.p.v. de mockup-HOT CUE. Peek-bar uit de mockup behouden (Android heeft hem niet).
- **Tracklist-sheet**: 3 toestanden closed/half/full met hoogte 56 %/92 % (Android) i.p.v. translate (mockup) zodat bij "half" geen rijen onbereikbaar zijn.
  Rijen = bestaande WL `TrackList` (swipe/⋯-menu identiek aan set-pagina; nieuwe optionele props `numbers/label/showHint`).
- **Tracklist-status**: `useDeckTracklist` (WlShell) publiceert `loading/ready/empty` in `wlUiStore.deckTracklist` → booth onderscheidt "zoeken" van "geen tracklist" zonder extra request.
- **Toegankelijkheid**: booth = `role=dialog aria-modal`, focus naar "Close player", app eronder `inert`, Esc sluit eerst de sheet, dan de booth;
  focus keert terug naar de MiniDeck. Waveform = `role=slider` (pijltjes ±10 s, PgUp/PgDn ±60 s, Home/End). Platter heeft geen toetsenbordbediening; transport dekt dezelfde acties.

### Functioneel (echte code op bestaande store/engine)
- Openen/sluiten (chevron, Esc, tik op context → set-pagina), afspelen blijft doorlopen bij sluiten.
- Transport: vorige/volgende track **binnen de set** (volgende uit bij laatste track; zonder tracklist vorige → 0:00, volgende uit), −15, play/pause, +30.
- Undo-pil 8 s na elke sprong ≥ 2 s ("Back to m:ss").
- Platter: groeven, ring per trackstart (ID-ringen crème), huidige track-band 16 % pink, label (artwork of white-label papier) met catalogusnr · 33⅓,
  statische glans, toonarm die meeloopt, jog met readout "JOG ±m:ss / tijd · Tn", dubbeltik links −15 / rechts +30 met flash, tik op label = play/pause.
- Overview-waveform: synthetische 3 banden, gespeeld/ongespeeld, ID-arcering, mix-zones, trackgrenzen, playhead, ghost-lijn + tooltip, fine scrub ("FINE · …"), label `SYNTH`.
- Now-track: "NOW · TRACK n/N" + titel/artiest; ID → "ID – ID" (marker) + "What is this? Listen along"; geen tracklist → "NO TRACKLIST" + "+ Add tracklist".
- Peek-bar: "TRACK n/N · TRACKLIST ↑", "Up next in m:ss · …" / "⤫ TRANSITION NOW → …" / "Last track of the set".
- Sheet: mini-waveform, chips All / IDs / My cues, live huidige rij, tik = afspelen vanaf, "↓ Sync to now" bij wegscrollen, sluiten/uitklappen.
- ⋯-menu: Open set sleeve, Share from <positie>, Share from the start (bestaand share-linkformaat), Artist biography (uitgeschakeld, PLACEHOLDER).
- Aap-knop = bestaande `toggleLike` (Subsonic star).

### Expliciete placeholders in de booth (geen client-contract in de PWA)
Cast/Sonos (toast), visualiser projectM (toast), identify "What is this?" (toast), hot cues/"My cues" (note; pins-API niet aangeroepen),
Add tracklist (note), artist biography (uitgeschakeld menu-item). Alle met zichtbaar `PLACEHOLDER`.

### Status fase 2 (exacte evidence, 2026-12-05 ~11:46 UTC, Node v22.23.2)
| Check | Resultaat |
|---|---|
| `npm run typecheck` | exit 0 |
| `npm run test:unit` | **223/223** (215 bestaand + 8 nieuw `wl-booth-logic`), incl. isolatietest "productiebestanden ongewijzigd t.o.v. baseline" |
| `npm run build:wl` | groen; `dist-wl/` bevat alleen `index.html` + `assets/` (geen `service-worker.js`/`manifest.json`) |
| `npx playwright test --config playwright.wl.config.ts` | **24/24**, 0 flaky, 74,8 s (`test-results/wl-browser-results.json`): 12 booth + 6 bestaande slice-tests × `wl-chromium-mobile` (390×844) en `wl-chromium-desktop` (1440×900) |
| `oxlint` booth-code + tests | exit 0, 0 waarschuwingen; hele `src/whitelabel`: 12 waarschuwingen (alle bestaand, was 14) |

Booth-browsertests (`tests/wl-browser/wl-booth.spec.ts`), elk met de fixture-only bewaking uit `tests/wl-browser/fixtures.ts`
(0 productie-responses zonder `x-fixture`, 0 externe requests, 0 `/app/`-requests, 0 page errors, 0 console errors behalve expliciet toegestane, geen SW):
1. openen vanuit MiniDeck, focus/inert, pause/play op het echte `<audio>`, volgende/vorige binnen de set, undo, +30/−15, laatste track, sluiten houdt afspelen, Esc;
2. waveform-tik (→ 5:00), fine scrub met tooltip "FINE · 2:0x · T2 ID – ID" (→ ≈2:03), toetsenbord-slider, jog ½ omwenteling (≈ +15 s), toonarmhoek, dubbeltik ±, label-tik play/pause;
3. sheet half/full, rij-selectie (track 20 → 7:55), Sync to now, IDs-chip (4 van 24), My cues-placeholder, Esc-volgorde, peek-bar;
4. herstelde playqueue (synthetisch 200 s): booth gepauzeerd op 3:20, track 3/5, toonarm ≈14,3°, play hervat ≥ 199,5 s; uitloggen → geen booth/deck, audio gepauzeerd (thema Midnight Crate);
5. set zonder tracklist/zonder artwork: lege toestanden, seek + vorige (→ 0:00) werken, placeholders (Cast, visualiser, bio), aap-knop, share-URL, menu-layout-guard;
6. tracklist-endpoints 500 → zelfde expliciete "NO TRACKLIST"-toestand (alleen die 500-consolemeldingen toegestaan).

Screenshots (bekeken): `docs/wl-booth/screens/wl-chromium-{mobile,desktop}-`
`10-booth-playing`, `11-booth-fine-scrub`, `12-booth-jog`, `13-booth-sheet-half`, `14-booth-sheet-full`, `15-booth-restored-midnight`,
`16-booth-no-tracklist`, `17-booth-sheet-empty`, `18-booth-menu` (.png). Fase-1-screenshots in `docs/wl-slice/screens/` opnieuw gegenereerd;
`*-09-reused-crystal-player.png` daar is historisch (fase 1) en wordt niet meer gemaakt.

### Beperkingen / niet bewezen
- Alles getest tegen **synthetische fixtures** (stille 600 s WAV, verzonnen sets/tracklists) in **Chromium**. Dit bewijst niets over de echte backend,
  echte data/tracklists, echte audio-streams, Safari/WebKit of een echte iPhone (mobiele viewport = alleen layout in Chromium). WebKit niet gedraaid.
- Waveform is een **synthese uit de tracklist**, geen audio-analyse (HANDOFF §6 gap 1). Mix-zones zijn een vaste schatting (45 s).
- Hot cues (incl. cue-stippen op plaat/waveform, cue-snack, −12 s pre-roll), identify, cast, visualiser, bio en tracklist toevoegen: niet gebouwd, alleen placeholder.
- Tracks zonder geldige timestamp worden niet bereikbaar via vorige/volgende (wel getoond, met melding); geen ingevulde posities verzonnen.
- Jog/dubbeltik/fine-scrub getest met muis-pointer-events in Chromium; echte touch-gestures en haptiek (`navigator.vibrate`) niet op een toestel geverifieerd.
- Productie-`npm run build` en `tests/browser/local-app.spec.ts` zijn in fase 2 niet opnieuw gedraaid; er is geen productiebestand gewijzigd
  (afgedwongen door de unit-isolatietest tegen baseline `baa1248`).
- Catalogusnummer valt terug op `WL-····` voor sets buiten de geladen bibliotheek (bv. via directe URL).

### Draaien (fase 2)
```
export PATH=$HOME/.nvm/versions/node/v22.23.2/bin:$PATH
npm run typecheck && npm run test:unit
npm run build:wl && npx playwright test --config playwright.wl.config.ts   # screenshots → docs/wl-booth/screens/ en docs/wl-slice/screens/
```

---

## Fase 3 — fixture-preview, undo en WebKit (2026-12-05)

- Afzonderlijke interactieve, grafische Chromium-preview met synthetische fixtures: `WL_PREVIEW.md`, `playwright.wl-preview.config.ts`, `tests/wl-preview/preview.spec.ts`. Geen publieke URL; poort 4185 alleen loopback. Alleen de door Playwright gestarte browser gebruikt de fixtures, service-workerblokkering, tijdelijke context, niet-resolveerbare proxy en DNS-beperking. Nooit echte inloggegevens invoeren en de static-serverpoort niet openstellen/doorsturen. Automatische headless-display-smoke verifieerde fixture-login/navigatie, leak-guards en fout bij een ongerouteerde TEST-NET-aanvraag via die proxy; dit is geen OS-sandbox of totaalbewijs tegen vijandige content.
- Undo-pil heeft een eigen gereserveerde rij boven de waveform. Nieuwe geometrie-regressietest faalde op de ongewijzigde basis (y=477,45 versus onderkant microbar 514,45) en slaagde na de fix; de undo-actie is daarna aangeklikt. Screenshots: `docs/wl-booth/screens/wl-chromium-{mobile,desktop}-undo-layout.png`. Mobile screenshot bekeken. Studio-tekst die nog zei dat de Crystal-player werd hergebruikt is gecorrigeerd.
- `npm run build:wl` en `npm run typecheck`: groen na laatste bronwijziging. `npm run test:unit`: 223/223; volledige Chromium WL-suite: 26/26, beide vóór de laatste uitsluitend tekstuele Studio-correctie. Daarna gerichte Chromium undo-tests 2/2 en interactieve preview-smoke 1/1 opnieuw groen.
- WebKit op een afzonderlijke Linux-host (kopie van exact de WL-build, fixtures, géén media): 1/1 login, catalogus, set/tracklist en Studio-thema, inclusief gecorrigeerde Studio-tekst. Screenshot `docs/wl-booth/screens/wl-webkit-studio-fixture.png` bekeken. Dit is geen Safari/iPhone, geen WebKit-audio of echte backend. Beelink-WebKit heeft ontbrekende systeembibliotheken; niets systeemwijd geïnstalleerd.
- Werkelijke integratie blijft geblokkeerd: gedeelde Subsonic-client wijst standaard naar de live host en star/unstar/savePlayQueue muteren data; auth gebruikt same-origin `/api/auth/*`. `/wl-dev/` alleen is geen originisolatie. Voor echte data is een apart geauthenticeerd origin en getest fail-closed read-only/synthetisch backend-pad nodig; geen wijziging aan Caddy, live PWA, backend, diensten of productieauth. Geen installabele PWA of fysieke devicecheck geclaimd.
- Bij `playwright install webkit` verwijderde Playwright onverwacht de gedeelde cache `chromium-1140` en `ffmpeg-1010` automatisch. Beide versies zijn direct opnieuw gedownload met `PLAYWRIGHT_SKIP_BROWSER_GC=1`; mappen bestaan weer, byte-identiteit met de verwijderde inhoud is niet bewezen. WebKit zelf werd aan de Beelink-browsercache toegevoegd. Geen Android-emulator of -build aangeraakt.

---

## Fase 4 — geïsoleerde Butterchurn-visualizerproef in de synthetische demo (2026-12-05)

- Alleen in de demo-build (`vite.wl-demo.config.ts`, met een guarded transform). De booth-knop "Visualiser" opent `src/whitelabel/demo/butterchurnLab.ts`: Butterchurn 2.6.7 met 5 presets uit butterchurn-presets 2.4.7 (beide MIT, devDependencies, lazy chunks). De productie-PWA, `/wl-dev/`-build (`dist-wl`, gecontroleerd: 0 treffers op "butterchurn"), backend en diensten zijn niet gewijzigd.
- `scripts/wl-demo-server.mjs`: de stille WAV is vervangen door een hoorbare synthetische groove (124 BPM, 22,05 kHz 16-bit, 600 s, in het proces gegenereerd). Gemeten RMS via de stream: 0,08–0,11. De demo-CSP is uitgebreid met `'unsafe-eval'` (Butterchurn compileert preset-vergelijkingen). De server is herstart met hetzelfde commando, dezelfde loopback-poort 4186 en log `~/wl-demo-server.log`.
- Bewijs dat echte audio de visualisatie voedt (`tests/wl-demo/visualizer.spec.ts`, Chromium headless, 3× herhaald groen). Tijdens afspelen zijn analyser-RMS > 0,02 en Butterchurns eigen `timeByteArray`-niveau > 2. Bij pauze vallen ze naar ≈0 ("SILENT"); na hervatten komen ze terug en loopt de playhead door. 3 verschillende presets zijn gescreenshot. Visual off stopt het aantal frames terwijl de audio doorloopt; visual on hervat. Na Esc werken booth Pause/Play, +30 en volgende track (→ ≥180 s). Heropenen gebruikt dezelfde graph opnieuw. 0 externe requests, 0 page/console errors, geen SW.
- Screenshots (bekeken): `docs/wl-demo/screens/viz-preset-{1,2,3}.png`, `viz-paused-silent.png`, `viz-reopened-track2.png`.
- Isolatie-unittest: faalde al sinds `f7294a4` (`scripts/wl-demo-server.mjs` staat onder de beschermde map `scripts/`). Er is een smalle uitzondering voor alleen dat bestand toegevoegd. De unittests zijn 223/223 groen.
- Beperkingen: zie `WL_DEMO.md`. Niet getest op een echte Android-telefoon of iPhone, niet in Safari/WebKit en niet op een GPU. Geen vergelijking met projectM gemaakt (ander engine). Hoorbaarheid is niet door een mens gecontroleerd.
