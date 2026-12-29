'use strict';
/**
 * Instagram reel downloader — a thin wrapper around the `yt-dlp` CLI.
 *
 * Only use this on reels you own or have rights to. Instagram frequently
 * requires a logged-in session; point IG_COOKIES_FILE at a Netscape-format
 * cookies.txt exported from a browser where you are logged in.
 */

const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const YTDLP = process.env.YTDLP_PATH || 'yt-dlp';
const COOKIES = process.env.IG_COOKIES_FILE || '';
const TIMEOUT_MS = 5 * 60 * 1000;

// Whole-string match, no whitespace: a URL, and nothing else.
const IG_URL = /^https?:\/\/(www\.)?instagram\.com\/(reels?|p|tv)\/[\w-]+\/?(\?[^\s#]*)?(#\S*)?$/i;

function isInstagramUrl(url) {
  return typeof url === 'string' && IG_URL.test(url.trim());
}

function ytdlpVersion() {
  try {
    const r = spawnSync(YTDLP, ['--version'], { encoding: 'utf8', timeout: 10_000 });
    return r.status === 0 ? r.stdout.trim() : null;
  } catch {
    return null;
  }
}

function friendlyError(stderr) {
  const text = stderr.trim().split('\n').filter(Boolean).slice(-4).join(' | ');
  if (/login required|rate-limit|empty media response|not available|restricted|log in/i.test(text)) {
    return 'Instagram refused the download (it wants a logged-in session). Set IG_COOKIES_FILE to a cookies.txt ' +
      'exported from a logged-in browser, or upload the original video file instead. Details: ' + text;
  }
  return text || 'yt-dlp failed with no output';
}

/** Download one reel into videosDir as <id>.<ext> and return its caption. */
function downloadReel(id, url, videosDir) {
  return new Promise((resolve, reject) => {
    if (!isInstagramUrl(url)) return reject(new Error('Not a valid Instagram reel/post URL.'));
    fs.mkdirSync(videosDir, { recursive: true });

    const args = [
      '--no-playlist', '--no-progress', '--no-warnings',
      '--write-info-json',
      '-f', 'b[ext=mp4]/bv*[ext=mp4]+ba[ext=m4a]/b',
      '--merge-output-format', 'mp4',
      '-o', path.join(videosDir, `${id}.%(ext)s`),
    ];
    if (COOKIES) args.push('--cookies', COOKIES);
    args.push('--', url.trim()); // "--" stops a hostile URL from being read as a flag

    let child;
    try {
      child = spawn(YTDLP, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (err) {
      return reject(new Error(`Could not start yt-dlp: ${err.message}`));
    }
    let stderr = '';
    child.stderr.on('data', (d) => { stderr += d; });
    child.stdout.on('data', () => {});
    const timer = setTimeout(() => child.kill('SIGKILL'), TIMEOUT_MS);

    child.on('error', (err) => {
      clearTimeout(timer);
      reject(new Error(err.code === 'ENOENT'
        ? 'yt-dlp is not installed on the server (pip install yt-dlp, or set YTDLP_PATH).'
        : `Could not run yt-dlp: ${err.message}`));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) return reject(new Error(friendlyError(stderr)));

      const file = fs.readdirSync(videosDir)
        .find((f) => f.startsWith(`${id}.`) && !f.endsWith('.info.json') && !f.endsWith('.part'));
      if (!file) return reject(new Error('yt-dlp finished but no video file was produced.'));

      let info = {};
      try {
        info = JSON.parse(fs.readFileSync(path.join(videosDir, `${id}.info.json`), 'utf8'));
      } catch { /* caption is a nice-to-have */ }
      resolve({
        file,
        caption: typeof info.description === 'string' ? info.description.trim() : '',
        duration: Number(info.duration) || null,
      });
    });
  });
}

/** Ask yt-dlp whether it can see this reel (no download). Resolves with the duration/caption length or rejects with a friendly reason. */
function probeReel(url) {
  return new Promise((resolve, reject) => {
    if (!isInstagramUrl(url)) return reject(new Error('Not a valid Instagram reel/post URL.'));
    const args = ['--no-playlist', '--no-warnings', '--skip-download', '--dump-single-json'];
    if (COOKIES) args.push('--cookies', COOKIES);
    args.push('--', url.trim());
    let child;
    try { child = spawn(YTDLP, args, { stdio: ['ignore', 'pipe', 'pipe'] }); } catch (err) { return reject(err); }
    let out = '';
    let stderr = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    const timer = setTimeout(() => child.kill('SIGKILL'), 90_000);
    child.on('error', (err) => { clearTimeout(timer); reject(new Error(err.code === 'ENOENT' ? 'yt-dlp is not installed.' : err.message)); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) return reject(new Error(friendlyError(stderr)));
      try {
        const info = JSON.parse(out);
        resolve({ duration: Number(info.duration) || null, captionLength: String(info.description || '').length });
      } catch { reject(new Error('yt-dlp returned unreadable output.')); }
    });
  });
}

/** "Great day #Karnataka #trek #Karnataka" -> "karnataka, trek" */
function hashtagsToTags(caption) {
  const seen = new Set();
  for (const m of String(caption).matchAll(/#([\p{L}\p{M}\p{N}_]+)/gu)) {
    seen.add(m[1].toLowerCase());
  }
  return [...seen].join(', ');
}

/** First non-hashtag line of the caption, as a YouTube-safe title (<= 90 chars). */
function titleFromCaption(caption) {
  const line = String(caption).split('\n')
    .map((l) => l.replace(/#[\p{L}\p{M}\p{N}_]+/gu, '').replace(/\s+/g, ' ').trim())
    .find(Boolean) || '';
  return line.length > 90 ? `${line.slice(0, 89).trimEnd()}…` : line;
}

/** Remove a downloaded video and its info json. */
function deleteFiles(id, videosDir) {
  try {
    for (const f of fs.readdirSync(videosDir)) {
      if (f.startsWith(`${id}.`)) fs.rmSync(path.join(videosDir, f), { force: true });
    }
  } catch { /* nothing to remove */ }
}

module.exports = { isInstagramUrl, ytdlpVersion, downloadReel, probeReel, hashtagsToTags, titleFromCaption, deleteFiles };
