import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { stripTypeScriptTypes } from 'node:module';

const root = process.cwd();
let serial = 0;

async function loadPureTs(relPath) {
  const raw = readFileSync(path.join(root, relPath), 'utf8');
  const js = stripTypeScriptTypes(raw, { mode: 'strip' });
  return import('data:text/javascript;base64,' + Buffer.from(js + `\n// ${++serial}`).toString('base64'));
}

async function loadAudioEngine(deps) {
  const raw = readFileSync(path.join(root, 'src/engine/AudioEngine.ts'), 'utf8');
  const body = stripTypeScriptTypes(raw, { mode: 'strip' })
    .replace(/^import\s+[\s\S]*?from\s+['"][^'"]+['"];?\s*/gm, '');
  const id = ++serial;
  globalThis.__castEngineFixtures ??= {};
  globalThis.__castEngineFixtures[id] = deps;
  return import(
    'data:text/javascript;base64,' +
    Buffer.from(`const {${Object.keys(deps).join(',')}} = globalThis.__castEngineFixtures[${id}];\n${body}\n// ${id}`).toString('base64')
  );
}

const wlCast = await loadPureTs('src/whitelabel/lib/wlCast.ts');

test('canCast() returns false when HTMLMediaElement is absent or lacks remote, and true when remote exists', async () => {
  const { canCast } = await loadAudioEngine({
    getStreamUrl: id => `https://fixture.invalid/stream/${id}`,
    getCoverUrl: id => id,
    savePlayQueue: async () => true,
  });

  const prev = globalThis.HTMLMediaElement;
  try {
    delete globalThis.HTMLMediaElement;
    assert.equal(canCast(), false);

    globalThis.HTMLMediaElement = class FakeMediaNoRemote {};
    assert.equal(canCast(), false);

    class FakeMediaWithRemote {}
    Object.defineProperty(FakeMediaWithRemote.prototype, 'remote', {
      configurable: true,
      get() { return {}; },
    });
    globalThis.HTMLMediaElement = FakeMediaWithRemote;
    assert.equal(canCast(), true);
  } finally {
    if (prev === undefined) delete globalThis.HTMLMediaElement;
    else globalThis.HTMLMediaElement = prev;
  }
});

test('wlCast.resolveCastAction returns hide without remote support, disabled when busy/missing song, cast when ready', () => {
  assert.equal(wlCast.canCastLabel(), 'Cast to a TV');
  assert.equal(wlCast.resolveCastAction({ remoteSupported: false, songId: 'song-1' }), 'hide');
  assert.equal(wlCast.resolveCastAction({ remoteSupported: false, songId: null }), 'hide');
  assert.equal(wlCast.resolveCastAction({ remoteSupported: true, songId: null }), 'disabled');
  assert.equal(wlCast.resolveCastAction({ remoteSupported: true, songId: 'song-1', busy: true }), 'disabled');
  assert.equal(wlCast.resolveCastAction({ remoteSupported: true, songId: 'song-1', busy: false }), 'cast');
});

test('wlCast.mapCastError maps NotAllowedError, NotFoundError, and network failures without leaking raw exception text', () => {
  const notFound = Object.assign(new Error('raw internal no-device detail'), { name: 'NotFoundError' });
  const notAllowed = Object.assign(new Error('raw internal user-denied detail'), { name: 'NotAllowedError' });
  const networkErr = new TypeError('Failed to fetch https://go.beatmonkey.online/api/cast/stream?t=secret');

  assert.equal(wlCast.mapCastError(notFound, 'prompt'), 'Geen cast-apparaat gevonden');
  assert.equal(wlCast.mapCastError(notAllowed, 'prompt'), 'Casten geannuleerd');
  assert.equal(wlCast.mapCastError(networkErr, 'prompt'), 'Casten lukt nu niet');
  assert.equal(wlCast.mapCastError(networkErr, 'token'), 'Casten lukt nu niet');
  assert.equal(wlCast.mapCastError(notFound, 'token'), 'Casten lukt nu niet');

  for (const err of [notFound, notAllowed, networkErr]) {
    const msg = wlCast.mapCastError(err, 'prompt');
    assert.doesNotMatch(msg, /raw internal|Failed to fetch|secret/i);
  }
});

test('AudioEngine.castCurrent swaps src without changing currentSongId, restores on remote disconnect, and endCastMode is idempotent', async () => {
  const prevAudio = globalThis.Audio;
  const prevWindow = globalThis.window;
  const prevStorage = globalThis.localStorage;
  const stored = new Map();
  globalThis.localStorage = {
    getItem: k => stored.get(k) ?? null,
    setItem: (k, v) => stored.set(k, String(v)),
    removeItem: k => stored.delete(k),
  };
  globalThis.window = { addEventListener() {}, removeEventListener() {} };

  class FakeRemote extends EventTarget {
    state = 'disconnected';
    prompt() { return Promise.resolve(); }
  }

  class FakeCastAudio extends EventTarget {
    src = '';
    currentTime = 0;
    duration = 1200;
    readyState = 1;
    paused = true;
    playbackRate = 1;
    remote = new FakeRemote();
    load() {
      this.readyState = 1;
      queueMicrotask(() => this.dispatchEvent(new Event('loadedmetadata')));
    }
    play() {
      this.paused = false;
      this.dispatchEvent(new Event('play'));
      return Promise.resolve();
    }
    pause() {
      this.paused = true;
      this.dispatchEvent(new Event('pause'));
    }
    removeAttribute(name) {
      if (name === 'src') this.src = '';
    }
  }

  globalThis.Audio = FakeCastAudio;
  const emitted = [];
  const savedCalls = [];

  try {
    const { AudioEngine } = await loadAudioEngine({
      getStreamUrl: id => `https://fixture.invalid/stream/${id}`,
      getCoverUrl: id => id,
      savePlayQueue: async (...args) => { savedCalls.push(args); return true; },
    });

    AudioEngine.init();
    const unsub = AudioEngine.onStateChange(s => emitted.push(s));
    await AudioEngine.loadSet('song-42', 120, { id: 'album-42', title: 'Test Set', duration: 1200 }, true);
    const media = AudioEngine.getAudioElement();
    media.currentTime = 185;
    emitted.length = 0;

    const signedUrl = 'https://go.beatmonkey.online/api/cast/stream?t=super-secret-token';
    await AudioEngine.castCurrent(signedUrl);

    assert.equal(media.src, signedUrl);
    assert.equal(media.currentTime, 185);
    assert.equal(media.paused, false);
    assert.equal(AudioEngine.getCurrentSongId(), 'song-42');
    assert.equal(emitted.some(e => 'currentSongId' in e || 'currentSetId' in e), false);
    assert.equal(stored.size, 0);

    // Position saving still keys on original songId, never the signed URL.
    await AudioEngine.savePlaybackPosition();
    assert.equal(savedCalls.at(-1)?.[0], 'song-42');

    // Simulate playback advancing on TV, then remote disconnect.
    media.currentTime = 240;
    media.remote.state = 'connected';
    media.remote.dispatchEvent(new Event('statechange'));
    assert.equal(media.src, signedUrl);

    media.remote.state = 'disconnected';
    media.remote.dispatchEvent(new Event('statechange'));
    await new Promise(r => setTimeout(r, 20));

    assert.equal(media.src, 'https://fixture.invalid/stream/song-42');
    assert.equal(media.currentTime, 240);
    assert.equal(media.paused, false);

    // endCastMode is safe and idempotent when no cast mode is active.
    await AudioEngine.endCastMode();
    assert.equal(media.src, 'https://fixture.invalid/stream/song-42');

    unsub();
    AudioEngine.destroy();
  } finally {
    globalThis.Audio = prevAudio;
    globalThis.window = prevWindow;
    globalThis.localStorage = prevStorage;
  }
});
