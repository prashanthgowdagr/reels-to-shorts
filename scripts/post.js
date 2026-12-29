'use strict';
/**
 * One-shot "download this reel and upload it as a Short" — used by the
 * GitHub Actions workflow (.github/workflows/post-short.yml).
 *
 * Inputs come from env vars (never interpolated into shell):
 *   INPUT_URL, INPUT_CHANNEL, INPUT_VISIBILITY, INPUT_TITLE, INPUT_DESCRIPTION,
 *   INPUT_TAGS, INPUT_SCHEDULE
 * Secrets / config from env:
 *   GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, YT_REFRESH_TOKEN_<CHANNEL>
 *   IG_COOKIES_FILE (optional, read by lib/instagram.js)
 * Writes result.json (read by scripts/record.js) and a job summary.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const instagram = require('../lib/instagram');
const youtube = require('../lib/youtube');

const CHANNELS = ['prashanthgowdagr', 'pgrsentertainment'];
const VISIBILITIES = ['public', 'unlisted', 'private'];
const env = (k) => (process.env[k] || '').trim();

const result = {
  at: new Date().toISOString(),
  runId: env('GITHUB_RUN_ID'),
  instagramUrl: env('INPUT_URL'),
  channel: env('INPUT_CHANNEL'),
  status: 'failed',
  title: '',
  youtubeUrl: '',
  error: '',
};

function finish(code) {
  fs.writeFileSync(env('RESULT_FILE') || 'result.json', JSON.stringify(result, null, 2));
  if (env('GITHUB_STEP_SUMMARY')) {
    const lines = result.status === 'posted'
      ? [`### ✅ Posted`, `**${result.title}**`, '', result.youtubeUrl]
      : ['### ❌ Failed', '', '```', result.error, '```'];
    fs.appendFileSync(env('GITHUB_STEP_SUMMARY'), lines.join('\n') + '\n');
  }
  process.exit(code);
}

async function main() {
  const url = env('INPUT_URL');
  const channel = env('INPUT_CHANNEL');
  const chosen = env('INPUT_VISIBILITY');
  const visibility = (chosen && chosen !== 'default' ? chosen : env('DEFAULT_VISIBILITY')) || 'public';

  if (!instagram.isInstagramUrl(url)) throw new Error('That is not an Instagram reel/post URL.');
  if (!CHANNELS.includes(channel)) throw new Error(`Unknown channel "${channel}".`);
  if (!VISIBILITIES.includes(visibility)) throw new Error(`Unknown visibility "${visibility}".`);
  if (!youtube.isConfigured()) throw new Error('GOOGLE_CLIENT_ID (repo variable) and GOOGLE_CLIENT_SECRET (secret) must be set.');
  const refresh = env(`YT_REFRESH_TOKEN_${channel.toUpperCase()}`);
  if (!refresh) throw new Error(`Secret YT_REFRESH_TOKEN_${channel.toUpperCase()} is not set. See README "GitHub Actions mode".`);
  youtube.setRefreshToken(channel, refresh);

  let schedule = null;
  if (env('INPUT_SCHEDULE')) {
    const d = new Date(env('INPUT_SCHEDULE'));
    if (Number.isNaN(d.getTime())) throw new Error('Schedule is not a valid date/time.');
    schedule = d.toISOString();
  }

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reel-'));
  console.log('Downloading reel…');
  const dl = await instagram.downloadReel('job', url, dir);
  console.log(`Downloaded ${dl.file}${dl.duration ? ` (${Math.round(dl.duration)}s)` : ''}, caption ${dl.caption.length} chars`);

  // Same rule as the web app: anything typed in the form wins, otherwise reuse the Instagram caption.
  const description = env('INPUT_DESCRIPTION') || dl.caption;
  const tags = env('INPUT_TAGS') || instagram.hashtagsToTags(dl.caption);
  const title = env('INPUT_TITLE') || instagram.titleFromCaption(dl.caption) || 'New Short';
  result.title = title;

  console.log(`Uploading to ${channel} as ${visibility}${schedule ? ` (scheduled ${schedule})` : ''}…`);
  const up = await youtube.uploadShort(channel, path.join(dir, dl.file), {
    title, description, tags, visibility, scheduledAt: schedule,
  });
  result.status = 'posted';
  result.youtubeUrl = up.url;
  console.log(`Done: ${up.url}`);
  fs.rmSync(dir, { recursive: true, force: true });
}

main().then(() => finish(0)).catch((err) => {
  result.error = err.message;
  console.error(`ERROR: ${err.message}`);
  finish(1);
});
