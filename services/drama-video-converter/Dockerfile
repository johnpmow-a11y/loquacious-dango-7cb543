FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates python3 python3-venv && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production
ENV PORT=8080
WORKDIR /app
COPY services/drama-video-converter/package.json ./package.json
COPY services/drama-video-converter/server.mjs ./server.mjs
COPY services/drama-video-generator/worker.py ./worker.py
COPY services/drama-video-generator/r2_storage.py ./r2_storage.py
COPY services/drama-video-generator/requirements.txt ./requirements.txt
RUN python3 -m venv /opt/aam-drama-venv \
 && /opt/aam-drama-venv/bin/pip install --no-cache-dir -r /app/requirements.txt \
 && /opt/aam-drama-venv/bin/python -c "import r2_storage"
EXPOSE 8080
# This container handles queue orchestration and MP4 conversion only.
# Actual AI inference runs on the owner's separately controlled GPU host.
CMD ["sh", "-c", "if [ -n \"$COMFYUI_URL\" ]; then while true; do /opt/aam-drama-venv/bin/python /app/worker.py; echo 'Drama worker exited; restarting in 5 seconds'; sleep 5; done & else echo 'Self-hosted GPU worker disabled: COMFYUI_URL is not configured.'; fi; exec node /app/server.mjs"]
