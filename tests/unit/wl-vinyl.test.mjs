import test from 'node:test';
import assert from 'node:assert/strict';
import { vinylColorIndex, VINYL_COLORS, vinylColor } from '../../src/whitelabel/lib/vinylColor.ts';

test('UTF-8 FNV-1a vectors and palette agree with Android', () => {
  const vectors = [['a', 0], ['b', 1], ['c', 2], ['d', 3], ['fx-album-01', 3],
    ['fx-album-02', 2], ['fx-album-03', 1], ['fx-album-04', 0], ['é', 1], ['🎵', 1], ['album-123', 1]];
  for (const [id, index] of vectors) assert.equal(vinylColorIndex(id), index, id);
  assert.equal(vinylColorIndex(''), 3);
  assert.deepEqual(VINYL_COLORS, ['#711b2b', '#b88a27', '#1746a0', '#0b0b0b']);
  for (const [id, index] of vectors) assert.equal(vinylColor(id), VINYL_COLORS[index]);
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
