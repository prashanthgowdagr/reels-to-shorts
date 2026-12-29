# Reels to Shorts (`prod` branch)

Paste an Instagram reel link on a static page (GitHub Pages). A GitHub Action downloads the reel with [`yt-dlp`](https://github.com/yt-dlp/yt-dlp), reuses its **caption as the description** and its **#hashtags as tags**, and uploads it to your YouTube channel as a Short (marked *Not Made for Kids*). No server to run or pay for.

```
Pages page (docs/) --workflow_dispatch API--> Action: yt-dlp download -> YouTube upload
        ^                                              |
        +------- run status + docs/history.json <------+
```

**This branch (`prod`) is the only branch used for this app.** Settings below assume `prod` is the repo's default branch.

> Only post reels you own or have rights to. Downloading from Instagram may breach its terms, and re-uploading other people's content can bring copyright claims.

## Setup (one time)

### 1. Make `prod` the working branch
- Repo **Settings → Branches → Default branch → `prod`**. GitHub only registers `workflow_dispatch` workflows from the default branch, so this matters.
- Repo **Settings → Pages →** Source: *Deploy from a branch*, branch `prod`, folder `/docs`. The page will be `https://OWNER.github.io/REPO/`.

### 2. Google Cloud (about 10 minutes)
1. <https://console.cloud.google.com/> → create a project → **APIs & Services → Library** → enable **YouTube Data API v3**.
2. **OAuth consent screen** → External → add scopes `youtube.upload` and `youtube.readonly` → add your Google account as a test user → then click **Publish app** (otherwise refresh tokens die after 7 days; unverified is fine for personal use, you'll click through a warning once per channel).
3. **Credentials → Create credentials → OAuth client ID → Application type: Desktop app.** Copy the client ID and secret.

### 3. Repo variables and secrets
**Settings → Secrets and variables → Actions**

| Kind | Name | Value |
| --- | --- | --- |
| Variable | `GOOGLE_CLIENT_ID` | OAuth client ID (not secret) |
| Secret | `GOOGLE_CLIENT_SECRET` | OAuth client secret |
| Secret | `IG_COOKIES` | *(strongly advised)* contents of a Netscape `cookies.txt` from a browser logged in to Instagram |
| Variable | `DEFAULT_VISIBILITY` | *(optional)* `public`, `unlisted` or `private` |

### 4. Connect each YouTube channel (on your own computer)
Needs Node 18+ and the GitHub CLI (`gh auth login`). For each channel:
```bash
GOOGLE_CLIENT_ID=xxx GOOGLE_CLIENT_SECRET=yyy node scripts/connect.js prashanthgowdagr OWNER/REPO
GOOGLE_CLIENT_ID=xxx GOOGLE_CLIENT_SECRET=yyy node scripts/connect.js pgrsentertainment OWNER/REPO
```
Open the printed link and, in Google's account chooser, pick the account/**channel** that owns that YouTube channel. The script prints the channel name it got (check it's the right one) and saves the refresh token straight into the secret `YT_REFRESH_TOKEN_<CHANNEL>` without ever displaying it.

### 5. GitHub token for the page
GitHub → Settings → Developer settings → **Fine-grained personal access tokens** → *Only select repositories* → this repo → permission **Actions: Read and write** (nothing else). Open your Pages site, enter the repo name, branch `prod` and the token under "Connection to GitHub". The token stays in that browser's localStorage and is sent only to `api.github.com`.

### 6. Check it works
Before the first real post: on the Pages site press **Run setup check** (or Actions tab → *Check setup* → Run workflow; paste a reel URL there to also test Instagram). It prints a ✅/⚠️/❌ list: Google client set, each channel's token works **and which YouTube channel it posts to**, yt-dlp installed, Instagram cookies present, and (with a URL) whether Instagram lets GitHub's servers in. Fix any ❌ before posting.

## Use it
Paste a reel URL → pick the channel → **Download & post to YouTube**. Optional: visibility, a publish time, or your own title/description/tags (blank = use the Instagram caption). Progress appears under "Recent runs"; the YouTube link shows about a minute after the run finishes. You can also start it from the repo's **Actions** tab (*Run workflow*).

## Honest limits
- **Instagram blocks GitHub's servers.** Runners use datacenter IPs, which Instagram rejects far more than home connections. Expect "login required" without `IG_COOKIES`, and even with it downloads can fail, and using an account's cookies from a datacenter can get it flagged. There is no "upload your own file" fallback in this branch. The full self-hosted server version (runs from your own IP, has a file-upload fallback) lives on the `claude/adoring-cannon-ly5um8` branch.
- **The repo is public, so Action logs and run titles are public** (reel URLs, titles, YouTube links). Secrets are masked in logs. Private repos work too, but Pages then needs a paid plan.
- **YouTube rules:** videos uploaded by an *unverified* API project are forced to **private** until it passes Google's [API compliance audit](https://support.google.com/youtube/contact/yt_api_form) (you can flip them to public in YouTube Studio meanwhile). Default quota is ~6 uploads/day. If a token is revoked, rerun `scripts/connect.js` for that channel.
- Anyone holding a token with *Actions: write* on this repo can post to your channels. Keep it to this repo; rotate it if leaked.
- The result is committed to `docs/history.json` after each run. If you protect `prod` against direct pushes that step fails harmlessly (the upload still happened).
- Shorts must be vertical and under 3 minutes for YouTube to classify them as Shorts; `#Shorts` is added to the description automatically.

## Working on this repo
`prod` is the only branch. Make changes on a feature branch and open a pull request **into `prod`** (or push to `prod`); CI (`.github/workflows/ci.yml`) runs syntax checks, `node --test` and `actionlint`. Run `npm test` locally first. See `CLAUDE.md` for the project rules.

## Layout
```
.github/workflows/post-short.yml   The workflow the page triggers (inputs go through env, never into the shell)
.github/workflows/check-setup.yml  One-click setup self-test (Google sign-in, yt-dlp, optional Instagram probe)
.github/workflows/ci.yml           Syntax + tests + actionlint on every push/PR to prod
tests/                             node:test unit + end-to-end tests (fake yt-dlp, mock Google)
docs/                              Static page for GitHub Pages (+ history.json written by the workflow)
scripts/post.js                    Download + upload in one shot (used by the workflow)
scripts/record.js                  Appends the outcome to docs/history.json
scripts/connect.js                 One-time Google sign-in -> GitHub secret
scripts/check.js                   Setup self-test used by check-setup.yml
lib/instagram.js                   yt-dlp wrapper, caption -> description/tags
lib/youtube.js                     Google OAuth + YouTube resumable upload (plain fetch, no dependencies)
```

## License
MIT
