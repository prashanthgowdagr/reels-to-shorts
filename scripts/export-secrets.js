'use strict';
/**
 * One-time helper: copy the YouTube refresh tokens you obtained by running the
 * local app and clicking "Connect" into GitHub Actions secrets.
 *
 *   node scripts/export-secrets.js OWNER/REPO
 *
 * Needs the GitHub CLI (`gh auth login` done). Token values are piped to
 * `gh secret set` over stdin — they are never printed or put on a command line.
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const repo = process.argv[2];
if (!/^[\w.-]+\/[\w.-]+$/.test(repo || '')) {
  console.error('Usage: node scripts/export-secrets.js OWNER/REPO');
  process.exit(2);
}
const file = path.join(process.env.DATA_DIR || path.join(__dirname, '..', 'data'), 'tokens.json');
let tokens;
try { tokens = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {
  console.error(`Could not read ${file}. Run the local app, click Connect for each channel, then retry.`);
  process.exit(1);
}

let failed = false;
for (const channel of ['prashanthgowdagr', 'pgrsentertainment']) {
  const rt = tokens[channel] && tokens[channel].refresh_token;
  const name = `YT_REFRESH_TOKEN_${channel.toUpperCase()}`;
  if (!rt) { console.log(`- ${channel}: not connected locally, skipped`); continue; }
  const r = spawnSync('gh', ['secret', 'set', name, '--repo', repo], { input: rt, encoding: 'utf8' });
  if (r.status === 0) console.log(`✓ ${name} saved to ${repo}`);
  else { failed = true; console.error(`✗ ${name}: ${(r.stderr || r.error || '').toString().trim()}`); }
}
process.exit(failed ? 1 : 0);
