import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildArtistFixBody,
  buildFavouriteMomentBody,
  buildManualMapUrl,
  buildReportBody,
  isValidHttpUrl,
  parseArtistGate,
  youtubeMomentUrl,
  youtubeSearchUrl,
} from '../../src/whitelabel/lib/wlPayloads.mjs';

test('parseArtistGate: accepts 409 artist_unverified gate payload', () => {
  const gate = parseArtistGate(409, {
    detail: {
      code: 'artist_unverified',
      artist_check: {
        status: 'unverified',
        reason: 'Artist does not match known DJ',
        stored_artist: 'Various Artists',
        effective_artist: 'Various Artists',
        suggested: 'Adam Beyer',
        candidates: ['Adam Beyer', 'Bart Skils'],
        ambiguous: false,
      },
    },
  });
  assert.deepEqual(gate, {
    status: 'unverified',
    reason: 'Artist does not match known DJ',
    stored_artist: 'Various Artists',
    effective_artist: 'Various Artists',
    suggested: 'Adam Beyer',
    candidates: ['Adam Beyer', 'Bart Skils'],
    ambiguous: false,
  });
});

test('parseArtistGate: accepts 409 with direct detail.artist_check', () => {
  const gate = parseArtistGate(409, {
    detail: {
      artist_check: {
        status: 'ambiguous',
        reason: 'Multiple artists found',
        stored_artist: 'Unknown DJ',
        effective_artist: 'Unknown DJ',
        suggested: null,
        candidates: ['Charlotte de Witte', 'Amelie Lens'],
        ambiguous: true,
      },
    },
  });
  assert.deepEqual(gate, {
    status: 'ambiguous',
    reason: 'Multiple artists found',
    stored_artist: 'Unknown DJ',
    effective_artist: 'Unknown DJ',
    suggested: null,
    candidates: ['Charlotte de Witte', 'Amelie Lens'],
    ambiguous: true,
  });
});

test('parseArtistGate: rejects non-409 and non-gate bodies', () => {
  const validBody = {
    detail: {
      code: 'artist_unverified',
      artist_check: { status: 'unverified', stored_artist: 'X', suggested: 'Y' },
    },
  };
  assert.equal(parseArtistGate(200, validBody), null);
  assert.equal(parseArtistGate(400, validBody), null);
  assert.equal(parseArtistGate(500, validBody), null);
  assert.equal(parseArtistGate(409, null), null);
  assert.equal(parseArtistGate(409, []), null);
  assert.equal(parseArtistGate(409, { detail: 'Conflict' }), null);
  assert.equal(parseArtistGate(409, { detail: { code: 'already_exists' } }), null);
  assert.equal(
    parseArtistGate(409, { detail: { code: 'other_error', artist_check: { suggested: 'Y' } } }),
    null,
  );
});

test('buildReportBody and buildArtistFixBody: produce exact Core API payloads', () => {
  assert.deepEqual(
    buildReportBody({
      id: 'alb-42',
      artist: 'Joris Voorn',
      title: 'Awakenings Festival 2026',
    }),
    {
      album_id: 'alb-42',
      artist: 'Joris Voorn',
      title: 'Awakenings Festival 2026',
      album: 'Awakenings Festival 2026',
    },
  );

  assert.deepEqual(buildArtistFixBody(' alb-42 ', ' Adam Beyer '), {
    album_id: 'alb-42',
    artist: 'Adam Beyer',
  });
});

test('buildManualMapUrl and isValidHttpUrl: encode params and accept 1001.tl shortlinks', () => {
  const rel = buildManualMapUrl(
    { artist: 'Walker & Royce', title: 'Live @ EDC 2026' },
    'https://1001.tl/1a2b3c',
  );
  assert.equal(
    rel,
    '/api/tracklist/manual-map?albumName=Live+%40+EDC+2026&artist=Walker+%26+Royce&tracklistUrl=https%3A%2F%2F1001.tl%2F1a2b3c',
  );

  const abs = buildManualMapUrl(
    { artist: 'Tinlicker', title: 'EDC Las Vegas' },
    'https://www.1001tracklists.com/tracklist/abc/set.html',
    'https://music.cyberspeeze.online/',
  );
  assert.ok(abs.startsWith('https://music.cyberspeeze.online/api/tracklist/manual-map?'));
  const parsed = new URL(abs);
  assert.equal(parsed.searchParams.get('albumName'), 'EDC Las Vegas');
  assert.equal(parsed.searchParams.get('artist'), 'Tinlicker');
  assert.equal(parsed.searchParams.get('tracklistUrl'), 'https://www.1001tracklists.com/tracklist/abc/set.html');

  assert.equal(isValidHttpUrl('https://1001.tl/xyz123'), true);
  assert.equal(isValidHttpUrl('http://www.1001tracklists.com/tracklist/123'), true);
  assert.equal(isValidHttpUrl('javascript:alert(1)'), false);
  assert.equal(isValidHttpUrl('not-a-url'), false);
  assert.equal(isValidHttpUrl('   '), false);
});

test('youtubeMomentUrl: preserves existing query, handles empty url, rounds seconds down', () => {
  assert.equal(
    youtubeMomentUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PL123', 125.9),
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PL123&t=125s',
  );
  assert.equal(
    youtubeMomentUrl('https://youtu.be/dQw4w9WgXcQ', 42.4),
    'https://youtu.be/dQw4w9WgXcQ?t=42s',
  );
  assert.equal(
    youtubeMomentUrl('https://www.youtube.com/watch?v=abc&t=10s', 90.7),
    'https://www.youtube.com/watch?v=abc&t=90s',
  );
  assert.equal(
    youtubeMomentUrl('https://www.youtube.com/watch?v=abc', -15),
    'https://www.youtube.com/watch?v=abc&t=0s',
  );
  assert.equal(
    youtubeMomentUrl('https://www.youtube.com/watch?v=abc', Number.NaN),
    'https://www.youtube.com/watch?v=abc&t=0s',
  );
  assert.equal(youtubeMomentUrl('', 30), '');
  assert.equal(youtubeMomentUrl('   ', 30), '');
  assert.equal(youtubeMomentUrl('javascript:alert(1)', 30), '');
  assert.equal(
    youtubeSearchUrl('Adam Beyer Awakenings 2025'),
    'https://www.youtube.com/results?search_query=Adam%20Beyer%20Awakenings%202025',
  );
});

test('buildFavouriteMomentBody: enforces exact favourite payload shape', () => {
  const withoutRemix = buildFavouriteMomentBody({
    set_id: 'set-9',
    start_seconds: 185.8,
    artist: 'Bart Skils',
    title: 'Your Mind',
    display_time: '3:05',
    set_title: 'Loveland Festival 2026',
    dj_name: 'Bart Skils',
  });
  assert.deepEqual(withoutRemix, {
    set_id: 'set-9',
    start_seconds: 185,
    artist: 'Bart Skils',
    title: 'Your Mind',
    display_time: '3:05',
    set_title: 'Loveland Festival 2026',
    dj_name: 'Bart Skils',
  });
  assert.equal('remix' in withoutRemix, false);

  const withRemix = buildFavouriteMomentBody({
    set_id: 'set-9',
    start_seconds: 3600.2,
    artist: 'CamelPhat',
    title: 'Cola',
    remix: 'Mousse T. Glitterbox Mix',
    display_time: '1:00:00',
    set_title: 'Loveland 2025',
    dj_name: 'CamelPhat',
  });
  assert.deepEqual(withRemix, {
    set_id: 'set-9',
    start_seconds: 3600,
    artist: 'CamelPhat',
    title: 'Cola',
    remix: 'Mousse T. Glitterbox Mix',
    display_time: '1:00:00',
    set_title: 'Loveland 2025',
    dj_name: 'CamelPhat',
  });

  const emptyRemix = buildFavouriteMomentBody({
    set_id: 'set-9',
    start_seconds: -5,
    artist: 'ID',
    title: 'ID',
    remix: '   ',
    display_time: '0:00',
    set_title: 'Set',
    dj_name: 'DJ',
  });
  assert.equal(emptyRemix.start_seconds, 0);
  assert.equal('remix' in emptyRemix, false);
});
