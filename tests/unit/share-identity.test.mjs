import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';

const ts = createRequire(import.meta.url)('typescript');
function load(path, deps = {}) {
  const source = readFileSync(path, 'utf8');
  const code = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const context = { exports: {}, URL, Headers, Response, AbortController, setTimeout, clearTimeout,
    require: id => { if (id in deps) return deps[id]; throw Error('Unexpected import: ' + id); } };
  vm.runInNewContext(code, context, { filename: path });
  return context.exports;
}
const stable = 'bm_1234567890abcdef1234567890abcdef';

test('composer emits exactly one canonical HTTPS URL without YouTube', () => {
  const { composeShareText } = load('src/utils/shareLinks.ts');
  const text = composeShareText({ set: { id: stable, title: 'Set', youtubeUrl:'https://youtu.be/12345678901' }, seconds: 123 });
  assert.deepEqual(text.match(/https:\/\/\S+/g), [`https://music.cyberspeeze.online/go/recording/${stable}?t=123`]);
  assert.match(text, /2:03/);
});

test('resolves exact song before creating identity, rejects ambiguous albums', async () => {
  let body;
  const identity = load('src/services/shareIdentity.ts', {
    './authService': { getSessionGeneration: () => 1, authenticatedFetch: async (url, opts) => {
      assert.equal(url, '/api/share/recordings'); body = JSON.parse(opts.body);
      return new Response(JSON.stringify({ recording_id: stable }), { status: 200 });
    } },
    './subsonic': {
      getSong: async id => { if (id === 'track') return {song:{id:'track'}}; throw Object.assign(Error('not song'), {code:70}); },
      getAlbum: async id => ({album:{song: id === 'multi' ? [{id:'a'},{id:'b'}] : [{id:'single'}]}}),
    },
  });
  assert.equal(await identity.recordingForShare({id:'album', songId:'track'}), stable);
  assert.equal(body.kind, 'song'); assert.equal(body.id, 'track');
  assert.equal(await identity.recordingForShare({id:'album'}), stable);
  assert.equal(body.id, 'single');
  await assert.rejects(() => identity.recordingForShare({id:'multi'}));
});

test('resolver refuses unauthenticated failures and malformed responses', async () => {
  let status = 401;
  const identity = load('src/services/shareIdentity.ts', {
    './authService': { getSessionGeneration: () => 1, authenticatedFetch: async () => new Response(JSON.stringify({song_id:'song-a'}), {status}) },
    './subsonic': {},
  });
  await assert.rejects(() => identity.resolveRecording(stable));
  status = 200;
  assert.equal(await identity.resolveRecording(stable), 'song-a');
  await assert.rejects(() => identity.resolveRecording('bad'));
});


test('unauthorized song never falls back to an accessible album with the same id', async () => {
  let createCalls = 0;
  const identity = load('src/services/shareIdentity.ts', {
    './authService': { getSessionGeneration: () => 1, authenticatedFetch: async () => { createCalls++; return new Response('{}'); } },
    './subsonic': {
      getSong: async () => { throw Object.assign(new Error('denied'), {code:50}); },
      getAlbum: async () => ({album:{song:[{id:'wrong-song'}]}}),
    },
  });
  await assert.rejects(() => identity.recordingForShare({id:'denied-song'}));
  assert.equal(createCalls, 0);
});


test('account switch while checking song prevents creation under the next account', async () => {
  let generation = 1, release, creates = 0;
  const pending = new Promise(resolve => { release = resolve; });
  const identity = load('src/services/shareIdentity.ts', {
    './authService': { getSessionGeneration: () => generation, authenticatedFetch: async () => { creates++; return new Response(JSON.stringify({recording_id:stable})); } },
    './subsonic': { getSong: async () => pending },
  });
  const share = identity.recordingForShare({id:'song'});
  generation++;
  release({song:{id:'song'}});
  await assert.rejects(share);
  assert.equal(creates, 0);
});
