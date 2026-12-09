FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production
ENV PORT=8080
WORKDIR /app
COPY services/drama-video-converter/package.json ./package.json
RUN npm install --omit=dev --no-audit --no-fund
COPY services/drama-video-converter/server.mjs ./server.mjs
EXPOSE 8080
# The GPU worker runs on the separately controlled GPU host; this service only converts and stores completed video.
CMD ["npm", "start"]
