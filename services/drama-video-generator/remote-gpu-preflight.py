#!/usr/bin/env python3
"""Read-only preflight for a temporary remote GPU session (e.g. Kaggle).

This checks the actual runtime before model downloads. It does not install
packages, launch a GPU, start ComfyUI, access credentials, or generate video.
"""
from __future__ import annotations

import argparse
import shutil
import subprocess
import sys
from pathlib import Path


def run(command: list[str]) -> tuple[int, str]:
    try:
        result = subprocess.run(command, capture_output=True, text=True, timeout=20)
        return result.returncode, (result.stdout or result.stderr).strip()
    except (OSError, subprocess.TimeoutExpired) as exc:
        return 127, str(exc)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--work-dir", default="/kaggle/temp" if Path("/kaggle/temp").exists() else "/tmp")
    parser.add_argument("--min-vram-gib", type=float, default=8.0)
    parser.add_argument("--min-free-gib", type=float, default=12.0)
    args = parser.parse_args()

    failed = False
    print("AAM temporary remote-GPU preflight (read-only)")
    print(f"Python: {sys.version.split()[0]}")

    code, gpu = run([
        "nvidia-smi",
        "--query-gpu=name,memory.total,driver_version",
        "--format=csv,noheader",
    ])
    if code:
        print(f"FAIL: NVIDIA GPU/driver unavailable: {gpu}")
        failed = True
    else:
        print("Detected NVIDIA device(s):")
        print(gpu)
        rows = [line for line in gpu.splitlines() if line.strip()]
        vram_values = []
        for row in rows:
            fields = [part.strip() for part in row.split(",")]
            if len(fields) >= 2:
                digits = "".join(ch for ch in fields[1] if ch.isdigit())
                if digits:
                    vram_values.append(int(digits))
        largest = max(vram_values, default=0)
        minimum_mib = int(args.min_vram_gib * 1024)
        if largest < minimum_mib:
            print(f"FAIL: largest GPU has {largest} MiB; need at least {minimum_mib} MiB for the current starter target.")
            failed = True
        else:
            print(f"PASS: largest GPU has {largest} MiB VRAM.")

    try:
        import torch
        print(f"PyTorch: {torch.__version__}")
        print(f"PyTorch CUDA build: {torch.version.cuda}")
        if not torch.cuda.is_available():
            print("FAIL: PyTorch cannot access CUDA in this runtime.")
            failed = True
        else:
            print(f"PASS: PyTorch CUDA device: {torch.cuda.get_device_name(0)}")
    except Exception as exc:
        print(f"FAIL: PyTorch/CUDA check failed: {type(exc).__name__}: {exc}")
        failed = True

    work = Path(args.work_dir).expanduser().resolve()
    work.mkdir(parents=True, exist_ok=True)
    free_gib = shutil.disk_usage(work).free / (1024 ** 3)
    print(f"Scratch path: {work}")
    print(f"Free scratch: {free_gib:.2f} GiB")
    if free_gib < args.min_free_gib:
        print(f"FAIL: need at least {args.min_free_gib:.2f} GiB free before downloading models.")
        failed = True
    else:
        print("PASS: scratch-space minimum met.")

    for binary in ("ffmpeg", "ffprobe"):
        if shutil.which(binary):
            print(f"PASS: {binary} is installed.")
        else:
            print(f"FAIL: {binary} is missing.")
            failed = True

    print()
    if failed:
        print("NOT READY. Do not download models or claim scene jobs on this runtime.")
        return 1
    print("PREFLIGHT PASS ONLY. This does not prove ComfyUI/model compatibility or a successful video render.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
