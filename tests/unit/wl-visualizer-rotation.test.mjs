import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

const js = stripTypeScriptTypes(readFileSync('src/whitelabel/lib/visualizerRotation.ts', 'utf8'));
const { bassEnergy, createPresetRotation, parseRotationSeconds } =
  await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));

test('only bass bins count and unsupported saved intervals stay off', () => {
  const values = Float32Array.from([-2, -2, -40, -20, -35, -Infinity, -10]);
  assert.ok(Math.abs(bassEnergy(values, 30) - 0.1) < 1e-6);
  assert.equal(parseRotationSeconds('30'), 30);
  assert.equal(parseRotationSeconds('25'), 0);
});

test('rotation waits for the first bass onset after the interval', () => {
  const rotation = createPresetRotation();
  for (let t = 0; t <= 15120; t += 40) {
    assert.equal(rotation.sample(t, t % 1000 === 400 ? 0.1 : 0.01, 15), null);
  }
  assert.equal(rotation.sample(15160, 0.12, 15), 'beat');
});

test('steady audio switches after a short fallback; suspension and reset do not advance time', () => {
  const rotation = createPresetRotation();
  for (let t = 0; t <= 10000; t += 40) assert.equal(rotation.sample(t, 0.015, 15), null);
  rotation.suspend();
  for (let t = 60000; t < 70000; t += 40) assert.equal(rotation.sample(t, 0.015, 15), null);
  assert.equal(rotation.sample(70000, 0.015, 15), 'interval');
  rotation.reset();
  assert.equal(rotation.sample(70100, 0.1, 0), null);
  assert.equal(rotation.sample(71100, 0.1, 15), null);
});
