import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import path from 'node:path';

// White Label booth: pure logic (HANDOFF §4.4, §5.2, §5.3; Android BoothPlayerScreen/TurntablePlatter/OverviewWaveform).
const root = process.cwd();
const read = p => readFileSync(path.join(root, p), 'utf8');
async function load(file) {
  const js = stripTypeScriptTypes(read(file), { mode: 'strip' });
  return import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));
}
const B = await load('src/whitelabel/lib/boothLogic.ts');

const TRACKS = [
  { title: 'Opening', artist: 'A', timeSec: 0 },
  { title: 'ID', artist: 'ID', timeSec: 90 },
  { title: 'Second', artist: 'B', timeSec: 180 },
  { title: 'Third', artist: 'C', timeSec: 300 },
  { title: 'Closing', artist: 'D', timeSec: 450 },
];

test('effectiveDuration: known duration wins, otherwise last track + 240 s, never < 60', () => {
  assert.equal(B.effectiveDuration(600, TRACKS), 600);
  assert.equal(B.effectiveDuration(30, TRACKS), 60);
  assert.equal(B.effectiveDuration(0, TRACKS), 690);
  assert.equal(B.effectiveDuration(NaN, []), 60);
  assert.equal(B.effectiveDuration(0, null), 60);
});

test('buildTrackSpans: ordered spans, original indices, ID flag, mix zones, invalid timestamps skipped', () => {
  const spans = B.buildTrackSpans(TRACKS, 600);
  assert.deepEqual(spans.map(s => [s.index, s.n, s.start, s.end, s.isId]), [
    [0, 1, 0, 90, false], [1, 2, 90, 180, true], [2, 3, 180, 300, false], [3, 4, 300, 450, false], [4, 5, 450, 600, false],
  ]);
  assert.equal(spans[0].mix, 0);
  assert.equal(spans[1].mix, Math.min(45, 90 * 0.45)); // 40.5
  assert.equal(spans[3].mix, 45);
  const withGap = B.buildTrackSpans([{ title: 'a', artist: '', timeSec: 0 }, { title: 'b', artist: '', timeSec: -1 }, { title: 'c', artist: '', timeSec: 200 }], 600);
  assert.deepEqual(withGap.map(s => s.n), [1, 3]);
  // Non-monotonic timestamps are clamped forward, never backwards.
  const back = B.buildTrackSpans([{ title: 'a', artist: '', timeSec: 100 }, { title: 'b', artist: '', timeSec: 50 }], 600);
  assert.deepEqual(back.map(s => s.start), [100, 100]);
  assert.deepEqual(B.buildTrackSpans([], 600), []);
  assert.deepEqual(B.buildTrackSpans(undefined, 600), []);
});

test('spanIndexAt / adjacentTrackStart stay inside the set (Android semantics)', () => {
  const spans = B.buildTrackSpans(TRACKS, 600);
  assert.equal(B.spanIndexAt(spans, 0), 0);
  assert.equal(B.spanIndexAt(spans, 179.9), 1);
  assert.equal(B.spanIndexAt(spans, 180), 2);
  assert.equal(B.spanIndexAt(spans, 599), 4);
  assert.equal(B.adjacentTrackStart(spans, 200, 1), 300);
  assert.equal(B.adjacentTrackStart(spans, 200, -1), 180, '>5 s into a track: previous restarts it');
  assert.equal(B.adjacentTrackStart(spans, 183, -1), 90, '≤5 s into a track: previous goes to the previous track');
  assert.equal(B.adjacentTrackStart(spans, 2, -1), 0);
  assert.equal(B.adjacentTrackStart(spans, 500, 1), null, 'no next after the last track (never another set)');
  assert.equal(B.adjacentTrackStart([], 300, -1), 0);
  assert.equal(B.adjacentTrackStart([], 300, 1), null);
  const late = B.buildTrackSpans([{ title: 'x', artist: 'y', timeSec: 60 }], 600);
  assert.equal(B.adjacentTrackStart(late, 10, -1), 0);
  assert.equal(B.adjacentTrackStart(late, 10, 1), 60);
});

test('mix zone and up-next', () => {
  const spans = B.buildTrackSpans(TRACKS, 600);
  assert.equal(B.isInMixZone(spans, 260), true);  // 300 − 45 = 255
  assert.equal(B.isInMixZone(spans, 250), false);
  assert.equal(B.isInMixZone(spans, 300), false);
  assert.deepEqual(B.upNext(spans, 200).span.n, 4);
  assert.equal(B.upNext(spans, 200).inSec, 55);
  assert.equal(B.upNext(spans, 260).inMix, true);
  assert.equal(B.upNext(spans, 500), null);
});

test('platter maths: tone arm 7°→29°, jog 1 rev = 30.5 s, angle wrap, groove radius', () => {
  assert.equal(B.tonearmAngle(0, 600), 7);
  assert.equal(B.tonearmAngle(600, 600), 29);
  assert.equal(B.tonearmAngle(300, 600), 18);
  assert.equal(B.tonearmAngle(9999, 600), 29);
  assert.equal(B.jogTarget(100, 360, 600), 130.5);
  assert.equal(B.jogTarget(100, -720, 600), 39);
  assert.equal(B.jogTarget(10, -720, 600), 0);
  assert.equal(B.jogTarget(590, 720, 600), 599);
  assert.equal(B.normalizeAngleDelta(350), -10);
  assert.equal(B.normalizeAngleDelta(-350), 10);
  assert.equal(B.normalizeAngleDelta(180), 180);
  assert.equal(B.grooveRadius(0, 600, 292.5, 108), 292.5);
  assert.equal(B.grooveRadius(600, 600, 292.5, 108), 108);
});

test('undo offer, seek clamp, fine scrub window and waveform mapping', () => {
  assert.equal(B.shouldOfferUndo(100, 101.9), false);
  assert.equal(B.shouldOfferUndo(100, 102), true);
  assert.equal(B.shouldOfferUndo(100, 85), true);
  assert.equal(B.clampSeek(-5, 600), 0);
  assert.equal(B.clampSeek(700, 600), 599);
  assert.equal(B.clampSeek(NaN, 600), 0);
  assert.deepEqual(B.fineScrubWindow(300, 600), [210, 390]);
  assert.deepEqual(B.fineScrubWindow(20, 600), [0, 180]);
  assert.deepEqual(B.fineScrubWindow(590, 600), [420, 600]);
  assert.deepEqual(B.fineScrubWindow(30, 100), [0, 100]);
  assert.equal(B.waveformTimeAt(50, 100, 0, 600), 300);
  assert.equal(B.waveformTimeAt(-10, 100, 0, 600), 0);
  assert.equal(B.waveformTimeAt(50, 100, 210, 390), 300);
  assert.equal(B.waveformTimeAt(10, 0, 5, 10), 5);
});

test('tracklist sheet transitions: closed → half → full', () => {
  assert.equal(B.nextSheetState('closed', 'tap'), 'half');
  assert.equal(B.nextSheetState('half', 'tap'), 'full');
  assert.equal(B.nextSheetState('full', 'tap'), 'half');
  assert.equal(B.nextSheetState('closed', 'up'), 'half');
  assert.equal(B.nextSheetState('half', 'up'), 'full');
  assert.equal(B.nextSheetState('full', 'down'), 'half');
  assert.equal(B.nextSheetState('half', 'down'), 'closed');
});

test('synthesised waveform: deterministic, bounded, breakdown dip, tolerates no tracklist', () => {
  const spans = B.buildTrackSpans(TRACKS, 600);
  const a = B.synthesizeWaveform('fx-album-01', 600, spans, 360);
  const b = B.synthesizeWaveform('fx-album-01', 600, spans, 360);
  assert.equal(a.low.length, 360);
  assert.deepEqual([...a.low], [...b.low]);
  for (const band of [a.low, a.mid, a.high]) for (const v of band) assert.ok(v >= 0 && v <= 1);
  const c = B.synthesizeWaveform('fx-album-02', 600, spans, 360);
  assert.notDeepEqual([...a.low], [...c.low]);
  const empty = B.synthesizeWaveform('x', 600, [], 10);
  assert.equal(empty.low.length, 32, 'minimum bucket count');
  assert.ok([...empty.low].some(v => v > 0));
});
