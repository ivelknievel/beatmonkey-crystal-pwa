import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';

const ts = createRequire(import.meta.url)('typescript');
function loadService(authenticatedFetch) {
  const source = readFileSync(new URL('../../src/services/youtubeDownloads.ts', import.meta.url), 'utf8');
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const context = { exports: {}, URL, require: () => ({ authenticatedFetch }) };
  vm.runInNewContext(js, context);
  return context.exports;
}

for (const [name, status, run, message] of [
  ['submit', 202, m => m.submitYoutubeJob('https://youtu.be/dQw4w9WgXcQ'), 'Fout bij indienen van download'],
  ['list', 200, m => m.listYoutubeJobs(), 'Fout bij ophalen van downloads'],
  ['get', 200, m => m.getYoutubeJob('job'), 'Fout bij ophalen van download'],
]) {
  test(`${name} rejects malformed JSON without exposing response content`, async () => {
    const secret = 'SyntheticMalformedSecret-Authorization-Bearer-private-token';
    const service = loadService(async () => new Response(secret, { status }));
    await assert.rejects(run(service), error => {
      assert.equal(error.message, message);
      assert.ok(!String(error.stack).includes(secret));
      return true;
    });
  });
}

test('normalization only retains valid bounded UTC timestamps', () => {
  const { normalizeJob } = loadService(async () => { throw Error('unexpected fetch'); });
  const job = created_at => normalizeJob({ id: 'job', status: 'pending', created_at });
  for (const invalid of ['SyntheticMalformedSecret', '2026-02-30T12:00:00Z', '2026-13-01T00:00:00Z', '2026-01-01T25:00:00Z', '2026-01-01T00:00:00Zsecret', '2026-01-01T00:00:00.' + '1'.repeat(5000) + 'Z', 123456, { secret: 'SyntheticMalformedSecret' }, null]) {
    assert.equal(job(invalid).created_at, undefined, `unsafe timestamp type/value ${typeof invalid}`);
  }
  assert.equal(job('2026-11-24T12:00:00Z').created_at, '2026-11-24T12:00:00.000Z');
  assert.equal(job('2024-02-29T12:34:56.789Z').created_at, '2024-02-29T12:34:56.789Z');
  // The checked-in queue returns epoch seconds, not ISO strings.
  assert.equal(job(1767225600).created_at, '2026-01-01T00:00:00.000Z');
  for (const invalid of [Infinity, NaN, -1, 4102444801, 1e100]) assert.equal(job(invalid).created_at, undefined);
});
