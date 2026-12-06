#!/usr/bin/env bash
# Bootstrap an owner-controlled Ubuntu/NVIDIA machine for the AAM drama engine.
# Installs open-source ComfyUI locally; does not install/download model weights.
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
ROOT="${AAM_DRAMA_ROOT:-$HOME/aam-drama-engine}"
COMFY_DIR="$ROOT/ComfyUI"
PYTHON_BIN="${PYTHON_BIN:-python3.13}"
# LTX-2.5 ComfyUI guidance: 32 GiB+ VRAM recommended.
MIN_VRAM_MIB="${DRAMA_MIN_VRAM_MIB:-32768}"
MIN_FREE_GIB="${DRAMA_MIN_FREE_GIB:-100}"

for cmd in git nvidia-smi ffmpeg ffprobe curl; do
  command -v "$cmd" >/dev/null 2>&1 || { echo "Missing required command: $cmd"; exit 1; }
done
command -v "$PYTHON_BIN" >/dev/null 2>&1 || { echo "Python 3.13 is required (set PYTHON_BIN if installed elsewhere)."; exit 1; }

VRAM="$(nvidia-smi --query-gpu=memory.total --format=csv,noheader,nounits | sort -nr | head -n1 | tr -d ' ')"
[[ -n "$VRAM" && "$VRAM" -ge "$MIN_VRAM_MIB" ]] || {
  echo "GPU VRAM check failed: ${VRAM:-unknown} MiB; target $MIN_VRAM_MIB MiB."
  exit 1
}
FREE_GIB="$(df -Pk "$HOME" | awk 'NR==2 {printf "%d", $4/1024/1024}')"
[[ "$FREE_GIB" -ge "$MIN_FREE_GIB" ]] || {
  echo "Disk check failed: $FREE_GIB GiB free; target $MIN_FREE_GIB GiB."
  exit 1
}

mkdir -p "$ROOT"
if [[ ! -d "$COMFY_DIR/.git" ]]; then
  git clone https://github.com/Comfy-Org/ComfyUI.git "$COMFY_DIR"
else
  echo "Using existing ComfyUI checkout at $COMFY_DIR"
fi

"$PYTHON_BIN" -m venv "$ROOT/venv"
"$ROOT/venv/bin/python" -m pip install --upgrade pip
"$ROOT/venv/bin/pip" install torch torchvision torchaudio --extra-index-url https://download.pytorch.org/whl/cu130
"$ROOT/venv/bin/pip" install -r "$COMFY_DIR/requirements.txt"
"$ROOT/venv/bin/pip" install -r "$SCRIPT_DIR/requirements.txt"

cat <<EOF
ComfyUI and the AAM worker software are installed in:
  $ROOT

NEXT: add your legally obtained compatible video-model weights and required custom nodes to ComfyUI.
Then create an API-format workflow containing {{DRAMA_PROMPT}} and (optionally) {{DRAMA_NEGATIVE_PROMPT}}.
No model weights were downloaded by this script.
EOF

if [[ -z "${SUPABASE_URL:-}" || -z "${SUPABASE_SERVICE_ROLE_KEY:-}" ]]; then
  echo "Worker not started: set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in your private shell environment."
  exit 0
fi

export COMFYUI_URL="http://127.0.0.1:8188"
export DRAMA_WORK_DIR="$ROOT/work"
mkdir -p "$DRAMA_WORK_DIR"
cd "$COMFY_DIR"
"$ROOT/venv/bin/python" main.py --listen 127.0.0.1 --port 8188 &
COMFY_PID=$!
cleanup() {
  kill "$COMFY_PID" 2>/dev/null || true
}
trap cleanup EXIT INT TERM

for attempt in $(seq 1 90); do
  if curl --fail --silent "$COMFYUI_URL/system_stats" >/dev/null; then
    break
  fi
  if ! kill -0 "$COMFY_PID" 2>/dev/null; then
    echo "ComfyUI exited during startup."
    exit 1
  fi
  sleep 2
done
curl --fail --silent "$COMFYUI_URL/system_stats" >/dev/null || {
  echo "ComfyUI did not become ready."
  exit 1
}

cd "$SCRIPT_DIR"
exec "$ROOT/venv/bin/python" worker.py
