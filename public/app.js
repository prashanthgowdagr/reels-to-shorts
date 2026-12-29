'use strict';

/* Reels to Shorts frontend — talks to the JSON API in server.js. */

const $ = (id) => document.getElementById(id);

const CHANNEL_LABELS = {
  prashanthgowdagr: "Prashanth's day out (@prashanthgowdagr)",
  pgrsentertainment: "PGR's Entertainment (@pgrsentertainment)",
};

let items = [];
let activeFilter = 'all';

// ---------------------------------------------------------- niche helper

const NICHES = {
  'karnataka-travel': {
    titles: (t) => [
      `${t} — Worth Every Step? ⛰️ #shorts`,
      `POV: ${t} in Karnataka 🌧️ #shorts`,
      `${t} | Hidden Gem of Karnataka 💚 #shorts`,
    ],
    description: (t) =>
      `${t} — one of those Karnataka days that stays with you. Mud on the shoes, wind in the face, and a view worth every step.\n\nWould you trek here, or is this too much adventure? Tell me in the comments 👇\n\nFollow for more Karnataka treks, waterfalls and village life.\n\n#shorts #karnataka #trekking #westernghats #monsoon #travelindia`,
    tags: (t) =>
      `${t.toLowerCase()}, karnataka, karnataka tourism, trekking, western ghats, monsoon trek, waterfalls of karnataka, travel india, shorts`,
  },
  'cricket-rcb': {
    titles: (t) => [
      `${t} 🔥 Ee Sala Cup Namde? #shorts`,
      `${t} | RCB Fans, Watch This! ❤️ #shorts`,
      `This ${t} Moment Broke the Internet 🏏 #shorts`,
    ],
    description: (t) =>
      `${t} — RCB fans, this one is for you! ❤️\n\nEe sala cup namde? Yes or no — tell me in the comments 👇\n\nFollow for more cricket and IPL Shorts.\n\n#shorts #rcb #ipl #cricket #viratkohli #eesalacupnamde`,
    tags: (t) =>
      `${t.toLowerCase()}, rcb, royal challengers bengaluru, ipl, cricket, virat kohli, ee sala cup namde, cricket shorts, shorts`,
  },
  'fronx-cars': {
    titles: (t) => [
      `${t} 🚗 Fronx Diaries #shorts`,
      `${t} | Maruti Fronx in Real Life #shorts`,
      `Would You Drive Here? ${t} 🛣️ #shorts`,
    ],
    description: (t) =>
      `${t} with the Fronx 🚗\n\nFronx owners — how is your mileage on drives like this? Tell me in the comments 👇\n\nFollow for more Fronx drives and road trips.\n\n#shorts #fronx #marutifronx #carsofinstagram #roadtrip #suv`,
    tags: (t) =>
      `${t.toLowerCase()}, maruti fronx, fronx, fronx diaries, car shorts, road trip india, suv, shorts`,
  },
  'food-sweets': {
    titles: (t) => [
      `Hand-Made ${t} 😍 Would You Try It? #shorts`,
      `${t} | Traditional Taste, Made With Love #shorts`,
      `This ${t} Looks Too Good to Eat 🤤 #shorts`,
    ],
    description: (t) =>
      `${t}, made the traditional way 😍\n\nRate this from 1 to 10 in the comments 👇 And tell me — homemade or shop-bought?\n\nFollow for more Indian food and festival sweets.\n\n#shorts #indianfood #mithai #foodshorts #traditionalfood`,
    tags: (t) =>
      `${t.toLowerCase()}, indian sweets, mithai, indian food, food shorts, traditional sweets, homemade, shorts`,
  },
  'bengaluru-life': {
    titles: (t) => [
      `${t} | Bengaluru Evenings 🌆 #shorts`,
      `POV: ${t} in Bengaluru #shorts`,
      `${t} — This City Hits Different 💛 #shorts`,
    ],
    description: (t) =>
      `${t} — Bengaluru life, one evening at a time 🌆\n\nWhich part of Bengaluru is this? Guess in the comments 👇\n\nFollow for more Bengaluru days out.\n\n#shorts #bengaluru #bangalore #bengalurudiaries #citylife`,
    tags: (t) =>
      `${t.toLowerCase()}, bengaluru, bangalore, bengaluru diaries, city life, karnataka, shorts`,
  },
};

function draftMetadata() {
  const topic = $('f-topic').value.trim() || 'My Reel';
  const niche = NICHES[$('f-niche').value] || NICHES['karnataka-travel'];
  const titles = niche.titles(topic);

  const box = $('title-options');
  box.innerHTML = '';
  const intro = document.createElement('p');
  intro.textContent = 'Pick a title (or edit the one below):';
  box.appendChild(intro);
  titles.forEach((title) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn title-option';
    btn.textContent = title;
    btn.addEventListener('click', () => {
      $('f-title').value = title;
      updateCounts();
    });
    box.appendChild(btn);
  });
  box.hidden = false;

  $('f-title').value = titles[0];
  $('f-description').value = niche.description(topic);
  $('f-tags').value = niche.tags(topic);
  updateCounts();
}

// ------------------------------------------------------------------ form

function updateCounts() {
  const title = $('f-title').value;
  $('title-count').textContent = `(${title.length}/100 chars${title.length > 100 ? ' — long titles get cut off' : ''})`;
  $('description-count').textContent = `(${$('f-description').value.length} chars)`;
  const tags = $('f-tags').value.split(',').map((t) => t.trim()).filter(Boolean);
  $('tags-count').textContent = `(${tags.length} tags)`;
}

function formData(status) {
  return {
    instagramUrl: $('f-instagramUrl').value.trim(),
    sourceAccount: $('f-sourceAccount').value,
    targetChannel: $('f-targetChannel').value,
    topic: $('f-topic').value.trim(),
    niche: $('f-niche').value,
    title: $('f-title').value.trim(),
    description: $('f-description').value.trim(),
    tags: $('f-tags').value.trim(),
    visibility: $('f-visibility').value,
    scheduledAt: $('f-scheduledAt').value || null,
    videoSent: $('f-videoSent').checked,
    status,
  };
}

function resetForm() {
  $('item-form').reset();
  $('f-id').value = '';
  $('title-options').hidden = true;
  $('cancel-edit-btn').hidden = true;
  $('add-heading').textContent = 'Add a reel';
  updateCounts();
}

function fillForm(item) {
  $('f-id').value = item.id;
  $('f-instagramUrl').value = item.instagramUrl || '';
  $('f-sourceAccount').value = item.sourceAccount;
  $('f-targetChannel').value = item.targetChannel;
  $('f-topic').value = item.topic || '';
  $('f-niche').value = item.niche;
  $('f-title').value = item.title || '';
  $('f-description').value = item.description || '';
  $('f-tags').value = item.tags || '';
  $('f-visibility').value = item.visibility;
  $('f-scheduledAt').value = item.scheduledAt ? item.scheduledAt.slice(0, 16) : '';
  $('f-videoSent').checked = Boolean(item.videoSent);
  $('cancel-edit-btn').hidden = false;
  $('add-heading').textContent = 'Edit queued reel';
  updateCounts();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

async function saveItem(status) {
  const id = $('f-id').value;
  const payload = formData(status);
  if (!payload.instagramUrl && !payload.topic && !payload.title) {
    $('form-message').textContent = 'Add at least a reel URL or a topic first.';
    return;
  }
  const res = await fetch(id ? `/api/items/${id}` : '/api/items', {
    method: id ? 'PUT' : 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    $('form-message').textContent = 'Could not save. Check the server is running.';
    return;
  }
  $('form-message').textContent = status === 'ready' ? 'Saved and marked ready to post ✅' : 'Saved as draft ✅';
  resetForm();
  await loadItems();
}

// ----------------------------------------------------------------- queue

function escapeHtml(s) {
  return String(s ?? '')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

function statusButtons(item) {
  const btn = (status, label) =>
    `<button type="button" class="btn btn-small" data-action="status" data-status="${status}" data-id="${item.id}">${label}</button>`;
  switch (item.status) {
    case 'draft': return btn('ready', 'Mark ready');
    case 'ready': return btn('posting', 'Start posting') + btn('draft', 'Back to draft');
    case 'posting': return btn('posted', 'Mark posted') + btn('failed', 'Mark failed');
    case 'failed': return btn('ready', 'Retry (mark ready)');
    case 'posted': return '';
    default: return '';
  }
}

function renderQueue() {
  const query = $('search').value.trim().toLowerCase();
  const visible = items.filter((item) => {
    if (activeFilter !== 'all' && item.status !== activeFilter) return false;
    if (!query) return true;
    const haystack = `${item.title} ${item.topic} ${item.tags} ${item.instagramUrl}`.toLowerCase();
    return haystack.includes(query);
  });

  $('queue-count').textContent = `(${items.length} total)`;
  $('queue-empty').hidden = visible.length > 0;
  if (items.length > 0 && visible.length === 0) {
    $('queue-empty').textContent = 'Nothing matches this filter/search.';
  }

  $('queue-list').innerHTML = visible.map((item) => `
    <article class="queue-item">
      <h3>${escapeHtml(item.title || item.topic || 'Untitled reel')}
        <span class="pill pill-${escapeHtml(item.status)}">${escapeHtml(item.status)}</span></h3>
      <p class="meta">
        @${escapeHtml(item.sourceAccount)} → ${escapeHtml(CHANNEL_LABELS[item.targetChannel] || item.targetChannel)}
        · ${escapeHtml(item.visibility)} · Not Made for Kids
        ${item.scheduledAt ? `· scheduled ${escapeHtml(item.scheduledAt.replace('T', ' '))}` : ''}
        ${item.videoSent ? '· video file available' : '· video file not sent yet'}
      </p>
      ${item.instagramUrl ? `<p class="meta">Reel: <a href="${escapeHtml(item.instagramUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(item.instagramUrl)}</a></p>` : ''}
      ${item.youtubeUrl ? `<p class="meta">YouTube: <a href="${escapeHtml(item.youtubeUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(item.youtubeUrl)}</a></p>` : ''}
      ${item.description ? `<p class="desc">${escapeHtml(item.description)}</p>` : ''}
      ${item.tags ? `<p class="tags">${escapeHtml(item.tags)}</p>` : ''}
      <div class="item-actions">
        ${statusButtons(item)}
        <button type="button" class="btn btn-small" data-action="edit" data-id="${item.id}">Edit</button>
        <button type="button" class="btn btn-small btn-danger" data-action="delete" data-id="${item.id}">Delete</button>
      </div>
    </article>`).join('');
}

async function loadItems() {
  const res = await fetch('/api/items');
  const data = await res.json();
  items = data.items || [];
  renderQueue();
}

async function setStatus(id, status) {
  let youtubeUrl;
  if (status === 'posted') {
    youtubeUrl = window.prompt('Paste the YouTube Shorts link (optional):', '') || '';
  }
  await fetch(`/api/items/${id}/status`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status, youtubeUrl }),
  });
  await loadItems();
}

// ---------------------------------------------------------------- events

$('draft-btn').addEventListener('click', draftMetadata);
['f-title', 'f-description', 'f-tags'].forEach((id) => $(id).addEventListener('input', updateCounts));
$('item-form').addEventListener('submit', (e) => { e.preventDefault(); saveItem('draft'); });
$('save-ready-btn').addEventListener('click', () => saveItem('ready'));
$('cancel-edit-btn').addEventListener('click', resetForm);
$('search').addEventListener('input', renderQueue);

$('filters').addEventListener('click', (e) => {
  const chip = e.target.closest('[data-filter]');
  if (!chip) return;
  activeFilter = chip.dataset.filter;
  document.querySelectorAll('#filters .chip').forEach((c) =>
    c.classList.toggle('chip-active', c === chip));
  renderQueue();
});

$('queue-list').addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-action]');
  if (!btn) return;
  const id = Number(btn.dataset.id);
  const item = items.find((i) => i.id === id);
  if (btn.dataset.action === 'status') await setStatus(id, btn.dataset.status);
  if (btn.dataset.action === 'edit' && item) fillForm(item);
  if (btn.dataset.action === 'delete') {
    if (!window.confirm(`Delete "${item?.title || item?.topic || 'this item'}" from the queue?`)) return;
    await fetch(`/api/items/${id}`, { method: 'DELETE' });
    await loadItems();
  }
});

updateCounts();
loadItems().catch(() => {
  $('queue-empty').textContent = 'Could not load the queue — is the server running?';
});
