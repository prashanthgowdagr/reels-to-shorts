# Reels to Shorts

A small self-hosted app to **queue Instagram reels and prepare them as YouTube Shorts**: draft titles, descriptions and tags by niche, pick the target channel, and track each item from draft → ready → posting → posted.

Built for two Instagram accounts (`@prashanth_gowda_gr`, `@fronx_diaries`) and two YouTube channels (Prashanth's day out `@prashanthgowdagr`, PGR's Entertainment `@pgrsentertainment`) — edit the options in `public/index.html` and `server.js` if yours differ.

> **Honest note on posting:** this app queues and prepares each Short. It does **not** publish to YouTube by itself — YouTube uploads need your Google sign-in. Upload in YouTube Studio (manually, or via Muse with your approval) using the exact title/description/tags saved here, set audience to **Not Made for Kids**, then mark the item Posted and paste the YouTube link. Only post reels you own or have rights to; the original video file beats a watermarked Instagram download.

## Run locally

Requires Node.js 18+. No dependencies, nothing to install.

```bash
node server.js
# or
npm start
```

Open http://localhost:3000

Your queue is saved in `data/queue.json` (created on first save, gitignored).

## Configuration

| Env var | Purpose |
| --- | --- |
| `PORT` | Port to listen on (default `3000`). Most hosts set this for you. |
| `BASIC_AUTH_USER` + `BASIC_AUTH_PASS` | Optional. Set **both** to protect the whole app with HTTP Basic Auth. Strongly recommended if you host it publicly. |

Copy `.env.example` to `.env` for reference — note the server reads real environment variables, so on a host, set them in the host's dashboard; locally you can run e.g. `PORT=8080 BASIC_AUTH_USER=me BASIC_AUTH_PASS=secret node server.js`.

## Host it yourself

### Render / Railway / Fly.io
- Create a new **Web Service** from your GitHub repo.
- Build command: *(none needed)* — Start command: `npm start`
- Set `BASIC_AUTH_USER` and `BASIC_AUTH_PASS` in the environment settings.
- ⚠️ **Persistence warning:** free tiers on these hosts usually have an **ephemeral filesystem** — `data/queue.json` will be wiped on redeploy/restart. Attach a persistent disk/volume mounted at the app's `data/` directory if your plan allows, or host on a VPS (below) for a queue that survives.

### VPS (e.g. a small cloud server)
```bash
git clone <your-repo-url> reels-to-shorts
cd reels-to-shorts
BASIC_AUTH_USER=me BASIC_AUTH_PASS=secret PORT=3000 node server.js
```
Put it behind a reverse proxy (Caddy/Nginx) for HTTPS, and use a process manager (`pm2`, `systemd`) to keep it running. The JSON file on the VPS disk persists normally.

### Docker
```bash
docker build -t reels-to-shorts .
docker run -p 3000:3000 \
  -e BASIC_AUTH_USER=me -e BASIC_AUTH_PASS=secret \
  -v reels-data:/app/data \
  reels-to-shorts
```
The named volume keeps `data/queue.json` across container restarts.

## API

| Method | Route | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | Health check + item count |
| `GET` | `/api/items` | List queue (newest first) |
| `POST` | `/api/items` | Add an item |
| `PUT` | `/api/items/:id` | Edit an item |
| `PATCH` | `/api/items/:id/status` | Set status (`draft`/`ready`/`posting`/`posted`/`failed`), optional `youtubeUrl` |
| `DELETE` | `/api/items/:id` | Remove an item |

## Project layout

```
server.js          Zero-dependency Node server (static files + JSON API + optional Basic Auth)
public/index.html  Page markup
public/styles.css  Mobile-first styles (no external fonts/CDNs)
public/app.js      Frontend logic + niche metadata helper
data/queue.json    Your queue (gitignored, created at runtime)
Dockerfile         Container build
```

## Niches in the metadata helper

Karnataka travel/trekking · Cricket/RCB · Fronx/cars · Food/sweets · Bengaluru life. Each drafts three title options, a description ending in a comment question, and a tag set — all fully editable before saving.

## License

MIT
