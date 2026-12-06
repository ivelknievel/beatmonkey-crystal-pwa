import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import ts from 'typescript';

async function moduleSource(file) {
  const code = ts.transpileModule(await fs.readFile(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exports = {};
  new Function('require', 'exports', code)(id => { throw Error(`Unexpected import ${id}`); }, exports);
  return exports;
}
const id = 'bm_1234567890abcdef1234567890abcdef';
const base = `https://music.cyberspeeze.online/go/recording/${id}`;

test('one canonical link: cue, hours and time normalization', async () => {
  const { composeShareText } = await moduleSource('src/utils/shareLinks.ts');
  const text = composeShareText({ set: { id, title:'Set', youtubeUrl:'https://youtu.be/yClxCRg6b-8' }, seconds:3661.9, cue:{artist:'Artist', title:'Track'} });
  assert.equal(text, `🎵 Om 1:01:01 in Set\nArtist - Track\n\n${base}?t=3661\n\n#BeatmonkeyCrystal`);
  for (const invalid of [-1, NaN, Infinity, undefined]) {
    assert.match(composeShareText({ set:{id,title:'Set'}, seconds:invalid }), /\?t=0/);
  }
  assert.throws(() => composeShareText({set:{id:'album',title:'Set'}}));
});

test('positional and object inputs match and missing cue is omitted', async () => {
  const { composeShareText } = await moduleSource('src/utils/shareLinks.ts');
  const set = { id, title:'Set' };
  assert.equal(composeShareText(set, 45, {title:'Cue'}), composeShareText({set,seconds:45,cue:{title:'Cue'}}));
  assert.equal(composeShareText({set,seconds:45}), `🎵 Om 0:45 in Set\n\n${base}?t=45\n\n#BeatmonkeyCrystal`);
});

test('native share, clipboard fallback, duplicate URL and cancellation', async () => {
  const { shareLink } = await moduleSource('src/utils/shareLinks.ts');
  let payload;
  assert.equal(await shareLink({text:`Set ${base}`,url:base}, {share:async value => {payload=value;}}), 'shared');
  assert.equal(payload.url, undefined);
  let copied;
  assert.equal(await shareLink({text:'Set',url:base}, {clipboard:{writeText:async text => {copied=text;}}}), 'copied');
  assert.equal(copied, `Set\n\n${base}`);
  assert.equal(await shareLink({text:'Set'}, {share:async()=>{throw Object.assign(Error(),{name:'AbortError'});}}), 'cancelled');
  await assert.rejects(shareLink({text:'Set'}, {share:async()=>{throw Error('denied');}}));
});

test('old incoming URL helpers remain intact; YouTube validator rejects spoofed sources', async () => {
  const { buildIosShareUrl, buildAndroidShareUrl, extractYouTubeVideoId } = await moduleSource('src/utils/shareLinks.ts');
  assert.equal(buildIosShareUrl({id:'album'},42), 'https://music.cyberspeeze.online/app/set/album?t=42');
  assert.equal(buildAndroidShareUrl({id:'album'},42), 'https://music.cyberspeeze.online/go/set/album?t=42');
  assert.equal(extractYouTubeVideoId('https://youtu.be/yClxCRg6b-8'), 'yClxCRg6b-8');
  assert.equal(extractYouTubeVideoId('https://youtube.com.evil.test/watch?v=yClxCRg6b-8'), null);
});

test('both player and tracklist resolve identity before sharing', async () => {
  for (const path of ['src/components/Player/FullscreenPlayerOverlay.tsx','src/components/Player/TracklistSection.tsx']) {
    const source = await fs.readFile(path,'utf8');
    assert.match(source, /await recordingForShare/);
    assert.match(source, /composeShareText/);
    assert.match(source, /shareLink\(/);
  }
});
