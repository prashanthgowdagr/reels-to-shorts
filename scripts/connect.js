'use strict';
/**
 * One-time, run on YOUR computer: sign in to Google for one YouTube channel and
 * store its refresh token as a GitHub Actions secret.
 *
 *   GOOGLE_CLIENT_ID=… GOOGLE_CLIENT_SECRET=… node scripts/connect.js prashanthgowdagr OWNER/REPO
 *
 * Needs the GitHub CLI logged in (`gh auth login`). The token is piped to
 * `gh secret set` over stdin: it is never printed, logged or put in a command line.
 * Use an OAuth client of type "Desktop app" (loopback redirects need no registration).
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawnSync } = require('node:child_process');
const youtube = require('../lib/youtube');

const CHANNELS = ['prashanthgowdagr', 'pgrsentertainment'];
const [channel, repo] = process.argv.slice(2);
const PORT = Number(process.env.CONNECT_PORT) || 8765;

if (!CHANNELS.includes(channel) || !/^[\w.-]+\/[\w.-]+$/.test(repo || '')) {
  console.error(`Usage: node scripts/connect.js <${CHANNELS.join('|')}> OWNER/REPO`);
  process.exit(2);
}
if (!youtube.isConfigured()) {
  console.error('Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET in the environment first.');
  process.exit(2);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yt-connect-'));
youtube.init(tmp);
const redirectUri = `http://127.0.0.1:${PORT}/callback`;
const cleanup = () => fs.rmSync(tmp, { recursive: true, force: true });

function done(code, message) {
  if (message) (code ? console.error : console.log)(message);
  cleanup();
  process.exit(code);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, redirectUri);
  if (url.pathname !== '/callback') { res.writeHead(404); return res.end(); }
  const reply = (status, text) => {
    res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><meta charset="utf-8"><body style="font:16px system-ui;padding:2em"><h2>${text}</h2><p>You can close this tab and go back to the terminal.</p>`);
  };
  try {
    if (url.searchParams.get('error')) throw new Error(`Google said: ${url.searchParams.get('error')}`);
    const info = await youtube.handleCallback(url.searchParams.get('code'), url.searchParams.get('state'), redirectUri);
    const secret = `YT_REFRESH_TOKEN_${channel.toUpperCase()}`;
    const r = spawnSync('gh', ['secret', 'set', secret, '--repo', repo], { input: youtube.refreshTokenFor(channel), encoding: 'utf8' });
    if (r.error || r.status !== 0) {
      throw new Error(`Signed in, but "gh secret set" failed: ${(r.error && r.error.message) || r.stderr.trim()}. Is the GitHub CLI installed and logged in (gh auth login)?`);
    }
    reply(200, 'Connected ✅');
    server.close();
    done(0, `✓ Signed in as YouTube channel “${info.channelTitle || 'unknown'}” — check that is the right one for "${channel}".\n✓ Saved secret ${secret} in ${repo}.`);
  } catch (err) {
    reply(400, 'Something went wrong');
    server.close();
    done(1, `✗ ${err.message}`);
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Open this link in your browser and choose the account/channel for "${channel}":\n\n${youtube.authUrl(channel, redirectUri)}\n`);
  console.log('Waiting for Google to redirect back (5 minutes)…');
});
server.on('error', (err) => done(1, `Could not listen on port ${PORT}: ${err.message} (set CONNECT_PORT to use another)`));
setTimeout(() => done(1, 'Timed out waiting for sign-in.'), 5 * 60 * 1000).unref();
