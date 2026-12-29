# Reels to Shorts

A small self-hosted app to **queue Instagram reels and prepare them as YouTube Shorts**: draft titles, descriptions and tags by niche, pick the target channel, and track each item from draft → ready → posting → posted.

Built for two Instagram accounts (`@prashanth_gowda_gr`, `@fronx_diaries`) and two YouTube channels (Prashanth's day out `@prashanthgowdagr`, PGR's Entertainment `@pgrsentertainment`) — edit the options in `public/index.html` and `server.js` if yours differ.

**How it works:** paste a reel URL, pick the YouTube channel, press **Post to YouTube now**. The app downloads the reel with [`yt-dlp`](https://github.com/yt-dlp/yt-dlp), reuses the Instagram caption as the description and its `#hashtags` as the tags (anything you type yourself wins), then uploads it to your channel as a Short, marked **Not Made for Kids**. A schedule time uploads it as private and lets YouTube publish it at that time.

> Only post reels you own or have rights to. Downloading from Instagram may breach its terms and re-uploading other people's content can bring copyright claims — this tool is meant for your own two accounts. If Instagram blocks the download, upload your original video file instead (button on each queue item); that is also the best quality, with no watermark.

## One-time setup

You need three things: Node 18+, `yt-dlp` (+ `ffmpeg`), and a Google OAuth client.

```bash
pip install -U yt-dlp        # and install ffmpeg from your package manager
```

### YouTube setup (Google Cloud, ~10 minutes)

1. Go to <https://console.cloud.google.com/> → create a project.
2. **APIs & Services → Library** → enable **YouTube Data API v3**.
3. **APIs & Services → OAuth consent screen** → External → fill the basics, add the scopes `youtube.upload` and `youtube.readonly`, and add your Google account as a **test user**.
4. **Credentials → Create credentials → OAuth client ID → Web application**. Under *Authorised redirect URIs* add `http://localhost:3000/auth/google/callback` (and, when hosted, `https://YOUR-DOMAIN/auth/google/callback`). Copy the client ID and secret.
5. Start the app with them:
   ```bash
   GOOGLE_CLIENT_ID=xxx GOOGLE_CLIENT_SECRET=yyy node server.js
   ```
6. In the app, click **Connect** next to each channel. In Google's account chooser pick the account/**channel** that owns that YouTube channel (brand channels show up as separate entries). The box then shows "Connected as <channel name>" — check it's the right one.

**Three things that commonly bite:**
- **Testing-mode tokens expire after 7 days.** On the OAuth consent screen click **Publish app** (it's fine to stay unverified for personal use; you'll click through a "Google hasn't verified this app" warning once per channel).
- **New API projects upload as private.** Google locks videos uploaded through the API by unverified projects to *private* until the project passes the [YouTube API compliance audit](https://support.google.com/youtube/contact/yt_api_form). Until then, uploads work but you must flip each video to public in YouTube Studio (title, description and tags are already filled in). Scheduled publishing is subject to the same lock.
- **Quota:** the default 10,000 units/day allows about **6 uploads a day** (1,600 units each).

### Instagram downloads
Instagram often rejects anonymous downloads. If you see "login required", export a `cookies.txt` (Netscape format, e.g. with a "Get cookies.txt" browser extension) from a browser logged in to Instagram and set `IG_COOKIES_FILE=/path/to/cookies.txt`. Use a throwaway/secondary login if you're worried about the account. Keep `yt-dlp` up to date (`pip install -U yt-dlp`) — Instagram breaks it regularly. The fallback is always the **Upload video file** button.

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
| `BASIC_AUTH_USER` + `BASIC_AUTH_PASS` | Optional. Set **both** to protect the whole app with HTTP Basic Auth. **Required in practice if you host it publicly** — anyone who can open the page can upload to your channels. |
| `GOOGLE_CLIENT_ID` + `GOOGLE_CLIENT_SECRET` | Google OAuth client for YouTube upload (see setup above). |
| `PUBLIC_URL` | Public base URL, used for the Google redirect (default `http://localhost:PORT`). Must be `https` when hosted. |
| `DATA_DIR` | Where `queue.json`, `tokens.json` and `videos/` are stored (default `./data`). Mount a persistent volume here. |
| `IG_COOKIES_FILE` | Optional cookies.txt so `yt-dlp` can read Instagram. |
| `YTDLP_PATH` | Optional path to the `yt-dlp` binary. |

Copy `.env.example` to `.env` for reference — note the server reads real environment variables, so on a host, set them in the host's dashboard; locally you can run e.g. `PORT=8080 BASIC_AUTH_USER=me BASIC_AUTH_PASS=secret node server.js`.

## Host it yourself

### Render / Railway / Fly.io
- Create a new **Web Service** from your GitHub repo.
- Needs `yt-dlp` + `ffmpeg` — easiest is to deploy the included **Dockerfile** rather than the plain Node runtime.
- Start command (non-Docker): `npm start`
- Set `BASIC_AUTH_USER`, `BASIC_AUTH_PASS`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `PUBLIC_URL` in the environment settings, and register `PUBLIC_URL/auth/google/callback` in Google Cloud.
- ⚠️ **Persistence warning:** free tiers on these hosts usually have an **ephemeral filesystem** — `data/queue.json` will be wiped on redeploy/restart. Attach a persistent disk/volume mounted at the app's `data/` directory if your plan allows, or host on a VPS (below) for a queue that survives.

### VPS (e.g. a small cloud server)
```bash
git clone <your-repo-url> reels-to-shorts
cd reels-to-shorts
pip install -U yt-dlp   # plus ffmpeg
BASIC_AUTH_USER=me BASIC_AUTH_PASS=secret PORT=3000 \
PUBLIC_URL=https://your-domain GOOGLE_CLIENT_ID=xxx GOOGLE_CLIENT_SECRET=yyy node server.js
```
Put it behind a reverse proxy (Caddy/Nginx) for HTTPS, and use a process manager (`pm2`, `systemd`) to keep it running. The JSON file on the VPS disk persists normally.

### Docker
```bash
docker build -t reels-to-shorts .
docker run -p 3000:3000 \
  -e BASIC_AUTH_USER=me -e BASIC_AUTH_PASS=secret \
  -e GOOGLE_CLIENT_ID=xxx -e GOOGLE_CLIENT_SECRET=yyy \
  -e PUBLIC_URL=http://localhost:3000 \
  -v reels-data:/app/data \
  reels-to-shorts
```
The named volume keeps the queue, the YouTube connection and downloaded videos across restarts. (Note: this Dockerfile hasn't been build-tested yet; if the `pip` step fails, tell me the error.)

## API

| Method | Route | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | Health check + item count |
| `GET` | `/api/items` | List queue (newest first) |
| `POST` | `/api/items` | Add an item |
| `PUT` | `/api/items/:id` | Edit an item |
| `PATCH` | `/api/items/:id/status` | Set status (`draft`/`ready`/`posting`/`posted`/`failed`), optional `youtubeUrl` |
| `POST` | `/api/items/:id/download` | Download the reel + caption in the background |
| `POST` | `/api/items/:id/upload` | Upload the downloaded video to YouTube in the background |
| `POST` | `/api/items/:id/publish` | Download (if needed) then upload |
| `PUT` | `/api/items/:id/video` | Upload your own video file (raw body, `X-Filename: clip.mp4`) |
| `GET` | `/api/youtube/status` | Connection status per channel, yt-dlp version |
| `DELETE` | `/api/items/:id` | Remove an item |

## Project layout

```
server.js          Zero-dependency Node server (static files + JSON API + jobs + optional Basic Auth)
lib/instagram.js   yt-dlp wrapper: download reel, caption -> description/tags
lib/youtube.js     Google OAuth + YouTube resumable upload (plain fetch, no SDK)
public/index.html  Page markup
public/styles.css  Mobile-first styles (no external fonts/CDNs)
public/app.js      Frontend logic + niche metadata helper
data/               queue.json, tokens.json (YouTube refresh tokens), videos/ — all gitignored
Dockerfile         Container build
```

## Niches in the metadata helper

Karnataka travel/trekking · Cricket/RCB · Fronx/cars · Food/sweets · Bengaluru life. Each drafts three title options, a description ending in a comment question, and a tag set — all fully editable before saving.

## License

MIT
