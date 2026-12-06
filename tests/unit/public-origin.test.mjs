import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';

const ts = createRequire(import.meta.url)('typescript');
const stable = 'bm_1234567890abcdef1234567890abcdef';

function loadShareLinks(globals = {}) {
  const source = readFileSync('src/utils/shareLinks.ts', 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const context = { exports: {}, URL, ...globals, require: id => { throw Error('Unexpected import: ' + id); } };
  vm.runInNewContext(code, context, { filename: 'shareLinks.ts' });
  return context.exports;
}

test('share links default to the production origin', () => {
  assert.equal(loadShareLinks().buildShareUrl({ id: stable }, 42), `https://music.cyberspeeze.online/listen/${stable}?t=42`);
});

test('an empty build-time origin falls back to production', () => {
  assert.equal(loadShareLinks({ __BM_PUBLIC_ORIGIN__: '' }).buildShareUrl({ id: stable }, 1), `https://music.cyberspeeze.online/listen/${stable}?t=1`);
});

test('a test build uses its own origin, without a trailing slash', () => {
  const { buildShareUrl } = loadShareLinks({ __BM_PUBLIC_ORIGIN__: 'https://go.beatmonkey.online/' });
  assert.equal(buildShareUrl({ id: stable }, 1050), `https://go.beatmonkey.online/listen/${stable}?t=1050`);
});
