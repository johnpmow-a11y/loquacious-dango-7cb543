#!/usr/bin/env bash
# Install the standalone CPU-capable offline Kokoro dialogue studio.
set -euo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
ROOT="${AAM_TTS_ROOT:-$HOME/aam-drama-tts}"
PYTHON_BIN="${PYTHON_BIN:-python3}"

command -v "$PYTHON_BIN" >/dev/null 2>&1 || {
  echo "Python 3 is required. Python 3.10 or newer is recommended."
  exit 1
}
"$PYTHON_BIN" -c 'import sys; raise SystemExit(0 if sys.version_info >= (3,10) else 1)' || {
  echo "Kokoro requires Python 3.10 or newer."
  exit 1
}
command -v ffmpeg >/dev/null 2>&1 || {
  echo "FFmpeg is required for later dialogue/video assembly."
  exit 1
}

if command -v apt-get >/dev/null 2>&1; then
  if [[ "$(id -u)" -eq 0 ]]; then
    apt-get update
    DEBIAN_FRONTEND=noninteractive apt-get install -y espeak-ng
  elif command -v sudo >/dev/null 2>&1; then
    sudo apt-get update
    sudo DEBIAN_FRONTEND=noninteractive apt-get install -y espeak-ng
  else
    echo "espeak-ng is missing and sudo is unavailable. Install it through the system package manager."
    exit 1
  fi
fi

mkdir -p "$ROOT"
"$PYTHON_BIN" -m venv "$ROOT/venv"
"$ROOT/venv/bin/python" -m pip install --upgrade pip
"$ROOT/venv/bin/pip" install -r "$SCRIPT_DIR/requirements-tts.txt"

export HF_HOME="${HF_HOME:-$ROOT/huggingface-cache}"
mkdir -p "$HF_HOME"
"$ROOT/venv/bin/python" "$SCRIPT_DIR/prepare-kokoro-assets.py"

cat <<EOF
Offline dialogue engine installed at:
  $ROOT

To generate a scene dialogue WAV:
  $ROOT/venv/bin/python "$SCRIPT_DIR/generate-dialogue-audio.py" \
    --input /path/to/scene-dialogue.json \
    --output-dir /path/to/generated-audio

Model weights and voice presets are cached locally in:
  $HF_HOME

This speech engine can run on CPU without a dedicated video GPU or paid API.
It generates dialogue WAV files and timing metadata; it does not create video
or guarantee lip-sync. First setup requires an internet connection to download
the open model and voice files. Later synthesis can run from the local cache.
EOF
