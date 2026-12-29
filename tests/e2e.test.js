'use strict';
/**
 * Runs the real scripts/post.js / record.js / check.js as child processes against
 * a fake yt-dlp and an in-process mock of Google's OAuth + YouTube upload endpoints.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const FAKE_YTDLP = path.join(__dirname, 'fixtures', 'fake-ytdlp.sh');

let server;
let base;
let uploads; // metadata bodies received
let putBytes;

test.before(async () => {
  uploads = [];
  server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      const u = new URL(req.url, 'http://x');
      const json = (code, obj, headers = {}) => { res.writeHead(code, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(obj)); };
      if (u.pathname === '/token') {
        const p = new URLSearchParams(body.toString());
        if (p.get('refresh_token') === 'REVOKED') return json(400, { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' });
        return json(200, { access_token: 'AT', expires_in: 3600 });
      }
      if (u.pathname === '/youtube/v3/channels') return json(200, { items: [{ id: 'UC1', snippet: { title: 'Test Channel' } }] });
      if (u.pathname === '/upload/youtube/v3/videos') {
        uploads.push(JSON.parse(body.toString()));
        return json(200, {}, { location: `${base}/session` });
      }
      if (u.pathname === '/session') { putBytes = body.length; return json(200, { id: 'VID123' }); }
      return json(404, {});
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

function run(script, extraEnv) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r2s-test-'));
  const env = {
    PATH: process.env.PATH, HOME: process.env.HOME,
    YTDLP_PATH: FAKE_YTDLP,
    GOOGLE_CLIENT_ID: 'cid', GOOGLE_CLIENT_SECRET: 'sec',
    GOOGLE_TOKEN_URL: `${base}/token`, YT_API_BASE: base,
    GITHUB_RUN_ID: '42', RESULT_FILE: path.join(dir, 'result.json'),
    ...extraEnv,
  };
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(ROOT, script)], { env, cwd: dir });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    child.on('close', (code) => {
      const resultFile = env.RESULT_FILE;
      resolve({ code, out, dir, result: fs.existsSync(resultFile) ? JSON.parse(fs.readFileSync(resultFile, 'utf8')) : null });
    });
  });
}

const GOOD = {
  INPUT_URL: 'https://www.instagram.com/reel/ABC123/',
  INPUT_CHANNEL: 'prashanthgowdagr',
  YT_REFRESH_TOKEN_PRASHANTHGOWDAGR: 'RT',
};

test('post: reuses the Instagram caption as title/description/tags and uploads', async () => {
  uploads.length = 0;
  const r = await run('scripts/post.js', GOOD);
  assert.equal(r.code, 0, r.out);
  assert.equal(r.result.status, 'posted');
  assert.equal(r.result.youtubeUrl, 'https://www.youtube.com/shorts/VID123');
  const m = uploads[0];
  assert.equal(m.snippet.title, 'Bandaje Falls monsoon trek was unreal');
  assert.match(m.snippet.description, /Who is coming next\? #Karnataka/);
  assert.match(m.snippet.description, /#Shorts$/);
  assert.deepEqual(m.snippet.tags, ['karnataka', 'trekking', 'westernghats']);
  assert.equal(m.status.privacyStatus, 'public');
  assert.equal(m.status.selfDeclaredMadeForKids, false);
  assert.equal(putBytes, 200000);
});

test('post: DEFAULT_VISIBILITY applies for "default", explicit choice wins', async () => {
  uploads.length = 0;
  await run('scripts/post.js', { ...GOOD, INPUT_VISIBILITY: 'default', DEFAULT_VISIBILITY: 'unlisted' });
  await run('scripts/post.js', { ...GOOD, INPUT_VISIBILITY: 'private', DEFAULT_VISIBILITY: 'unlisted' });
  assert.deepEqual(uploads.map((u) => u.status.privacyStatus), ['unlisted', 'private']);
});

test('post: typed overrides beat the caption; a future schedule becomes private + publishAt', async () => {
  uploads.length = 0;
  const r = await run('scripts/post.js', { ...GOOD, INPUT_TITLE: 'My title', INPUT_TAGS: 'x, y', INPUT_DESCRIPTION: 'mine', INPUT_SCHEDULE: '2099-01-01T10:00:00Z' });
  assert.equal(r.code, 0, r.out);
  const m = uploads[0];
  assert.equal(m.snippet.title, 'My title');
  assert.deepEqual(m.snippet.tags, ['x', 'y']);
  assert.match(m.snippet.description, /^mine/);
  assert.equal(m.status.privacyStatus, 'private');
  assert.equal(m.status.publishAt, '2099-01-01T10:00:00.000Z');
});

test('post: fails cleanly and records why (blocked download, bad URL, missing/revoked token)', async () => {
  const blocked = await run('scripts/post.js', { ...GOOD, INPUT_URL: 'https://www.instagram.com/reel/blocked/' });
  assert.equal(blocked.code, 1);
  assert.match(blocked.result.error, /IG_COOKIES_FILE/);

  const bad = await run('scripts/post.js', { ...GOOD, INPUT_URL: 'https://example.com/x' });
  assert.equal(bad.code, 1);
  assert.match(bad.result.error, /not an Instagram/i);

  const noToken = await run('scripts/post.js', { ...GOOD, YT_REFRESH_TOKEN_PRASHANTHGOWDAGR: '' });
  assert.equal(noToken.code, 1);
  assert.match(noToken.result.error, /YT_REFRESH_TOKEN_PRASHANTHGOWDAGR/);

  const revoked = await run('scripts/post.js', { ...GOOD, YT_REFRESH_TOKEN_PRASHANTHGOWDAGR: 'REVOKED' });
  assert.equal(revoked.code, 1);
  assert.match(revoked.result.error, /revoked or expired/i);
});

test('post: a hostile URL cannot inject yt-dlp options', async () => {
  const marker = path.join(os.tmpdir(), `r2s-pwned-${process.pid}`);
  const r = await run('scripts/post.js', { ...GOOD, INPUT_URL: `https://www.instagram.com/reel/x/ --exec "touch ${marker}"` });
  assert.equal(r.code, 1);
  assert.equal(fs.existsSync(marker), false);
});

test('record: appends newest-first and de-duplicates by runId', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r2s-rec-'));
  const history = path.join(dir, 'history.json');
  const result = path.join(dir, 'result.json');
  for (const [runId, status] of [['1', 'failed'], ['2', 'posted'], ['1', 'posted']]) {
    fs.writeFileSync(result, JSON.stringify({ runId, status }));
    await new Promise((resolve) => spawn(process.execPath, [path.join(ROOT, 'scripts/record.js')], { env: { ...process.env, HISTORY_FILE: history, RESULT_FILE: result } }).on('close', resolve));
  }
  const h = JSON.parse(fs.readFileSync(history, 'utf8'));
  assert.deepEqual(h.map((x) => `${x.runId}:${x.status}`), ['1:posted', '2:posted']);
});

test('check: reports ✅ for a working token and ❌ for a revoked one, without printing tokens', async () => {
  const good = await run('scripts/check.js', { YT_REFRESH_TOKEN_PRASHANTHGOWDAGR: 'SECRET-RT', INPUT_TEST_URL: 'https://www.instagram.com/reel/ABC123/' });
  assert.equal(good.code, 0, good.out);
  assert.match(good.out, /✅ prashanthgowdagr: .*“Test Channel”/);
  assert.match(good.out, /✅ Instagram reel is reachable/);
  assert.doesNotMatch(good.out, /SECRET-RT/);

  const revoked = await run('scripts/check.js', { YT_REFRESH_TOKEN_PRASHANTHGOWDAGR: 'REVOKED' });
  assert.equal(revoked.code, 1);
  assert.match(revoked.out, /❌ prashanthgowdagr: .*revoked or expired/i);

  const none = await run('scripts/check.js', { GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '' });
  assert.equal(none.code, 1);
  assert.match(none.out, /❌ Variable GOOGLE_CLIENT_ID is missing/);
});
