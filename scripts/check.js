'use strict';
/**
 * Setup self-test, run by .github/workflows/check-setup.yml (or locally).
 * Verifies each piece independently and prints ✅ / ⚠️ / ❌ with a fix hint.
 * Never prints a secret value.
 *
 * Env: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, YT_REFRESH_TOKEN_<CHANNEL>,
 *      IG_COOKIES_FILE (optional), INPUT_TEST_URL (optional), GITHUB_STEP_SUMMARY
 */
const fs = require('node:fs');
const instagram = require('../lib/instagram');
const youtube = require('../lib/youtube');

const CHANNELS = ['prashanthgowdagr', 'pgrsentertainment'];
const lines = [];
let failed = false;
const ok = (m) => lines.push(`✅ ${m}`);
const warn = (m) => lines.push(`⚠️ ${m}`);
const bad = (m) => { failed = true; lines.push(`❌ ${m}`); };
const env = (k) => (process.env[k] || '').trim();

async function main() {
  // 1. Google OAuth client
  if (env('GOOGLE_CLIENT_ID')) ok('Variable GOOGLE_CLIENT_ID is set');
  else bad('Variable GOOGLE_CLIENT_ID is missing → Settings → Secrets and variables → Actions → Variables');
  if (env('GOOGLE_CLIENT_SECRET')) ok('Secret GOOGLE_CLIENT_SECRET is set');
  else bad('Secret GOOGLE_CLIENT_SECRET is missing → Settings → Secrets and variables → Actions → Secrets');

  // 2. Per-channel refresh tokens, proven by a real call to Google
  let connected = 0;
  for (const channel of CHANNELS) {
    const name = `YT_REFRESH_TOKEN_${channel.toUpperCase()}`;
    const token = env(name);
    if (!token) { warn(`${name} not set — ${channel} can't be posted to. Run: node scripts/connect.js ${channel} OWNER/REPO`); continue; }
    if (!youtube.isConfigured()) { bad(`${name} is set but the Google client ID/secret are missing`); continue; }
    youtube.setRefreshToken(channel, token);
    try {
      const info = await youtube.channelInfo(channel);
      connected += 1;
      ok(`${channel}: Google sign-in works — it posts to the YouTube channel “${info.title}”. Make sure that is the channel you expect.`);
    } catch (err) {
      bad(`${channel}: ${err.message}`);
    }
  }
  if (connected === 0) bad('No YouTube channel is usable yet.');

  // 3. yt-dlp + Instagram
  const v = instagram.ytdlpVersion();
  if (v) ok(`yt-dlp ${v} installed`); else bad('yt-dlp is not installed on the runner');
  if (process.env.IG_COOKIES_FILE) ok('Instagram cookies (secret IG_COOKIES) provided');
  else warn('No IG_COOKIES secret — Instagram usually blocks anonymous downloads from GitHub runners');

  const testUrl = env('INPUT_TEST_URL');
  if (testUrl && v) {
    try {
      const r = await instagram.probeReel(testUrl);
      ok(`Instagram reel is reachable from the runner (${r.duration ? `${Math.round(r.duration)}s, ` : ''}caption ${r.captionLength} chars)`);
    } catch (err) {
      bad(`Instagram test failed: ${err.message}`);
    }
  } else if (!testUrl) {
    warn('No test reel URL given — Instagram reachability not checked. Re-run with a reel URL to test it.');
  }
}

main().catch((err) => bad(`Unexpected error: ${err.message}`)).finally(() => {
  const text = lines.join('\n');
  console.log(text);
  if (env('GITHUB_STEP_SUMMARY')) fs.appendFileSync(env('GITHUB_STEP_SUMMARY'), `### Setup check\n\n${lines.map((l) => `- ${l}`).join('\n')}\n`);
  process.exit(failed ? 1 : 0);
});
