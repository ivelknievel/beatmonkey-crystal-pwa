import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import * as wlPayloads from '../../src/whitelabel/lib/wlPayloads.mjs';

const root = process.cwd();
const read = p => readFileSync(path.join(root, p), 'utf8');

function loadTs(file, deps = {}) {
  const code = ts.transpileModule(read(file), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  new Function('require', 'exports', code)(id => {
    if (id in deps) return deps[id];
    throw new Error(`Unexpected import ${id} in ${file}`);
  }, exports);
  return exports;
}

const wlImport = loadTs('src/whitelabel/lib/wlImport.ts', { './wlPayloads.mjs': wlPayloads });
const wlBugReport = loadTs('src/whitelabel/lib/wlBugReport.ts');

test('detectProvider recognises youtube.com, youtu.be, m.soundcloud.com and rejects other hosts and junk', () => {
  // YouTube variants
  assert.equal(wlImport.detectProvider('https://youtube.com/watch?v=dQw4w9WgXcQ'), 'youtube');
  assert.equal(wlImport.detectProvider('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), 'youtube');
  assert.equal(wlImport.detectProvider('https://m.youtube.com/watch?v=dQw4w9WgXcQ'), 'youtube');
  assert.equal(wlImport.detectProvider('https://music.youtube.com/watch?v=dQw4w9WgXcQ'), 'youtube');
  assert.equal(wlImport.detectProvider('https://youtu.be/dQw4w9WgXcQ'), 'youtube');
  assert.equal(wlImport.detectProvider('  http://youtu.be/abc123  '), 'youtube');

  // SoundCloud variants
  assert.equal(wlImport.detectProvider('https://soundcloud.com/artist/live-set'), 'soundcloud');
  assert.equal(wlImport.detectProvider('https://www.soundcloud.com/artist/live-set'), 'soundcloud');
  assert.equal(wlImport.detectProvider('https://m.soundcloud.com/artist/live-set'), 'soundcloud');
  assert.equal(wlImport.detectProvider('https://on.soundcloud.com/shortlink'), 'soundcloud');

  // Other hosts and spoofs
  assert.equal(wlImport.detectProvider('https://vimeo.com/123456'), null);
  assert.equal(wlImport.detectProvider('https://open.spotify.com/track/123'), null);
  assert.equal(wlImport.detectProvider('https://notyoutube.com/watch?v=1'), null);
  assert.equal(wlImport.detectProvider('https://evil-soundcloud.com/a/b'), null);
  assert.equal(wlImport.detectProvider('https://youtube.com.evil.example/watch?v=1'), null);

  // Junk & non-http(s) protocols
  assert.equal(wlImport.detectProvider(''), null);
  assert.equal(wlImport.detectProvider('   '), null);
  assert.equal(wlImport.detectProvider('not a url at all'), null);
  assert.equal(wlImport.detectProvider('javascript:alert(1)'), null);
  assert.equal(wlImport.detectProvider('ftp://youtube.com/watch?v=1'), null);
  assert.equal(wlImport.detectProvider('youtube.com/watch?v=1'), null);

  // Provider hint copy
  assert.equal(wlImport.formatProviderHint(''), 'Paste a YouTube or SoundCloud link');
  assert.equal(wlImport.formatProviderHint('https://example.com/set'), 'Paste a YouTube or SoundCloud link');
  assert.match(wlImport.formatProviderHint('https://youtu.be/abc'), /YouTube/);
  assert.match(wlImport.formatProviderHint('https://m.soundcloud.com/dj/set'), /SoundCloud/);
});

test('buildImportRequest sends fmt mp3, quality 192k, and async: true for YouTube only', () => {
  const yt = wlImport.buildImportRequest('  https://youtu.be/abc123  ', 'https://go.beatmonkey.online/');
  assert.deepEqual(yt, {
    provider: 'youtube',
    endpoint: 'https://go.beatmonkey.online/api/youtube/download',
    body: {
      url: 'https://youtu.be/abc123',
      fmt: 'mp3',
      quality: '192k',
      async: true,
    },
  });

  const sc = wlImport.buildImportRequest('https://m.soundcloud.com/dj/set', 'https://go.beatmonkey.online');
  assert.deepEqual(sc, {
    provider: 'soundcloud',
    endpoint: 'https://go.beatmonkey.online/api/soundcloud/jobs',
    body: {
      url: 'https://m.soundcloud.com/dj/set',
      fmt: 'mp3',
      quality: '192k',
    },
  });
  assert.equal('async' in sc.body, false);

  assert.equal(wlImport.buildImportRequest('https://vimeo.com/123', 'https://go.beatmonkey.online'), null);

  // Poll URL builder refuses empty / missing job ids
  assert.equal(wlImport.buildImportPollUrl('youtube', null, 'https://go.beatmonkey.online'), null);
  assert.equal(wlImport.buildImportPollUrl('soundcloud', '   ', 'https://go.beatmonkey.online'), null);
  assert.equal(
    wlImport.buildImportPollUrl('youtube', 'yt-42', 'https://go.beatmonkey.online/'),
    'https://go.beatmonkey.online/api/youtube/download/job/yt-42',
  );
  assert.equal(
    wlImport.buildImportPollUrl('soundcloud', 'sc-99', 'https://go.beatmonkey.online'),
    'https://go.beatmonkey.online/api/soundcloud/jobs/sc-99',
  );
});

test('parseJobResponse reads job_id/id defensively, tolerates missing id, and preserves raw status word', () => {
  // Missing id
  const missingId = wlImport.parseJobResponse({ status: 'queued' });
  assert.equal(missingId.jobId, null);
  assert.equal(missingId.status, 'queued');
  assert.equal(missingId.terminal, false);
  assert.equal(missingId.outcome, 'active');
  assert.match(wlImport.formatJobStatusMessage(missingId, 'accepted'), /no job ID/i);

  // Null / non-object input
  assert.deepEqual(wlImport.parseJobResponse(null), {
    jobId: null,
    status: null,
    error: null,
    terminal: false,
    outcome: 'unknown',
  });
  assert.deepEqual(wlImport.parseJobResponse(['not', 'an', 'object']), {
    jobId: null,
    status: null,
    error: null,
    terminal: false,
    outcome: 'unknown',
  });

  // job_id vs id vs nested job
  assert.equal(wlImport.parseJobResponse({ job_id: 'yt-1', status: 'downloading' }).jobId, 'yt-1');
  assert.equal(wlImport.parseJobResponse({ id: 77, status: 'processing' }).jobId, '77');
  assert.equal(wlImport.parseJobResponse({ job: { job_id: 'nested-5', status: 'queued' } }).jobId, 'nested-5');

  // Terminal success and failure statuses
  const done = wlImport.parseJobResponse({ job_id: 'yt-1', status: 'completed' });
  assert.equal(done.terminal, true);
  assert.equal(done.outcome, 'success');
  assert.equal(wlImport.formatJobStatusMessage(done, 'polled'), 'Import finished · completed');

  const failed = wlImport.parseJobResponse({ job_id: 'sc-2', status: 'failed', error: 'Track unavailable' });
  assert.equal(failed.terminal, true);
  assert.equal(failed.outcome, 'error');
  assert.equal(wlImport.formatJobStatusMessage(failed, 'polled'), 'Import failed · failed: Track unavailable');

  // Unrecognised intermediate status preserves raw word
  const custom = wlImport.parseJobResponse({ job_id: 'yt-3', status: 'transcoding' });
  assert.equal(custom.terminal, false);
  assert.equal(custom.outcome, 'active');
  assert.equal(wlImport.formatJobStatusMessage(custom, 'polled'), 'Import status · transcoding');
});

test('buildBugReportPayload caps lengths and contains no token, email, or tracklist fields', () => {
  const longDesc = 'x'.repeat(2500);
  const longUa = 'Mozilla/5.0 ' + 'A'.repeat(900);
  const payload = wlBugReport.buildBugReportPayload({
    description: longDesc,
    route: '/studio?token=super-secret-jwt&email=user@example.com#frag',
    theme: 'midnight-crate',
    standalone: true,
    userAgent: longUa,
    screenWidth: 390,
    screenHeight: 844,
  });

  // Exact allowed keys only
  assert.deepEqual(Object.keys(payload).sort(), [
    'app_version',
    'device_info',
    'diagnostics_json',
    'user_description',
  ]);
  assert.equal(payload.app_version, 'web-wl');
  assert.equal(payload.user_description.length, 2000);
  assert.ok(payload.device_info.length <= 512);
  assert.ok(payload.device_info.endsWith('(390x844)'));
  assert.ok(payload.diagnostics_json.length <= 50000);

  const diag = JSON.parse(payload.diagnostics_json);
  assert.deepEqual(diag, {
    route: '/studio',
    theme: 'midnight-crate',
    standalone: true,
  });

  // Must never contain token, email, or tracklist keys or leaked query secrets
  const serialized = JSON.stringify(payload);
  assert.doesNotMatch(serialized, /super-secret-jwt|user@example\.com|token|email|tracklist/i);
});
