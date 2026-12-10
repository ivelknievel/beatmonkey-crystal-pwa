import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

// Startup splash: the timing and geometry constants must stay identical to the Android
// reference (SplashScreen.kt, WhiteLabelSplashSpec) so both apps open the same way.
const root = process.cwd();
const read = p => readFileSync(path.join(root, p), 'utf8');
async function load(file) {
  const { stripTypeScriptTypes } = await import('node:module');
  const js = stripTypeScriptTypes(read(file), { mode: 'strip' });
  return import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));
}
const S = await load('src/whitelabel/lib/wlSplashSpec.ts');

test('splash constants match the Android reference byte for byte', () => {
  assert.deepEqual(S.WL_SPLASH_SPEC, {
    dropMs: 750,
    spinMs: 2600,
    tonearmDelayMs: 1000,
    tonearmMs: 1000,
    tonearmStartDeg: -28,
    tonearmEndDeg: 4,
    wordmarkDelayMs: 1600,
    autoAdvanceMs: 4200,
    glowAlpha: 0.28,
    labelRatio: 0.56,
  });
  assert.equal(S.WL_SPLASH_RING_TEXT, 'BEATMONKEY · SINCE 2024 · BEATMONKEY · SINCE 2024 · ');
});

test('the stylesheet carries the same numbers (CSS animation timings)', () => {
  const css = read('src/whitelabel/components/wlSplash.css');
  assert.match(css, /animation: sp-drop 750ms cubic-bezier\(\.22, 1\.16, \.36, 1\) both/, 'drop-in 750ms with the reference bezier');
  assert.match(css, /animation: sp-spin 2600ms linear infinite/, 'one revolution per 2600ms, linear');
  assert.match(css, /animation: sp-arm 1000ms cubic-bezier\(\.4, 0, \.2, 1\) 1000ms both/, 'tonearm after 1s, over 1s');
  assert.match(css, /@keyframes sp-arm \{\s*from \{ transform: rotate\(-28deg\); \}\s*to \{ transform: rotate\(4deg\); \}/, 'tonearm -28° → 4°');
  assert.match(css, /animation: sp-wordmark 420ms cubic-bezier\(\.4, 0, \.2, 1\) 1600ms forwards/, 'wordmark at 1.6s');
  assert.match(css, /--sp-label: calc\(var\(--sp-platter\) \* 0\.56\)/, 'label is 56% of the platter');
  assert.match(css, /--sp-platter: calc\(var\(--sp-stage\) \* 0\.852\)/, 'platter is 264/310 of the stage');
  assert.match(css, /color-mix\(in srgb, var\(--wl-wave-mid\) 28%, transparent\)/, 'glow uses the theme waveMid at 28%');
  assert.match(css, /prefers-reduced-motion: reduce/, 'reduced motion keeps the settle state');
});

test('the splash is mounted by the shell and is skippable + self-advancing', () => {
  const shell = read('src/whitelabel/WlShell.tsx');
  assert.match(shell, /<WlSplash onDone=/, 'the shell owns the splash');
  assert.match(shell, /\{!splashDone && <WlSplash/, 'it disappears once, not on every navigation');
  const splash = read('src/whitelabel/components/WlSplash.tsx');
  assert.match(splash, /setTimeout\(finishOnce, WL_SPLASH_SPEC\.autoAdvanceMs\)/, 'auto-advance uses the spec constant');
  assert.match(splash, /onClick=\{finishOnce\}/, 'tap to skip');
  assert.match(splash, /data-testid="wl-splash"/);
  assert.match(splash, /ape-seal-hi\.png/, 'the label uses the full-resolution seal, not the 107px thumbnail');
  assert.doesNotMatch(splash, /\/api\//, 'the splash never waits for the network');
});

test('the shell paints dark before React mounts, so there is no paper flash', () => {
  const html = read('wl/index.html');
  assert.match(html, /html, body \{ background: #0D0C0B; \}/);
});