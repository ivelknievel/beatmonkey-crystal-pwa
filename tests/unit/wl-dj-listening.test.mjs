import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

const js = stripTypeScriptTypes(readFileSync('src/whitelabel/lib/djListening.ts', 'utf8'));
const { addDjListen, createListenMeter, decodeDjHistory, djStorageKey } =
  await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));

test('restored positions, seeking, pauses and stalled media do not qualify as listening', () => {
  const meter = createListenMeter();
  const at = (position, now, track = 'one') => meter.sample(track, { position, now, rate: 1 });
  assert.equal(at(180, 0), 0);
  assert.equal(at(240, 1000), 0, 'a forward seek is not elapsed listening');
  for (let t = 2; t < 80; t++) assert.equal(at(240, t * 1000), 0, 'stalled position must stay still');
  meter.sample('one', null);
  assert.equal(at(260, 100000), 0, 'resume creates a fresh anchor');
  for (let t = 1; t < 30; t++) assert.equal(at(260 + t, 100000 + t * 1000), 0);
  assert.equal(at(290, 130000), 30);
  assert.equal(at(305, 145000, 'two'), 0, 'different tracks do not share qualification time');
});

test('clock gaps and seek boundaries are not credited; listening milestones continue in the same set', () => {
  const meter = createListenMeter();
  const at = (position, extra) => meter.sample('one', { position, now: extra * 1000, rate: 2 });
  at(0, 0);
  for (let n = 1; n <= 20; n++) assert.equal(at(n * 2, n), 0);
  meter.reanchor();
  at(160, 30);
  for (let n = 1; n < 10; n++) assert.equal(at(160 + n * 2, 30 + n), 0);
  assert.equal(at(180, 40), 30);
  assert.equal(at(230, 65), 0, 'do not assume playback across a suspended or hidden gap');
  for (let n = 1; n < 15; n++) assert.equal(at(230 + n * 2, 65 + n), 0);
  assert.equal(at(260, 80), 15);
});

test('history stores only listened DJs, merges name variants and ranks by time then recency', () => {
  assert.notEqual(djStorageKey('server1,alice'), djStorageKey('server1,bob'));
  assert.notEqual(djStorageKey('server1,alice'), djStorageKey('server2,alice'));
  assert.equal(addDjListen([], 'Unknown', 90, 100), null);
  assert.equal(addDjListen([], 'Fixture DJ', 29, 100), null);
  let rows = addDjListen([], 'Fixture DJ', 30, 100);
  rows = addDjListen(rows, ' fixture   dj ', 15, 180);
  rows = addDjListen(rows, 'Other DJ', 45, 200);
  assert.deepEqual(rows.map(row => [row.name, row.seconds]), [['Other DJ', 45], ['Fixture DJ', 45]]);
  assert.deepEqual(decodeDjHistory(JSON.stringify(rows)), rows);
  assert.deepEqual(decodeDjHistory('{broken'), []);
  assert.deepEqual(decodeDjHistory('[{"name":"unverified", "seconds":29,"lastAt":1},{}]'), []);
});
