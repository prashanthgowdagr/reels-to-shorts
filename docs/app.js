'use strict';

/* Static front-end: triggers the "post-short.yml" workflow with the GitHub REST API. */

const $ = (id) => document.getElementById(id);
const WORKFLOW = 'post-short.yml';
const API = 'https://api.github.com';
const KEY = 'reels-to-shorts-settings';

let settings = loadSettings();
let pollTimer = null;

function loadSettings() {
  try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; }
}
function saveSettings() { localStorage.setItem(KEY, JSON.stringify(settings)); }

function guessRepo() {
  // https://OWNER.github.io/REPO/  ->  OWNER/REPO
  const m = location.hostname.match(/^([^.]+)\.github\.io$/);
  const repo = location.pathname.split('/').filter(Boolean)[0];
  return m && repo ? `${m[1]}/${repo}` : '';
}

function escapeHtml(s) {
  return String(s ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

async function gh(path, options = {}) {
  const headers = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
  if (settings.token) headers.Authorization = `Bearer ${settings.token}`;
  if (options.body) headers['Content-Type'] = 'application/json';
  return fetch(`${API}${path}`, { ...options, headers: { ...headers, ...options.headers } });
}

function explain(res, body) {
  if (res.status === 401) return 'GitHub rejected the token (expired or mistyped).';
  if (res.status === 403) return 'The token lacks permission. It needs "Actions: Read and write" on this repository.' + (body.message ? ` (${body.message})` : '');
  if (res.status === 404) return 'Not found. Check the repo name, that the token covers this repo, and that the workflow file is merged into the default branch.';
  return body.message || `GitHub returned ${res.status}.`;
}

// -------------------------------------------------------------- settings

async function checkSettings() {
  const msg = $('s-msg');
  msg.className = 'form-message';
  if (!/^[\w.-]+\/[\w.-]+$/.test(settings.repo || '')) { msg.textContent = 'Enter the repository as owner/name.'; msg.classList.add('msg-bad'); return false; }
  if (!settings.token) { msg.textContent = 'Paste a token to be able to start runs.'; msg.classList.add('msg-bad'); return false; }
  const res = await gh(`/repos/${settings.repo}`);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) { msg.textContent = explain(res, body); msg.classList.add('msg-bad'); return false; }
  saveSettings();
  const wf = await gh(`/repos/${settings.repo}/actions/workflows/${WORKFLOW}`);
  const br = await gh(`/repos/${settings.repo}/branches/${encodeURIComponent(settings.branch)}`);
  if (br.status === 404) {
    msg.textContent = `Branch "${settings.branch}" doesn't exist in ${body.full_name}.`;
    msg.classList.add('msg-bad');
    return false;
  }
  if (wf.status === 404) {
    // Token works, but GitHub doesn't know the workflow: it must be on the repo's default branch.
    msg.textContent = `Token OK, but GitHub doesn't list ${WORKFLOW} yet. Set "${settings.branch}" as the default branch (repo Settings → Branches) or merge the workflow into ${body.default_branch}.`;
    msg.classList.add('msg-bad');
    return true;
  }
  msg.textContent = `Connected to ${body.full_name} (${body.private ? 'private' : 'public'}), workflow branch ${settings.branch} ✅`;
  msg.classList.add('msg-ok');
  $('conn-summary').textContent = `— ${body.full_name}@${settings.branch}`;
  $('settings').open = false;
  return true;
}

$('s-save').addEventListener('click', async () => {
  settings.repo = $('s-repo').value.trim();
  settings.token = $('s-token').value.trim();
  settings.branch = $('s-branch').value.trim() || 'prod';
  saveSettings();
  if (await checkSettings()) refreshRuns();
});
$('s-check').addEventListener('click', async () => {
  settings.repo = $('s-repo').value.trim();
  settings.token = $('s-token').value.trim();
  settings.branch = $('s-branch').value.trim() || 'prod';
  saveSettings();
  const msg = $('s-msg');
  msg.className = 'form-message';
  const url = $('f-url').value.trim();
  const inputs = /instagram\.com\//i.test(url) ? { test_url: url } : {};
  const res = await dispatch('check-setup.yml', inputs);
  if (res.status === 204) {
    msg.innerHTML = `Setup check started ✅ — <a href="https://github.com/${escapeHtml(settings.repo)}/actions/workflows/check-setup.yml" target="_blank" rel="noopener noreferrer">open its result on GitHub</a> (about 30 seconds).`;
    msg.classList.add('msg-ok');
  } else {
    msg.textContent = explain(res, await res.json().catch(() => ({})));
    msg.classList.add('msg-bad');
  }
});
$('s-clear').addEventListener('click', () => {
  settings.token = '';
  saveSettings();
  $('s-token').value = '';
  $('conn-summary').textContent = '';
  $('s-msg').textContent = 'Token removed from this browser.';
});

// ------------------------------------------------------------------ post

function dispatch(workflowFile, inputs) {
  return gh(`/repos/${settings.repo}/actions/workflows/${workflowFile}/dispatches`, {
    method: 'POST',
    body: JSON.stringify({ ref: settings.branch || 'prod', inputs }),
  });
}

$('post-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const msg = $('post-msg');
  msg.className = 'form-message';
  if (!settings.token || !settings.repo) { msg.textContent = 'Fill in "Connection to GitHub" first.'; msg.classList.add('msg-bad'); $('settings').open = true; return; }

  const schedule = $('f-schedule').value ? new Date($('f-schedule').value).toISOString() : '';
  const inputs = {
    url: $('f-url').value.trim(),
    channel: $('f-channel').value,
    visibility: $('f-visibility').value,
    title: $('f-title').value.trim(),
    description: $('f-description').value.trim(),
    tags: $('f-tags').value.trim(),
    schedule,
  };
  // workflow_dispatch rejects empty-string inputs it doesn't know; drop blanks.
  for (const k of Object.keys(inputs)) if (inputs[k] === '') delete inputs[k];

  $('post-btn').disabled = true;
  const res = await dispatch(WORKFLOW, inputs);
  $('post-btn').disabled = false;
  if (res.status === 204) {
    msg.textContent = 'Started ✅ — it takes about a minute. Progress shows below.';
    msg.classList.add('msg-ok');
    $('f-url').value = '';
    setTimeout(refreshRuns, 3000);
  } else {
    const body = await res.json().catch(() => ({}));
    msg.textContent = explain(res, body);
    msg.classList.add('msg-bad');
  }
});

// ------------------------------------------------------------------ runs

function statusOf(run) {
  return run.status === 'completed' ? (run.conclusion || 'failure') : run.status; // queued | in_progress | success | failure…
}

async function refreshRuns() {
  clearTimeout(pollTimer);
  if (!/^[\w.-]+\/[\w.-]+$/.test(settings.repo || '')) return;
  const [runsRes, historyRes] = await Promise.all([
    gh(`/repos/${settings.repo}/actions/workflows/${WORKFLOW}/runs?per_page=10`),
    fetch(`history.json?t=${Date.now()}`).catch(() => null),
  ]);
  const note = $('runs-note');
  if (!runsRes.ok) {
    const body = await runsRes.json().catch(() => ({}));
    note.textContent = '';
    $('runs').innerHTML = `<p class="err">${escapeHtml(explain(runsRes, body))}</p>`;
    return;
  }
  const { workflow_runs: runs } = await runsRes.json();
  let history = [];
  try { if (historyRes && historyRes.ok) history = await historyRes.json(); } catch { /* none yet */ }
  const byRun = new Map(history.map((h) => [String(h.runId), h]));

  $('runs-empty').hidden = runs.length > 0;
  $('runs').innerHTML = runs.map((run) => {
    const st = statusOf(run);
    const rec = byRun.get(String(run.id));
    const label = st === 'in_progress' ? 'running' : st;
    return `<div class="run">
      <p><span class="pill pill-${escapeHtml(st)}">${escapeHtml(label)}</span> ${escapeHtml(run.display_title)}</p>
      ${rec && rec.title ? `<p>${escapeHtml(rec.title)}</p>` : ''}
      ${rec && rec.youtubeUrl ? `<p><a href="${escapeHtml(rec.youtubeUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(rec.youtubeUrl)}</a></p>` : ''}
      ${rec && rec.error ? `<p class="err">${escapeHtml(rec.error)}</p>` : ''}
      <p class="meta">${escapeHtml(new Date(run.created_at).toLocaleString())} ·
        <a href="${escapeHtml(run.html_url)}" target="_blank" rel="noopener noreferrer">view log</a></p>
    </div>`;
  }).join('');
  note.textContent = '(the YouTube link appears ~1 minute after a run finishes)';

  if (runs.some((r) => r.status !== 'completed')) pollTimer = setTimeout(refreshRuns, 8000);
}

// ------------------------------------------------------------------ init

$('s-repo').value = settings.repo || guessRepo();
$('s-token').value = settings.token || '';
$('s-branch').value = settings.branch || 'prod';
settings.repo = $('s-repo').value;
if (settings.token && settings.repo) {
  $('conn-summary').textContent = `— ${settings.repo}`;
  $('settings').open = false;
}
refreshRuns();
