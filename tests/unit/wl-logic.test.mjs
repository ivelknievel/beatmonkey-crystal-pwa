import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { execFileSync } from 'node:child_process';
import path from 'node:path';

// White Label dev slice: pure logic, theme contrast (HANDOFF §10.2) and scope isolation.
const root = process.cwd();
const read = p => readFileSync(path.join(root, p), 'utf8');
async function load(file) {
  const js = stripTypeScriptTypes(read(file), { mode: 'strip' });
  return import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));
}
const L = await load('src/whitelabel/lib/wlLogic.ts');
const T = await load('src/whitelabel/theme/themes.ts');

test('formatDeckTime / formatDuration', () => {
  assert.equal(L.formatDeckTime(0), '0:00');
  assert.equal(L.formatDeckTime(75), '1:15');
  assert.equal(L.formatDeckTime(4350.9), '1:12:30');
  assert.equal(L.formatDeckTime(NaN), '0:00');
  assert.equal(L.formatDeckTime(-5), '0:00');
  assert.equal(L.formatDuration(6720), '1h 52m');
  assert.equal(L.formatDuration(2880), '48m');
});

const tracks = [
  { title: 'Intro', artist: 'A', timeSec: 0 },
  { title: 'ID', artist: 'ID', timeSec: 90 },
  { title: 'Peak', artist: 'B', timeSec: 180 },
];

test('current track resolution and MiniDeck primary text', () => {
  assert.equal(L.resolveCurrentTrackIndex(tracks, -1), -1);
  assert.equal(L.resolveCurrentTrackIndex(tracks, 0), 0);
  assert.equal(L.resolveCurrentTrackIndex(tracks, 179.9), 1);
  assert.equal(L.resolveCurrentTrackIndex(tracks, 180), 2);
  assert.equal(L.resolveCurrentTrackIndex(undefined, 10), -1);
  assert.equal(L.resolveMiniDeckPrimaryText('Set', tracks, 10), 'A – Intro');
  assert.equal(L.resolveMiniDeckPrimaryText('Set', tracks, 100), 'ID – ID · what is this?');
  assert.equal(L.resolveMiniDeckPrimaryText('Set', [], 100), 'Set');
  assert.equal(L.resolveMiniDeckPrimaryText('Set', undefined, 100), 'Set');
});

test('ID detection', () => {
  assert.equal(L.isIdTrack({ title: 'ID', artist: 'ID' }), true);
  assert.equal(L.isIdTrack({ title: 'ID – ID', artist: '' }), true);
  assert.equal(L.isIdTrack({ title: 'id', artist: 'Known Artist' }), true);
  assert.equal(L.isIdTrack({ title: 'Idiot Wind', artist: 'ID' }), false);
  assert.equal(L.isIdTrack({ title: 'Inspector Norse', artist: 'Todd Terje' }), false);
});

test('resume eligibility (30 s < pos < dur − 60 s) and catalogue numbers', () => {
  assert.equal(L.isResumeEligible(30, 3600), false);
  assert.equal(L.isResumeEligible(31, 3600), true);
  assert.equal(L.isResumeEligible(3540, 3600), false);
  assert.equal(L.isResumeEligible(100, 0), false);
  assert.equal(L.catalogueNumber(0, 248), 'BM-0248');
  assert.equal(L.catalogueNumber(247, 248), 'BM-0001');
});

test('festival extraction and sleeve style', () => {
  const known = ['Ultra', 'Awakenings', 'Time Warp', 'ADE'];
  assert.equal(L.extractFestivalName('Joris Voorn @ Awakenings 2025', known), 'Awakenings');
  assert.equal(L.extractFestivalName('Live at TIME WARP Mannheim', known), 'Time Warp');
  assert.equal(L.extractFestivalName('Ultraviolet session', known), null, 'no substring false positive (HANDOFF misfiled example)');
  assert.equal(L.extractFestivalName('Home studio mix', known), null);
  assert.equal(L.sleeveStyle(true, null), 'photo');
  assert.equal(L.sleeveStyle(false, 'Ultra'), 'print');
  assert.equal(L.sleeveStyle(false, null), 'white');
});

test('swipe decisions: left = share, right = Spotify, axis lock, IDs never Spotify', () => {
  assert.equal(L.resolveSwipeAction(-80, 0, false), 'share');
  assert.equal(L.resolveSwipeAction(80, 0, false), 'spotify');
  assert.equal(L.resolveSwipeAction(80, 0, true), null);
  assert.equal(L.resolveSwipeAction(-80, 0, true), 'share');
  assert.equal(L.resolveSwipeAction(50, 0, false), null, 'below threshold');
  assert.equal(L.resolveSwipeAction(80, 75, false), null, 'diagonal/vertical is a scroll');
  assert.equal(L.clampSwipeOffset(500, false), L.SWIPE_MAX_PX);
  assert.equal(L.clampSwipeOffset(80, true), 24);
  assert.equal(L.buildSpotifySearchUrl({ title: 'Peak', artist: 'B & C' }), 'https://open.spotify.com/search/B%20%26%20C%20Peak');
  assert.equal(L.buildSpotifySearchUrl({ title: 'ID', artist: 'ID' }), null);
  assert.equal(L.buildTrackShareText({ title: 'ID', artist: 'ID', timeSec: 90 }, 'DJ', 'Set'), 'An unreleased ID · at 1:30 in DJ – Set');
});

test('crate transform follows HANDOFF §5.1', () => {
  assert.deepEqual(L.crateSleeveTransform(0), { transform: 'translateY(0px) translateZ(0px) rotateX(-4deg)', opacity: 1, zIndex: 100, brightness: 1 });
  const flipped = L.crateSleeveTransform(-1);
  assert.match(flipped.transform, /rotateX\(-94deg\)/);
  assert.equal(L.crateSleeveTransform(7.5).opacity, 0);
  assert.equal(L.crateSleeveTransform(2).brightness, 0.84);
});

test('all four themes meet WCAG AA for the semantic text pairs (HANDOFF §10.2)', () => {
  assert.deepEqual(T.WL_THEME_IDS, ['white-label', 'midnight-crate', 'berlin-concrete', 'warm-vinyl-dub']);
  for (const id of T.WL_THEME_IDS) {
    const p = T.WL_THEMES[id];
    const pairs = [
      ['ink/paper', p.ink, p.paper], ['ink2/paper', p.ink2, p.paper], ['ink3/paper', p.ink3, p.paper],
      ['ink3/paper2', p.ink3, p.paper2], ['ink3/card', p.ink3, p.card], ['pinkText/paper', p.pinkText, p.paper],
      ['blue/paper (links)', p.blue, p.paper], ['onInk/ink (chips, buttons)', p.onInk, p.ink],
      ['boothInk/booth', p.boothInk, p.booth], ['boothInk2/booth', p.boothInk2, p.booth], ['boothInk2/booth2', p.boothInk2, p.booth2],
    ];
    for (const [name, fg, bg] of pairs) {
      const ratio = T.contrastRatio(fg, bg);
      assert.ok(ratio >= 4.5, `${id} ${name} = ${ratio.toFixed(2)} < 4.5`);
    }
  }
});

test('isolation: WL build has its own scope, no service worker, no manifest, no /app/ coupling', () => {
  const cfg = read('vite.wl.config.ts');
  assert.match(cfg, /export const WL_BASE = process\.env\.WL_BASE \|\| '\/wl-dev\/'/);
  assert.match(cfg, /base: WL_BASE/);
  assert.match(cfg, /publicDir: false/);
  assert.match(cfg, /dist-wl/);
  const html = read('wl/index.html');
  assert.doesNotMatch(html, /rel=["']manifest/);
  assert.doesNotMatch(html, /cdn\.|importmap/);
  const files = [];
  const walk = d => readdirSync(d).forEach(f => { const p = path.join(d, f); statSync(p).isDirectory() ? walk(p) : /\.(tsx?|css)$/.test(f) && files.push(p); });
  walk(path.join(root, 'src/whitelabel'));
  for (const f of files) {
    const src = readFileSync(f, 'utf8');
    assert.doesNotMatch(src, /serviceWorker\.register\s*\(/, `${f} must not register a service worker`);
    assert.doesNotMatch(src, /['"`]\/app\//, `${f} must not reference the production /app/ scope`);
    assert.doesNotMatch(src, /caches\.(open|delete|keys)/, `${f} must not touch Cache Storage`);
    assert.doesNotMatch(src, /fonts\.googleapis|fonts\.gstatic/, `${f} must not load remote fonts`);
  }
  const main = read('src/whitelabel/main.tsx');
  assert.match(main, /r\.scope\.startsWith\(ownScope\)/, 'only own-scope registrations may be removed');
  if (existsSync(path.join(root, 'dist-wl'))) {
    assert.equal(existsSync(path.join(root, 'dist-wl/service-worker.js')), false);
    assert.equal(existsSync(path.join(root, 'dist-wl/manifest.json')), false);
    assert.doesNotMatch(readFileSync(path.join(root, 'dist-wl/index.html'), 'utf8'), /\/app\//);
  }
});

test('isolation: production PWA files are unchanged versus the baseline commit', () => {
  const protectedPaths = ['public', 'scripts', 'index.html', 'vite.config.ts', 'playwright.config.ts', 'src/main.tsx', 'src/routeTree.gen.ts',
    'src/routes', 'src/pages', 'src/components', 'src/stores', 'src/services', 'src/engine', 'src/utils', 'src/styles', 'src/types', 'backend',
    // Loopback-only synthetic demo server (added in f7294a4); not part of the production PWA.
    ':(exclude)scripts/wl-demo-server.mjs',
    // BeatMonkey share links: one /listen origin, shared by the PWA and the WL build.
    ':(exclude)src/services/shareIdentity.ts', ':(exclude)src/services/subsonic.ts', ':(exclude)src/utils/shareLinks.ts', ':(exclude)src/engine/AudioEngine.ts', ':(exclude)src/services/discoveryApi.ts'];
  let base;
  try { base = execFileSync('git', ['rev-list', '--max-parents=0', 'HEAD'], { encoding: 'utf8' }).trim().split('\n')[0]; }
  catch { return; } // not a git checkout: nothing to compare
  const diff = execFileSync('git', ['diff', '--name-only', base, '--', ...protectedPaths], { encoding: 'utf8' }).trim();
  assert.equal(diff, '', `production files changed:\n${diff}`);
});
