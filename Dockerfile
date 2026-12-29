FROM node:20-alpine

WORKDIR /app

COPY package.json ./
COPY server.js ./
COPY public ./public
COPY data/.gitkeep ./data/.gitkeep

ENV PORT=3000
EXPOSE 3000

# Run as the built-in non-root user; make data writable for queue.json
RUN chown -R node:node /app
USER node

CMD ["node", "server.js"]
