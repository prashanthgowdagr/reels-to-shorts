'use strict';
/** Append result.json to docs/history.json (newest first, max 50) so the static page can show YouTube links. */
const fs = require('node:fs');
const file = process.env.HISTORY_FILE || 'docs/history.json';
const resultFile = process.env.RESULT_FILE || 'result.json';

if (!fs.existsSync(resultFile)) { console.log('No result.json — nothing to record.'); process.exit(0); }
const entry = JSON.parse(fs.readFileSync(resultFile, 'utf8'));
let history = [];
try { history = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* first run */ }
history = [entry, ...history.filter((h) => h.runId !== entry.runId)].slice(0, 50);
fs.mkdirSync(require('node:path').dirname(file), { recursive: true });
fs.writeFileSync(file, JSON.stringify(history, null, 2) + '\n');
console.log(`Recorded run ${entry.runId}: ${entry.status}`);
