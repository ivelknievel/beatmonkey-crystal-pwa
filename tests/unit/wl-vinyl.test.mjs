import test from 'node:test';
import assert from 'node:assert/strict';
import { vinylColorIndex, VINYL_COLORS, vinylColor } from '../../src/whitelabel/lib/vinylColor.ts';
import {
  VINYL_PLATE_COUNT,
  VINYL_PLATE_IDS,
  vinylPlateIndex,
  vinylPlateId,
} from '../../src/whitelabel/lib/vinylPlate.ts';
import { createVinylPlateCache } from '../../src/whitelabel/lib/vinylPlateCache.ts';

test('UTF-8 FNV-1a vectors and palette agree with Android', () => {
  const vectors = [['a', 0], ['b', 1], ['c', 2], ['d', 3], ['fx-album-01', 3],
    ['fx-album-02', 2], ['fx-album-03', 1], ['fx-album-04', 0], ['é', 1], ['🎵', 1], ['album-123', 1]];
  for (const [id, index] of vectors) assert.equal(vinylColorIndex(id), index, id);
  assert.equal(vinylColorIndex(''), 3);
  assert.deepEqual(VINYL_COLORS, ['#711b2b', '#b88a27', '#1746a0', '#0b0b0b']);
  for (const [id, index] of vectors) assert.equal(vinylColor(id), VINYL_COLORS[index]);
});

test('15 Flow vinyl plates: deterministic UTF-8 % 15, neutral fallback, and full catalog coverage', () => {
  assert.equal(VINYL_PLATE_COUNT, 15);
  assert.equal(VINYL_PLATE_IDS.length, 15);
  assert.equal(new Set(VINYL_PLATE_IDS).size, 15);
  for (let i = 0; i < 15; i++) {
    const prefix = String(i + 1).padStart(2, '0') + '-';
    assert.ok(VINYL_PLATE_IDS[i].startsWith(prefix), `plate ${i} should start with ${prefix}`);
  }

  // Neutral fallback for empty/unknown identity
  assert.equal(vinylPlateIndex(''), null);
  assert.equal(vinylPlateId(''), null);
  assert.equal(vinylColor(''), '#0b0b0b');

  // Exact UTF-8 determinism (including multi-byte & fixture IDs)
  const sampleIds = ['a', 'b', 'c', 'd', 'fx-album-01', 'fx-album-02', 'fx-album-03', 'fx-album-04', 'é', '🎵', 'album-123'];
  for (const id of sampleIds) {
    const idx1 = vinylPlateIndex(id);
    const idx2 = vinylPlateIndex(id);
    assert.equal(idx1, idx2, `stable index for ${id}`);
    assert.ok(Number.isInteger(idx1) && idx1 >= 0 && idx1 < 15, `index in 0..14 for ${id}`);
    assert.equal(vinylPlateId(id), VINYL_PLATE_IDS[idx1]);
  }
  // Exact UTF-8 bytes matter (no trimming or case folding)
  assert.notEqual(vinylPlateIndex('fx-album-01'), vinylPlateIndex('fx-album-01 '));

  // Full 15-plate catalog coverage across a catalog of set IDs
  const seen = new Set();
  for (let i = 1; i <= 200; i++) {
    const idx = vinylPlateIndex(`set-${i}`);
    if (idx !== null) seen.add(idx);
  }
  assert.equal(seen.size, 15, 'all 15 plates must be reachable');
});

test('canvas vinyl plate image cache is bounded to 15 and guards against late onload', () => {
  const created = [];
  const cache = createVinylPlateCache(15, () => {
    const img = {
      src: '',
      complete: false,
      naturalWidth: 0,
      onload: null,
      onerror: null,
    };
    created.push(img);
    return img;
  });

  // Load 18 distinct URLs -> cache stays bounded to 15
  for (let i = 0; i < 18; i++) {
    cache.request(`plate-${i}.webp`, () => {});
  }
  assert.equal(cache.size(), 15);
  assert.equal(created.length, 18);

  // Re-requesting a cached URL does not create a duplicate Image
  cache.request('plate-17.webp', () => {});
  assert.equal(created.length, 18);

  // Late onload guard: request A, cancel A (switch to B), then A finishes late -> A must NOT paint
  const painted = [];
  const cancelA = cache.request('late-a.webp', () => painted.push('A'));
  const imgA = created[created.length - 1];
  const cancelB = cache.request('late-b.webp', () => painted.push('B'));
  const imgB = created[created.length - 1];

  // Switch away from A before A loads
  cancelA();

  // B loads first -> paints B
  imgB.complete = true;
  imgB.naturalWidth = 600;
  imgB.onload?.();
  assert.deepEqual(painted, ['B']);

  // A loads late -> must NOT paint A
  imgA.complete = true;
  imgA.naturalWidth = 600;
  imgA.onload?.();
  assert.deepEqual(painted, ['B']);

  cancelB();
});


test('out-of-order async playback keeps selected identity and its color', async () => {
  const { environment, info, album, deferred } = await import('./player-helpers.mjs');
  const a = deferred(), b = deferred();
  const { store, engine } = await environment({getAlbum: id => id === 'a' ? a.promise : b.promise});
  const pa = store.getState().loadSet(info('a'));
  assert.equal(vinylColor(store.getState().currentSet.id), '#711b2b');
  const pb = store.getState().loadSet(info('b'));
  assert.equal(vinylColor(store.getState().currentSet.id), '#b88a27');
  b.resolve(album('b')); await pb;
  assert.equal(vinylColor(store.getState().currentSet.id), '#b88a27');
  a.resolve(album('a')); await pa;
  assert.equal(store.getState().currentSet.id, 'b');
  assert.equal(engine.getCurrentAlbumId(), 'b');
  assert.equal(vinylColor(store.getState().currentSet.id), '#b88a27');
});
