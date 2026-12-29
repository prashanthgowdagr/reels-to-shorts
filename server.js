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
 */

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PORT = Number(process.env.PORT) || 3000;
const AUTH_USER = process.env.BASIC_AUTH_USER || '';
const AUTH_PASS = process.env.BASIC_AUTH_PASS || '';
const AUTH_ENABLED = Boolean(AUTH_USER && AUTH_PASS);

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const DATA_FILE = path.join(ROOT, 'data', 'queue.json');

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
  if (!filePath.startsWith(PUBLIC_DIR)) {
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

// -------------------------------------------------------------------- API

async function handleApi(req, res, pathname) {
  if (pathname === '/api/health' && req.method === 'GET') {
    return sendJson(res, 200, { ok: true, items: items.length });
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

  const match = pathname.match(/^\/api\/items\/(\d+)(\/status)?$/);
  if (match) {
    const id = Number(match[1]);
    const index = items.findIndex((i) => i.id === id);
    if (index === -1) return sendJson(res, 404, { error: 'Item not found' });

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
      items.splice(index, 1);
      saveQueue();
      return sendJson(res, 200, { ok: true });
    }
  }

  return sendJson(res, 404, { error: 'Unknown API route' });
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
