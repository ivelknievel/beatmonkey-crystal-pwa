# Report: Catalogue Festivals Tab Uses Dig Festival Crates

## Summary
Updated the White Label PWA Catalogue → **Festivals** tab to reuse the exact same full-library crate indexing (`useCrateLibrary`) and brand/venue grouping (`groupFestivalCrates`) as Dig, placing **Unsorted** last and filtering the **Sets** tab directly by the selected crate's sets with a dismissible filter chip.

## Files Changed
- `src/whitelabel/lib/catalogueFestivals.ts` *(new)* — Pure helpers `buildFestivalTabRows` (builds festival + recurring venue rows in Dig's order, with Unsorted last and appropriate subtitles) and `filterFestivalTabRows` (case- and diacritic-insensitive label search; Unsorted matches `"unsorted"`, `"no event"`, `"misc"`).
- `src/whitelabel/screens/CatalogueScreen.tsx` — Switched the Festivals tab from paginated `useWlCatalogueSets()` counts to `useCrateLibrary(recentState === 'ready', recentSets, known)` + `groupFestivalCrates(library.sets)`. Added loading (`LOADING FESTIVALS…`) and error/retry (`Retry library`) states so partial counts are never shown. Updated `FestivalTile` to use `logoName` (and monogram fallback without logo requests for venues). Tapping a festival/venue/Unsorted row selects that crate directly on the Sets tab with a dismissible chip (`wl-cat-crate-chip`), preserves duration/status filters and sort on top, and clears the crate filter when typing in the search box.
- `tests/unit/wl-catalogue-festivals.test.mjs` *(new)* — Unit tests for `buildFestivalTabRows` (order, subtitles, `logoName`, Unsorted last including 0-count) and `filterFestivalTabRows` (case/diacritic folding, Unsorted aliases).
- `tests/wl-browser/wl-catalogue-festivals.spec.ts` *(new)* — Playwright browser regression verifying Festivals tab order & counts match Dig's Festival crates tiles, Unsorted is last, venue subtitle & logo handling, Festivals tab search, tapping a crate shows all its sets with the dismissible chip, duration filters apply on top, clearing the chip restores the normal list, and typing in search clears the crate filter.

## Verification Commands & Exact Outcomes

1. **`npm run typecheck`**
   - Result: **PASS** (exit 0)
2. **`npm run test:unit`**
   - Result: **299 tests: 271 passed, 28 failed** (exit 1)
   - All 28 failures are pre-existing baseline failures in unrelated suites (`appetize-audio-ux.test.mjs`, `player.test.mjs`, `wl-logic.test.mjs` isolation check against baseline commit, `wl-vinyl.test.mjs`, etc.).
   - Targeted run `node --test tests/unit/wl-catalogue-festivals.test.mjs tests/unit/wl-festival-crates.test.mjs`: **7/7 passed** (exit 0).
3. **`npm run build:wl`**
   - Result: **PASS** (exit 0, built in 581ms)
4. **`npx playwright test -c playwright.wl.config.ts wl-catalogue-festivals.spec.ts --workers=2`**
   - Result: **2 passed (4.9s)** (exit 0)
5. **Additional regression check: `npx playwright test -c playwright.wl.config.ts wl-catalogue-festivals.spec.ts wl-catalogue-filters.spec.ts --workers=2`**
   - Result: **4 passed (16.4s)** (exit 0)
