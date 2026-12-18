import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

// "More from…" on the set page mirrors the Android reference `buildMoreFromSets`:
// other sleeves by the same primary DJ, plus other sleeves at the same event.
const root = process.cwd();
const read = p => readFileSync(path.join(root, p), 'utf8');
async function load(file) {
  const { stripTypeScriptTypes } = await import('node:module');
  const js = stripTypeScriptTypes(read(file), { mode: 'strip' });
  return import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));
}
const M = await load('src/whitelabel/lib/moreFrom.ts');

const set = (id, artist, festivalName = null) => ({ id, artist, festivalName, catNo: id.toUpperCase() });
const all = [
  set('a', 'Adriatique', 'Awakenings'),
  set('b', 'Adriatique', 'Tomorrowland'),
  set('c', 'Adriatique b2b Âme', 'Awakenings'),
  set('d', 'KREAM', 'Awakenings'),
  set('e', 'Âme', null),
  set('f', 'Adriatique', 'Awakenings'),
  set('g', 'Adriatique', 'Awakenings'),
  set('h', 'Adriatique', 'Awakenings'),
  set('i', 'Adriatique', 'Awakenings'),
  set('j', 'Adriatique', 'Awakenings'),
];

test('primaryDjName takes the first credit of a b2b, "&", comma or x line-up', () => {
  assert.equal(M.primaryDjName('Adriatique'), 'Adriatique');
  assert.equal(M.primaryDjName('Adriatique b2b Âme'), 'Adriatique');
  assert.equal(M.primaryDjName('KREAM & Camden Cox'), 'KREAM');
  assert.equal(M.primaryDjName('Ben Böhmer, Malou'), 'Ben Böhmer');
  assert.equal(M.primaryDjName('Solomun X Dixon'), 'Solomun');
  assert.equal(M.primaryDjName('  '), '');
  assert.equal(M.primaryDjName(null), '');
});

test('buildMoreFrom: same DJ, never the current sleeve, capped per section', () => {
  const { sameDj } = M.buildMoreFrom(set('a', 'Adriatique', 'Awakenings'), all);
  assert.deepEqual(sameDj.map(s => s.id), ['b', 'c', 'f', 'g', 'h'], 'current sleeve excluded, capped at five');
  assert.equal(sameDj.length, 5);
});

test('buildMoreFrom: festival section skips sets already listed under the DJ', () => {
  const { sameDj, sameFestival } = M.buildMoreFrom(set('a', 'Adriatique', 'Awakenings'), all);
  const djIds = new Set(sameDj.map(s => s.id));
  assert.equal(sameFestival.some(s => djIds.has(s.id)), false, 'no sleeve appears twice');
  assert.deepEqual(sameFestival.map(s => s.id), ['d', 'i', 'j'], 'every other Awakenings sleeve not already listed, in catalogue order');
});

test('buildMoreFrom: no event means no festival section at all', () => {
  const { sameDj, sameFestival } = M.buildMoreFrom(set('e', 'Âme', null), all);
  assert.deepEqual(sameFestival, []);
  assert.ok(sameDj.length >= 1, 'the DJ section still works without an event');
});

test('buildMoreFrom: an unknown DJ yields an empty DJ section instead of everything', () => {
  const { sameDj } = M.buildMoreFrom(set('z', '', 'Awakenings'), all);
  assert.deepEqual(sameDj, []);
});

test('buildMoreFrom: festival matching ignores case and surrounding whitespace', () => {
  const mixed = [set('x', 'Someone', '  awakenings '), set('y', 'Other', 'Awakenings')];
  const { sameFestival } = M.buildMoreFrom(set('y', 'Other', 'Awakenings'), mixed);
  assert.deepEqual(sameFestival.map(s => s.id), ['x']);
});

test('refile and played marks stay on the device under a WL key', () => {
  const extras = read('src/whitelabel/data/setExtras.ts');
  assert.match(extras, /'wl-set-extras-v1'/, 'own storage key');
  assert.doesNotMatch(extras, /beatmonkey_|bm_offline|bm_server/, 'never shares Crystal keys');
  assert.match(extras, /festivalOverride/, 'refile is a local override');
  assert.match(extras, /played/, 'mark-as-played is a local flag');
  assert.doesNotMatch(extras, /api\/|fetch\(/, 'the Android reference keeps these local too: no server write');
});

test('the set page exposes the reference menu, tabs and pills', () => {
  const src = read('src/whitelabel/screens/SetScreen.tsx');
  const menuSrc = read('src/whitelabel/components/RecordingMenuSheet.tsx');
  assert.match(src, /RecordingMenuSheet/, 'set page uses the shared RecordingMenuSheet');
  for (const label of [
    'Share entire set',
    'Watch on YouTube',
    'Start from beginning',
    'Artist biography',
    'Tracklist',
    'Change event',
    'Mark as played',
    'Report artist',
    'Replace tracklist',
    'Add tracklist',
    'Search again / Report tracklist',
  ]) {
    assert.match(menuSrc, new RegExp(label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), `menu must offer "${label}"`);
  }
  assert.doesNotMatch(menuSrc, /Download for offline/, 'menu must not expose a separate download row');
  assert.match(src, /More from…/);
  assert.match(src, /OverviewWaveform/, 'the wave preview is the shared booth component');
  assert.match(src, /role="tab"/, 'tabs are real, accessible tabs');
});
