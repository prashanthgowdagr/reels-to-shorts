'use strict';
/**
 * Reels to Shorts — zero-dependency Node.js server (Node >= 18).
 *
 * Serves the static frontend in public/ and a small JSON API backed by
 * data/queue.json. No npm install needed: `node server.js` just works.
 *
 * Env:
 *   PORT              Port to listen on (default 3000)
 *   BASIC_AUTH_USER   Optional. Set together with BASIC_AUTH_PASS to
 *   BASIC_AUTH_PASS   protect the whole app with HTTP Basic Auth.
 *   DATA_DIR          Where queue.json, tokens.json and videos/ live (default ./data)
 *   PUBLIC_URL        Public base URL of this app, used for the Google OAuth
 *                     redirect (default http://localhost:PORT)
 *   GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET   YouTube upload (see README)
 *   IG_COOKIES_FILE   Optional cookies.txt so yt-dlp can download from Instagram
 *   YTDLP_PATH        Optional path to the yt-dlp binary
 */

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { pipeline } = require('node:stream/promises');

const instagram = require('./lib/instagram');
const youtube = require('./lib/youtube');

const PORT = Number(process.env.PORT) || 3000;
const AUTH_USER = process.env.BASIC_AUTH_USER || '';
const AUTH_PASS = process.env.BASIC_AUTH_PASS || '';
const AUTH_ENABLED = Boolean(AUTH_USER && AUTH_PASS);
const PUBLIC_URL = (process.env.PUBLIC_URL || `http://localhost:${PORT}`).replace(/\/+$/, '');
const MAX_VIDEO_BYTES = 500 * 1024 * 1024;

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data'));
const DATA_FILE = path.join(DATA_DIR, 'queue.json');
const VIDEOS_DIR = path.join(DATA_DIR, 'videos');
youtube.init(DATA_DIR);

const STATUSES = ['draft', 'ready', 'posting', 'posted', 'failed'];
const SOURCE_ACCOUNTS = ['prashanth_gowda_gr', 'fronx_diaries'];
const TARGET_CHANNELS = ['prashanthgowdagr', 'pgrsentertainment'];
const NICHES = ['karnataka-travel', 'cricket-rcb', 'fronx-cars', 'food-sweets', 'bengaluru-life'];
const VISIBILITIES = ['public', 'unlisted', 'private'];

// ---------------------------------------------------------------- storage

function loadQueue() {
  try {
    const raw = fs.readFileSync(DATA_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed;
    if (parsed && Array.isArray(parsed.items)) return parsed.items;
    return [];
  } catch {
    return []; // missing or unreadable file -> start empty
  }
}

let items = loadQueue();
// A restart kills any in-flight download/upload; don't leave items stuck "working".
for (const it of items) {
  if (it.jobStatus) {
    it.jobStatus = null;
    it.jobError = 'Interrupted by a server restart — try again.';
    if (it.status === 'posting') it.status = 'failed';
  }
}
let nextId = items.reduce((max, i) => Math.max(max, Number(i.id) || 0), 0) + 1;

function saveQueue() {
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  const tmp = DATA_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(items, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, DATA_FILE); // atomic-ish replace
}

// -------------------------------------------------------------- validation

function cleanString(value, max) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function pick(value, allowed, fallback) {
  return allowed.includes(value) ? value : fallback;
}

function sanitise(input, existing) {
  const base = existing || {};
  const out = {
    instagramUrl: cleanString(input.instagramUrl ?? base.instagramUrl, 500),
    sourceAccount: pick(input.sourceAccount ?? base.sourceAccount, SOURCE_ACCOUNTS, 'prashanth_gowda_gr'),
    targetChannel: pick(input.targetChannel ?? base.targetChannel, TARGET_CHANNELS, 'prashanthgowdagr'),
    topic: cleanString(input.topic ?? base.topic, 200),
    niche: pick(input.niche ?? base.niche, NICHES, 'karnataka-travel'),
    title: cleanString(input.title ?? base.title, 200),
    description: cleanString(input.description ?? base.description, 5000),
    tags: cleanString(input.tags ?? base.tags, 1000),
    visibility: pick(input.visibility ?? base.visibility, VISIBILITIES, 'public'),
    scheduledAt: cleanString(input.scheduledAt ?? base.scheduledAt, 40) || null,
    status: pick(input.status ?? base.status, STATUSES, 'draft'),
    youtubeUrl: cleanString(input.youtubeUrl ?? base.youtubeUrl, 500),
    notes: cleanString(input.notes ?? base.notes, 1000),
    videoSent: Boolean(input.videoSent ?? base.videoSent),
  };
  return out;
}

// ------------------------------------------------------------------- auth

function timingSafeEqual(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function isAuthorised(req) {
  if (!AUTH_ENABLED) return true;
  const header = req.headers.authorization || '';
  if (!header.startsWith('Basic ')) return false;
  let decoded = '';
  try {
    decoded = Buffer.from(header.slice(6), 'base64').toString('utf8');
  } catch {
    return false;
  }
  const sep = decoded.indexOf(':');
  if (sep === -1) return false;
  const user = decoded.slice(0, sep);
  const pass = decoded.slice(sep + 1);
  return timingSafeEqual(user, AUTH_USER) && timingSafeEqual(pass, AUTH_PASS);
}

// ---------------------------------------------------------------- helpers

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 1_000_000) {
        reject(new Error('Body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
};

function serveStatic(req, res, pathname) {
  const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const filePath = path.normalize(path.join(PUBLIC_DIR, rel));
  if (filePath !== PUBLIC_DIR && !filePath.startsWith(PUBLIC_DIR + path.sep)) {
    return sendJson(res, 403, { error: 'Forbidden' });
  }
  fs.readFile(filePath, (err, data) => {
    if (err) return sendJson(res, 404, { error: 'Not found' });
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(req.method === 'HEAD' ? undefined : data);
  });
}

// ------------------------------------------------------------------- jobs
// Downloads and uploads run in the background; the UI polls /api/items.

const busy = new Set();

function findItem(id) {
  return items.find((i) => i.id === id);
}

function patchItem(id, patch) {
  const item = findItem(id);
  if (!item) return null;
  Object.assign(item, patch, { updatedAt: new Date().toISOString() });
  saveQueue();
  return item;
}

function videoPath(item) {
  return item.videoFile ? path.join(VIDEOS_DIR, path.basename(item.videoFile)) : '';
}

async function doDownload(id) {
  const item = findItem(id);
  patchItem(id, { jobStatus: 'downloading', jobError: '' });
  const result = await instagram.downloadReel(id, item.instagramUrl, VIDEOS_DIR);
  const current = findItem(id);
  if (!current) return instagram.deleteFiles(id, VIDEOS_DIR); // deleted while downloading
  const patch = { videoFile: result.file, videoSent: true, igCaption: result.caption.slice(0, 5000) };
  // Reuse the Instagram caption, but never overwrite something the user already typed.
  if (!current.description && result.caption) patch.description = result.caption.slice(0, 5000);
  if (!current.tags && result.caption) patch.tags = instagram.hashtagsToTags(result.caption).slice(0, 1000);
  if (!current.title && result.caption) patch.title = instagram.titleFromCaption(result.caption);
  patchItem(id, patch);
}

async function doUpload(id) {
  const item = findItem(id);
  patchItem(id, { jobStatus: 'uploading', jobError: '', status: 'posting' });
  try {
    const result = await youtube.uploadShort(item.targetChannel, videoPath(item), {
      ...item,
      title: item.title || item.topic || '',
    });
    patchItem(id, { status: 'posted', youtubeUrl: result.url, youtubeVideoId: result.id, jobStatus: null, jobError: '' });
  } catch (err) {
    patchItem(id, { status: 'failed', jobStatus: null, jobError: err.message });
  }
}

/** Returns an error message if the job can't start, otherwise starts it and returns ''. */
function startJob(id, kind) {
  const item = findItem(id);
  if (busy.has(id)) return 'This item is already being processed.';

  const needsUpload = kind === 'upload' || kind === 'publish';
  const needsDownload = kind === 'download' || (kind === 'publish' && !item.videoFile);
  if (needsDownload && !instagram.isInstagramUrl(item.instagramUrl)) {
    return 'Add a valid Instagram reel URL first (or upload the video file yourself).';
  }
  if (kind === 'upload' && !item.videoFile) return 'No video yet — download it or upload the file first.';
  if (needsUpload) {
    if (item.status === 'posted' && item.youtubeVideoId) return 'Already uploaded to YouTube. Delete the item to start over.';
    if (!youtube.isConfigured()) return 'YouTube is not set up on this server (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET missing). See the README.';
    if (!youtube.connections()[item.targetChannel]?.connected) {
      return `The ${item.targetChannel} channel is not connected. Click Connect in "YouTube connections".`;
    }
  }

  busy.add(id);
  patchItem(id, { jobStatus: needsDownload ? 'downloading' : 'uploading', jobError: '' });
  (async () => {
    try {
      if (needsDownload) await doDownload(id);
      if (needsUpload && findItem(id)) await doUpload(id);
    } catch (err) {
      patchItem(id, { jobStatus: null, jobError: err.message });
    } finally {
      if (findItem(id)?.jobStatus) patchItem(id, { jobStatus: null });
      busy.delete(id);
    }
  })();
  return '';
}

const VIDEO_EXTS = ['.mp4', '.mov', '.m4v', '.webm'];

async function receiveVideo(req, res, id) {
  const ext = path.extname(String(req.headers['x-filename'] || '')).toLowerCase();
  if (!VIDEO_EXTS.includes(ext)) return sendJson(res, 400, { error: `Video must be one of: ${VIDEO_EXTS.join(', ')}` });
  if (Number(req.headers['content-length']) > MAX_VIDEO_BYTES) return sendJson(res, 413, { error: 'Video too large (max 500 MB).' });
  if (busy.has(id)) return sendJson(res, 409, { error: 'This item is already being processed.' });

  fs.mkdirSync(VIDEOS_DIR, { recursive: true });
  const name = `${id}${ext}`;
  const tmp = path.join(VIDEOS_DIR, `${name}.part`);
  try {
    await pipeline(
      req,
      async function* limit(source) {
        let total = 0;
        for await (const chunk of source) {
          total += chunk.length;
          if (total > MAX_VIDEO_BYTES) throw new Error('Video too large (max 500 MB).');
          yield chunk;
        }
      },
      fs.createWriteStream(tmp),
    );
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    return sendJson(res, 400, { error: err.message });
  }
  for (const f of fs.readdirSync(VIDEOS_DIR)) {
    if (f.startsWith(`${id}.`) && f !== `${name}.part`) fs.rmSync(path.join(VIDEOS_DIR, f), { force: true });
  }
  fs.renameSync(tmp, path.join(VIDEOS_DIR, name));
  return sendJson(res, 200, { item: patchItem(id, { videoFile: name, videoSent: true, jobError: '' }) });
}

// -------------------------------------------------------------------- API

async function handleApi(req, res, pathname) {
  if (pathname === '/api/health' && req.method === 'GET') {
    return sendJson(res, 200, { ok: true, items: items.length });
  }

  if (pathname === '/api/youtube/status' && req.method === 'GET') {
    const conns = youtube.connections();
    const channels = {};
    for (const c of TARGET_CHANNELS) channels[c] = conns[c] || { connected: false, channelTitle: '' };
    return sendJson(res, 200, {
      configured: youtube.isConfigured(),
      redirectUri: `${PUBLIC_URL}/auth/google/callback`,
      channels,
      ytdlp: instagram.ytdlpVersion(),
      instagramCookies: Boolean(process.env.IG_COOKIES_FILE),
    });
  }

  if (pathname === '/api/youtube/disconnect' && req.method === 'POST') {
    const body = await readJsonBody(req);
    if (!TARGET_CHANNELS.includes(body.channel)) return sendJson(res, 400, { error: 'Unknown channel' });
    youtube.disconnect(body.channel);
    return sendJson(res, 200, { ok: true });
  }

  if (pathname === '/api/items' && req.method === 'GET') {
    const sorted = [...items].sort((a, b) => b.id - a.id);
    return sendJson(res, 200, { items: sorted });
  }

  if (pathname === '/api/items' && req.method === 'POST') {
    const body = await readJsonBody(req);
    const now = new Date().toISOString();
    const item = { id: nextId++, ...sanitise(body), createdAt: now, updatedAt: now };
    items.push(item);
    saveQueue();
    return sendJson(res, 201, { item });
  }

  const match = pathname.match(/^\/api\/items\/(\d+)(\/status|\/download|\/upload|\/publish|\/video)?$/);
  if (match) {
    const id = Number(match[1]);
    const index = items.findIndex((i) => i.id === id);
    if (index === -1) return sendJson(res, 404, { error: 'Item not found' });

    const action = match[2] && match[2].slice(1);
    if (['download', 'upload', 'publish'].includes(action) && req.method === 'POST') {
      const problem = startJob(id, action);
      if (problem) return sendJson(res, 409, { error: problem });
      return sendJson(res, 202, { item: findItem(id) });
    }
    if (action === 'video' && (req.method === 'PUT' || req.method === 'POST')) {
      return receiveVideo(req, res, id);
    }

    if (match[2] === '/status' && (req.method === 'PATCH' || req.method === 'POST')) {
      const body = await readJsonBody(req);
      if (!STATUSES.includes(body.status)) {
        return sendJson(res, 400, { error: 'Invalid status', allowed: STATUSES });
      }
      items[index].status = body.status;
      if (typeof body.youtubeUrl === 'string') {
        items[index].youtubeUrl = cleanString(body.youtubeUrl, 500);
      }
      items[index].updatedAt = new Date().toISOString();
      saveQueue();
      return sendJson(res, 200, { item: items[index] });
    }

    if (req.method === 'PUT' || req.method === 'PATCH') {
      const body = await readJsonBody(req);
      items[index] = {
        ...items[index],
        ...sanitise(body, items[index]),
        id,
        updatedAt: new Date().toISOString(),
      };
      saveQueue();
      return sendJson(res, 200, { item: items[index] });
    }

    if (req.method === 'DELETE') {
      if (busy.has(id)) return sendJson(res, 409, { error: 'Wait for the running download/upload to finish first.' });
      instagram.deleteFiles(id, VIDEOS_DIR);
      items.splice(index, 1);
      saveQueue();
      return sendJson(res, 200, { ok: true });
    }
  }

  return sendJson(res, 404, { error: 'Unknown API route' });
}

// ------------------------------------------------------------ google oauth

function redirect(res, location) {
  res.writeHead(302, { Location: location, 'Cache-Control': 'no-store' });
  res.end();
}

async function handleGoogleAuth(res, url, pathname) {
  const redirectUri = `${PUBLIC_URL}/auth/google/callback`;

  if (pathname === '/auth/google') {
    const channel = url.searchParams.get('channel');
    if (!TARGET_CHANNELS.includes(channel)) return sendJson(res, 400, { error: 'Unknown channel' });
    if (!youtube.isConfigured()) return sendJson(res, 400, { error: 'GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET are not set.' });
    return redirect(res, youtube.authUrl(channel, redirectUri));
  }

  if (pathname === '/auth/google/callback') {
    const code = url.searchParams.get('code');
    const state = url.searchParams.get('state');
    if (url.searchParams.get('error') || !code || !state) {
      return redirect(res, `/?connect_error=${encodeURIComponent(url.searchParams.get('error') || 'cancelled')}`);
    }
    try {
      const done = await youtube.handleCallback(code, state, redirectUri);
      return redirect(res, `/?connected=${encodeURIComponent(done.channel)}`);
    } catch (err) {
      return redirect(res, `/?connect_error=${encodeURIComponent(err.message)}`);
    }
  }

  return sendJson(res, 404, { error: 'Not found' });
}

// ----------------------------------------------------------------- server

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = decodeURIComponent(url.pathname);

    if (!isAuthorised(req)) {
      res.writeHead(401, {
        'WWW-Authenticate': 'Basic realm="Reels to Shorts"',
        'Content-Type': 'text/plain; charset=utf-8',
      });
      return res.end('Authentication required');
    }

    if (pathname.startsWith('/auth/google') && req.method === 'GET') {
      return await handleGoogleAuth(res, url, pathname);
    }
    if (pathname.startsWith('/api/')) {
      return await handleApi(req, res, pathname);
    }
    if (req.method === 'GET' || req.method === 'HEAD') {
      return serveStatic(req, res, pathname);
    }
    return sendJson(res, 405, { error: 'Method not allowed' });
  } catch (err) {
    console.error(err);
    return sendJson(res, 400, { error: err.message || 'Bad request' });
  }
});

server.listen(PORT, () => {
  console.log(`Reels to Shorts running at http://localhost:${PORT}`);
  console.log(AUTH_ENABLED ? 'Basic Auth: enabled' : 'Basic Auth: off (set BASIC_AUTH_USER + BASIC_AUTH_PASS to enable)');
});
