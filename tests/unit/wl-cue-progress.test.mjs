import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import path from 'node:path';

const root = process.cwd();
const read = p => readFileSync(path.join(root, p), 'utf8');
async function load(file) {
  const js = stripTypeScriptTypes(read(file), { mode: 'strip' });
  return import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));
}

const L = await load('src/whitelabel/lib/wlLogic.ts');
const B = await load('src/whitelabel/lib/boothLogic.ts');

const SET_TRACKS = [
  { title: 'Opening Groove', artist: 'Artist A', timeSec: 0 },
  { title: 'ID', artist: 'ID', timeSec: 3900 }, // 1:05:00
  { title: 'Go Go Go', artist: 'Space 92 & Marie Vaunt', timeSec: 4094 }, // 1:08:14
  { title: 'ID', artist: 'ID', timeSec: 4288 }, // 1:11:28
  { title: 'Closing Track', artist: 'Artist D', timeSec: 4380 }, // 1:13:00
];

test('Space 92 & Marie Vaunt – Go Go Go (1:08:14–1:11:28, midpoint 1:09:51)', () => {
  // 1:08:14 = 4094 s, 1:11:28 = 4288 s, midpoint 1:09:51 = 4191 s (span = 194 s)
  assert.deepEqual(L.resolveTrackCueWindow(SET_TRACKS, 2, 4500), { start: 4094, end: 4288 });
  assert.equal(L.resolveTrackCueProgress(SET_TRACKS, 2, 4094, 4500), 0);
  assert.equal(L.resolveTrackCueProgress(SET_TRACKS, 2, 4191, 4500), 0.5);
  assert.equal(L.resolveTrackCueProgress(SET_TRACKS, 2, 4288, 4500), 1);
  assert.equal(L.resolveTrackCueProgress(SET_TRACKS, 2, 4094 + 48.5, 4500), 0.25);
  assert.equal(L.resolveTrackCueProgress(SET_TRACKS, 2, 4094 + 145.5, 4500), 0.75);
});

test('uses next strictly later cue from full list even with intervening non-ID', () => {
  // Track 1 (ID at 1:05:00 = 3900) is followed by a non-ID (Go Go Go at 1:08:14 = 4094),
  // before the next ID at 1:11:28 (4288). Progress must use 4094, not 4288.
  assert.deepEqual(L.resolveTrackCueWindow(SET_TRACKS, 1, 4500), { start: 3900, end: 4094 });
  assert.equal(L.resolveTrackCueProgress(SET_TRACKS, 1, 3997, 4500), 0.5);
});

test('duplicate timestamps skip identical cues to find next strictly later cue', () => {
  const dupes = [
    { title: 'Intro', artist: 'A', timeSec: 0 },
    { title: 'Go Go Go (Part 1)', artist: 'Space 92', timeSec: 4094 },
    { title: 'Go Go Go (Part 2)', artist: 'Marie Vaunt', timeSec: 4094 },
    { title: 'Next', artist: 'B', timeSec: 4288 },
  ];
  assert.deepEqual(L.resolveTrackCueWindow(dupes, 1, 4500), { start: 4094, end: 4288 });
  assert.deepEqual(L.resolveTrackCueWindow(dupes, 2, 4500), { start: 4094, end: 4288 });
  assert.equal(L.resolveTrackCueProgress(dupes, 1, 4191, 4500), 0.5);
  assert.equal(L.resolveTrackCueProgress(dupes, 2, 4191, 4500), 0.5);

  // Duplicate timestamps at the very end fall back to setDuration.
  const endDupes = [
    { title: 'Intro', artist: 'A', timeSec: 0 },
    { title: 'Outro A', artist: 'B', timeSec: 450 },
    { title: 'Outro B', artist: 'C', timeSec: 450 },
  ];
  assert.deepEqual(L.resolveTrackCueWindow(endDupes, 1, 600), { start: 450, end: 600 });
  assert.deepEqual(L.resolveTrackCueWindow(endDupes, 2, 600), { start: 450, end: 600 });
  assert.equal(L.resolveTrackCueProgress(endDupes, 2, 525, 600), 0.5);
});

test('last track uses set duration and clamps to [0, 1]', () => {
  assert.deepEqual(L.resolveTrackCueWindow(SET_TRACKS, 4, 4500), { start: 4380, end: 4500 });
  assert.equal(L.resolveTrackCueProgress(SET_TRACKS, 4, 4380, 4500), 0);
  assert.equal(L.resolveTrackCueProgress(SET_TRACKS, 4, 4440, 4500), 0.5);
  assert.equal(L.resolveTrackCueProgress(SET_TRACKS, 4, 4500, 4500), 1);
  assert.equal(L.resolveTrackCueProgress(SET_TRACKS, 4, 4600, 4500), 1);
  assert.equal(L.resolveTrackCueProgress(SET_TRACKS, 4, 4300, 4500), 0);
});

test('handles unknown duration, invalid cues, and out-of-range indices safely', () => {
  // Last track with unknown or too-short set duration -> null / 0 (never NaN or invented span).
  assert.equal(L.resolveTrackCueWindow(SET_TRACKS, 4, 0), null);
  assert.equal(L.resolveTrackCueWindow(SET_TRACKS, 4, undefined), null);
  assert.equal(L.resolveTrackCueWindow(SET_TRACKS, 4, NaN), null);
  assert.equal(L.resolveTrackCueWindow(SET_TRACKS, 4, Infinity), null);
  assert.equal(L.resolveTrackCueWindow(SET_TRACKS, 4, 4380), null);
  assert.equal(L.resolveTrackCueWindow(SET_TRACKS, 4, 4000), null);
  assert.equal(L.resolveTrackCueProgress(SET_TRACKS, 4, 4440, 0), 0);
  assert.equal(L.resolveTrackCueProgress(SET_TRACKS, 4, 4440, undefined), 0);
  assert.equal(L.resolveTrackCueProgress(SET_TRACKS, 4, 4440, NaN), 0);

  // Invalid list / index / position.
  assert.equal(L.resolveTrackCueProgress(null, 0, 10, 600), 0);
  assert.equal(L.resolveTrackCueProgress(undefined, 0, 10, 600), 0);
  assert.equal(L.resolveTrackCueProgress([], 0, 10, 600), 0);
  assert.equal(L.resolveTrackCueProgress(SET_TRACKS, -1, 4191, 4500), 0);
  assert.equal(L.resolveTrackCueProgress(SET_TRACKS, 99, 4191, 4500), 0);
  assert.equal(L.resolveTrackCueProgress(SET_TRACKS, 1.5, 4191, 4500), 0);
  assert.equal(L.resolveTrackCueProgress(SET_TRACKS, 2, NaN, 4500), 0);
  assert.equal(L.resolveTrackCueProgress(SET_TRACKS, 2, Infinity, 4500), 0);

  // Invalid cue timestamps are ignored when finding the next strictly later cue.
  const sparse = [
    { title: 'Start', artist: 'A', timeSec: 100 },
    { title: 'Missing', artist: 'B', timeSec: NaN },
    { title: 'Negative', artist: 'C', timeSec: -5 },
    { title: 'Next', artist: 'D', timeSec: 300 },
  ];
  assert.deepEqual(L.resolveTrackCueWindow(sparse, 0, 600), { start: 100, end: 300 });
  assert.equal(L.resolveTrackCueProgress(sparse, 0, 200, 600), 0.5);
  assert.equal(L.resolveTrackCueWindow(sparse, 1, 600), null);
  assert.equal(L.resolveTrackCueProgress(sparse, 1, 200, 600), 0);
});

test('unsorted cues still select the smallest strictly later valid cue', () => {
  const unsorted = [
    { title: 'First', artist: 'A', timeSec: 0 },
    { title: 'Later', artist: 'C', timeSec: 300 },
    { title: 'Middle', artist: 'B', timeSec: 100 },
  ];
  assert.deepEqual(L.resolveTrackCueWindow(unsorted, 0, 600), { start: 0, end: 100 });
  assert.deepEqual(L.resolveTrackCueWindow(unsorted, 2, 600), { start: 100, end: 300 });
  assert.deepEqual(L.resolveTrackCueWindow(unsorted, 1, 600), { start: 300, end: 600 });
});

test('Booth wires rawDuration to cue progress while keeping effectiveDuration for waveform', () => {
  const rawDuration = 0;
  const syntheticDuration = B.effectiveDuration(rawDuration, SET_TRACKS);
  // effectiveDuration fabricates last + 240 s for the waveform timeline when duration is unknown.
  assert.equal(syntheticDuration, 4380 + 240);
  // Passing syntheticDuration to cue progress would invent 60 / 240 = 0.25 at 4440 s;
  // passing rawDuration (0) must safely return 0 on the last track while non-last tracks still work.
  assert.equal(L.resolveTrackCueProgress(SET_TRACKS, 4, 4440, syntheticDuration), 0.25);
  assert.equal(L.resolveTrackCueProgress(SET_TRACKS, 4, 4440, rawDuration), 0);
  assert.equal(L.resolveTrackCueProgress(SET_TRACKS, 2, 4191, rawDuration), 0.5);

  const boothPlayerSrc = read('src/whitelabel/components/booth/BoothPlayer.tsx');
  const sheetTag = boothPlayerSrc.match(/<BoothTracklistSheet[\s\S]*?\/>/)?.[0] ?? '';
  assert.match(sheetTag, /\bduration=\{duration\}/, 'BoothPlayer keeps effective duration for waveform');
  assert.match(sheetTag, /\brawDuration=\{rawDuration\}/, 'BoothPlayer passes rawDuration separately for cue progress');

  const sheetSrc = read('src/whitelabel/components/booth/BoothTracklistSheet.tsx');
  assert.match(sheetSrc, /<OverviewWaveform[^>]*\bduration=\{duration\}/, 'OverviewWaveform keeps effective duration');
  assert.match(
    sheetSrc,
    /currentProgress=\{resolveTrackCueProgress\(tracks,\s*currentIndex,\s*pos,\s*rawDuration\)\}/,
    'BoothTracklistSheet passes rawDuration (not synthetic duration) to resolveTrackCueProgress',
  );
});
