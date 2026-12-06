import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';

const src = stripTypeScriptTypes(readFileSync(new URL('../../src/utils/shareLinks.ts', import.meta.url), 'utf8'));
const mod = await import('data:text/javascript,' + encodeURIComponent(src));
const ID = 'bm_c98f981403d64718b987aa5fad9dd824';

test('listen url: one stable link with exact non-negative time', () => {
  assert.equal(mod.buildListenUrl(ID, 1050), `${mod.PUBLIC_ORIGIN}/listen/${ID}?t=1050`);
  assert.equal(mod.buildListenUrl(ID, -4), `${mod.PUBLIC_ORIGIN}/listen/${ID}?t=0`);
  assert.throws(() => mod.buildListenUrl('album-123', 5));
});

test('WL share actions never build legacy or Crystal links', () => {
  for (const f of ['src/whitelabel/components/TrackList.tsx', 'src/whitelabel/components/booth/BoothPlayer.tsx', 'src/whitelabel/screens/SetScreen.tsx', 'src/whitelabel/lib/shareRecording.ts']) {
    const code = readFileSync(new URL('../../' + f, import.meta.url), 'utf8');
    assert.doesNotMatch(code, /buildShareUrl|music\.cyberspeeze\.online|Crystal/, f);
  }
  assert.doesNotMatch(readFileSync(new URL('../../src/utils/shareLinks.ts', import.meta.url), 'utf8'), /#BeatmonkeyCrystal/);
});
