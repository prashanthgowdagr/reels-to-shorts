# Project rules for Claude / contributors

**`prod` is the only branch for this app.** All development, fixes and new features go to `prod`
(directly or through a pull request *into* `prod`). Never target, merge into, or push to `main`.
`main` is intentionally left as the old self-hosted version and `claude/adoring-cannon-ly5um8` as its
archive; neither is maintained. Do not create or merge PRs against `main`.

## What this is
A static page (`docs/`, GitHub Pages) that triggers GitHub Actions workflows via `workflow_dispatch`.
`.github/workflows/post-short.yml` downloads an Instagram reel with yt-dlp and uploads it to YouTube
as a Short (`scripts/post.js`, `lib/instagram.js`, `lib/youtube.js`). `check-setup.yml` verifies the setup.

## Rules when changing things
- Run `node --test` before every push (CI runs it on Node 20 plus `actionlint`). Add a test for every new behaviour; `tests/e2e.test.js` shows how to run the scripts against the fake yt-dlp and mock Google server.
- Zero npm dependencies. Node 18+ built-ins only (`fetch`, `node:test`).
- Workflow inputs must reach scripts through `env:`, never interpolated into `run:` shell text (injection).
- Never print secrets or refresh tokens. `scripts/connect.js` pipes the token to `gh secret set` over stdin.
- `docs/history.json` is written by the workflow; don't hand-edit it.
- Anything in `docs/` is public. Never put tokens or private data there.
- Repo settings, Pages, secrets and variables cannot be changed from Claude's sandbox; document the manual step in README.md instead.
