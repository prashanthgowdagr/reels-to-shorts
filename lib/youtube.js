'use strict';
/**
 * YouTube upload via Google OAuth 2.0 + the YouTube Data API v3 (resumable upload).
 * Zero dependencies: uses Node's built-in fetch.
 *
 * Refresh tokens are held in memory (Actions) or a temp tokens.json (scripts/connect.js).
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { Readable } = require('node:stream');

const CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '';
const CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET || '';
// Base URLs are overridable only so the flow can be tested against a mock server.
const AUTH_URL = process.env.GOOGLE_AUTH_URL || 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = process.env.GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token';
const API_BASE = process.env.YT_API_BASE || 'https://www.googleapis.com';

const SCOPES = [
  'https://www.googleapis.com/auth/youtube.upload',
  'https://www.googleapis.com/auth/youtube.readonly', // only to show which channel got connected
].join(' ');

function isConfigured() {
  return Boolean(CLIENT_ID && CLIENT_SECRET);
}

// ------------------------------------------------------------ token storage

let tokensFile = '';
let tokens = {};

function init(dataDir) {
  tokensFile = path.join(dataDir, 'tokens.json');
  try {
    tokens = JSON.parse(fs.readFileSync(tokensFile, 'utf8'));
  } catch {
    tokens = {};
  }
}

function saveTokens() {
  if (!tokensFile) return; // headless mode (GitHub Actions): tokens live in memory only
  fs.mkdirSync(path.dirname(tokensFile), { recursive: true });
  const tmp = `${tokensFile}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(tokens, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, tokensFile);
}

/** Headless use (CI): trust a refresh token supplied from the environment. */
function setRefreshToken(channel, refreshToken) {
  tokens[channel] = { refresh_token: refreshToken };
}

function refreshTokenFor(channel) {
  return (tokens[channel] && tokens[channel].refresh_token) || '';
}

function connections() {
  const out = {};
  for (const [channel, t] of Object.entries(tokens)) {
    out[channel] = { connected: Boolean(t.refresh_token), channelTitle: t.channelTitle || '', channelId: t.channelId || '' };
  }
  return out;
}

function disconnect(channel) {
  delete tokens[channel];
  saveTokens();
}

// ------------------------------------------------------------------- OAuth

const pendingStates = new Map(); // state -> { channel, expires }

function authUrl(channel, redirectUri) {
  const state = crypto.randomBytes(16).toString('hex');
  pendingStates.set(state, { channel, expires: Date.now() + 10 * 60 * 1000 });
  const params = new URLSearchParams({
    client_id: CLIENT_ID,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: SCOPES,
    access_type: 'offline',          // we need a refresh token
    prompt: 'consent select_account', // always show the account/channel picker
    state,
  });
  return `${AUTH_URL}?${params}`;
}

async function tokenRequest(params) {
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, ...params }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error_description || data.error || `Google token error (${res.status})`);
    err.code = data.error;
    throw err;
  }
  return data;
}

async function handleCallback(code, state, redirectUri) {
  const pending = pendingStates.get(state);
  pendingStates.delete(state);
  if (!pending || pending.expires < Date.now()) throw new Error('Sign-in expired or invalid. Please try connecting again.');

  const data = await tokenRequest({ code, grant_type: 'authorization_code', redirect_uri: redirectUri });
  if (!data.refresh_token) throw new Error('Google did not return a refresh token. Remove the app at myaccount.google.com/permissions and connect again.');

  const entry = {
    refresh_token: data.refresh_token,
    access_token: data.access_token,
    expiry: Date.now() + (Number(data.expires_in) || 3600) * 1000,
  };
  try {
    const info = await apiGet('/youtube/v3/channels?part=snippet&mine=true', entry.access_token);
    const ch = info.items && info.items[0];
    if (ch) { entry.channelId = ch.id; entry.channelTitle = ch.snippet.title; }
  } catch { /* title is cosmetic */ }

  tokens[pending.channel] = entry;
  saveTokens();
  return { channel: pending.channel, channelTitle: entry.channelTitle || '' };
}

async function apiGet(pathAndQuery, accessToken) {
  const res = await fetch(`${API_BASE}${pathAndQuery}`, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!res.ok) throw new Error(`YouTube API error (${res.status})`);
  return res.json();
}

async function accessTokenFor(channel) {
  const t = tokens[channel];
  if (!t || !t.refresh_token) throw new Error(`The "${channel}" YouTube channel is not connected. Use Connect in the YouTube connections box first.`);
  if (t.access_token && t.expiry - 60_000 > Date.now()) return t.access_token;
  try {
    const data = await tokenRequest({ refresh_token: t.refresh_token, grant_type: 'refresh_token' });
    t.access_token = data.access_token;
    t.expiry = Date.now() + (Number(data.expires_in) || 3600) * 1000;
    saveTokens();
    return t.access_token;
  } catch (err) {
    if (err.code === 'invalid_grant') {
      throw new Error('Google revoked or expired the connection (this happens after 7 days if the OAuth app is still in "Testing" mode). Click Reconnect.');
    }
    throw err;
  }
}

// ------------------------------------------------------------------ upload

function cleanText(s) { return String(s || '').replace(/[<>]/g, ''); }

/** YouTube rejects tags containing "<>" or commas, and caps the total at ~500 chars. */
function buildTags(tags) {
  const list = (Array.isArray(tags) ? tags : String(tags || '').split(','))
    .map((t) => cleanText(t).trim().replace(/^#/, '').trim()).filter(Boolean);
  const out = [];
  let total = 0;
  for (const t of list) {
    const cost = t.length + (t.includes(' ') ? 2 : 0) + 1;
    if (total + cost > 480) break;
    out.push(t);
    total += cost;
  }
  return out;
}

/** Prove a stored refresh token works: refresh it and read the channel it belongs to. */
async function channelInfo(channel) {
  const accessToken = await accessTokenFor(channel);
  const info = await apiGet('/youtube/v3/channels?part=snippet&mine=true', accessToken);
  const ch = info.items && info.items[0];
  if (!ch) throw new Error('The signed-in Google account has no YouTube channel.');
  return { id: ch.id, title: ch.snippet.title };
}

const MIME = { '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.m4v': 'video/mp4' };

/**
 * Upload a video file as a Short.
 * item: { title, description, tags, visibility, scheduledAt }
 * Returns { id, url }.
 */
async function uploadShort(channel, filePath, item) {
  const accessToken = await accessTokenFor(channel);
  const size = fs.statSync(filePath).size;
  const mime = MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream';

  let title = cleanText(item.title).trim() || 'Untitled Short';
  let description = cleanText(item.description).trim();
  if (!/#shorts/i.test(`${title} ${description}`)) description = `${description}\n\n#Shorts`.trim();
  if (title.length > 100) title = `${title.slice(0, 99).trimEnd()}…`;

  const status = { privacyStatus: item.visibility || 'public', selfDeclaredMadeForKids: false };
  const when = item.scheduledAt ? new Date(item.scheduledAt) : null;
  if (when && !Number.isNaN(when.getTime()) && when.getTime() > Date.now() + 60_000) {
    status.privacyStatus = 'private'; // YouTube requires "private" + publishAt for scheduled videos
    status.publishAt = when.toISOString();
  }

  const body = {
    snippet: { title, description, tags: buildTags(item.tags), categoryId: '22' },
    status,
  };

  const init = await fetch(`${API_BASE}/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Length': String(size),
      'X-Upload-Content-Type': mime,
    },
    body: JSON.stringify(body),
  });
  if (!init.ok) throw new Error(await describeError(init));
  const location = init.headers.get('location');
  if (!location) throw new Error('YouTube did not return an upload URL.');

  const put = await fetch(location, {
    method: 'PUT',
    headers: { 'Content-Type': mime, 'Content-Length': String(size) },
    body: Readable.toWeb(fs.createReadStream(filePath)),
    duplex: 'half',
  });
  if (!put.ok) throw new Error(await describeError(put));
  const video = await put.json();
  if (!video.id) throw new Error('YouTube accepted the upload but returned no video id.');
  return { id: video.id, url: `https://www.youtube.com/shorts/${video.id}` };
}

async function describeError(res) {
  let detail = '';
  try {
    const j = await res.json();
    detail = (j.error && (j.error.message || (j.error.errors && j.error.errors[0] && j.error.errors[0].reason))) || '';
    const reason = j.error && j.error.errors && j.error.errors[0] && j.error.errors[0].reason;
    if (reason === 'quotaExceeded') detail = 'YouTube daily API quota used up (about 6 uploads/day by default). Try again tomorrow or request more quota.';
    if (reason === 'uploadLimitExceeded') detail = 'This channel hit YouTube’s daily upload limit.';
    if (reason === 'youtubeSignupRequired') detail = 'The connected Google account has no YouTube channel.';
  } catch { /* non-JSON body */ }
  return `YouTube upload failed (${res.status}): ${detail || res.statusText}`;
}

module.exports = { isConfigured, init, setRefreshToken, refreshTokenFor, channelInfo, connections, disconnect, authUrl, handleCallback, uploadShort, buildTags };
