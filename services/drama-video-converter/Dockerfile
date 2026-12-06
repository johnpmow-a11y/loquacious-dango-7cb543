FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates python3 python3-venv && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production
ENV PORT=8080
WORKDIR /app
COPY services/drama-video-converter/package.json ./package.json
COPY services/drama-video-converter/server.mjs ./server.mjs
COPY services/drama-video-generator/worker.py ./worker.py
COPY services/drama-video-generator/requirements.txt ./requirements.txt
RUN python3 -m venv /opt/aam-drama-venv \
 && /opt/aam-drama-venv/bin/pip install --no-cache-dir -r /app/requirements.txt
EXPOSE 8080
# The worker uses the public ZeroGPU Space for the no-token proof route;
# no local GPU is required for that route. ComfyUI jobs still need COMFYUI_URL
# to point at an independently running GPU host.
CMD ["sh", "-c", "while true; do /opt/aam-drama-venv/bin/python /app/worker.py; echo 'Drama worker exited; restarting in 5 seconds'; sleep 5; done & exec node /app/server.mjs"]
