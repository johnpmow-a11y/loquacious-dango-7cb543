#!/usr/bin/env bash
set -euo pipefail

# Wan 2.1 1.3B production preflight target: 12 GiB+ VRAM and 100 GiB+ free disk.
MIN_VRAM_MIB="${DRAMA_MIN_VRAM_MIB:-12288}"
MIN_FREE_GIB="${DRAMA_MIN_FREE_GIB:-100}"
COMFYUI_URL="${COMFYUI_URL:-http://127.0.0.1:8188}"

fail=0
echo "All Ads Manager — self-hosted drama GPU preflight"
echo

if ! command -v nvidia-smi >/dev/null 2>&1; then
  echo "FAIL: NVIDIA driver / nvidia-smi not found."
  fail=1
else
  total_vram="$(nvidia-smi --query-gpu=memory.total --format=csv,noheader,nounits | sort -nr | head -n1 | tr -d ' ')"
  if [[ -z "$total_vram" || "$total_vram" -lt "$MIN_VRAM_MIB" ]]; then
    echo "FAIL: largest GPU has ${total_vram:-unknown} MiB VRAM; target is at least $MIN_VRAM_MIB MiB."
    fail=1
  else
    echo "PASS: GPU VRAM ${total_vram} MiB."
  fi
fi

if ! command -v ffmpeg >/dev/null 2>&1 || ! command -v ffprobe >/dev/null 2>&1; then
  echo "FAIL: ffmpeg and ffprobe are required."
  fail=1
else
  echo "PASS: FFmpeg and ffprobe are installed."
fi

free_gib="$(df -Pk "${DRAMA_WORK_DIR:-/tmp}" | awk 'NR==2 {printf "%d", $4/1024/1024}')"
if [[ "$free_gib" -lt "$MIN_FREE_GIB" ]]; then
  echo "FAIL: only ${free_gib} GiB free in worker scratch storage; target is $MIN_FREE_GIB GiB."
  fail=1
else
  echo "PASS: ${free_gib} GiB free in worker scratch storage."
fi

if ! command -v curl >/dev/null 2>&1; then
  echo "FAIL: curl is required to test the ComfyUI endpoint."
  fail=1
elif curl --fail --silent --show-error --max-time 8 "$COMFYUI_URL/system_stats" >/dev/null; then
  echo "PASS: ComfyUI API responds at $COMFYUI_URL."
else
  echo "FAIL: ComfyUI API did not respond at $COMFYUI_URL/system_stats."
  fail=1
fi

if [[ "$fail" -ne 0 ]]; then
  echo
  echo "GPU host is NOT ready. No drama scenes should be queued."
  exit 1
fi

echo
echo "PASS: hardware and ComfyUI connectivity preflight. Model/workflow compatibility still needs a test render."
