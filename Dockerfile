FROM node:20-alpine

# yt-dlp downloads the reels; ffmpeg lets it merge/convert when needed.
# Installed from pip (not apk) so you get a recent yt-dlp — Instagram changes often.
# Rebuild with --no-cache now and then to pick up a fresh yt-dlp.
RUN apk add --no-cache python3 py3-pip ffmpeg \
 && pip install --no-cache-dir --break-system-packages yt-dlp

WORKDIR /app

COPY package.json ./
COPY server.js ./
COPY lib ./lib
COPY public ./public
COPY data/.gitkeep ./data/.gitkeep

ENV PORT=3000
EXPOSE 3000

# Run as the built-in non-root user; make data writable (queue, tokens, videos)
RUN chown -R node:node /app
USER node

CMD ["node", "server.js"]
