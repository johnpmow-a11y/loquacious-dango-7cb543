#!/usr/bin/env python3
"""Read-only preflight for a temporary Kaggle GPU notebook.

This script does not install packages, download models, read notebook secrets,
contact Supabase, start ComfyUI, or generate media.
"""
from __future__ import annotations

import json
import shutil
import subprocess
import sys
from pathlib import Path


MIN_VRAM_MIB = 12 * 1024
MIN_SCRATCH_GIB = 20


def run(command: list[str]) -> tuple[int, str]:
    try:
        result = subprocess.run(command, check=False, capture_output=True, text=True, timeout=20)
        return result.returncode, (result.stdout or result.stderr).strip()
    except Exception as exc:
        return 1, str(exc)


def gib_free(path: Path) -> float:
    path.mkdir(parents=True, exist_ok=True)
    return shutil.disk_usage(path).free / (1024 ** 3)


def main() -> int:
    report: dict[str, object] = {
        "runtime": ("kaggle" if Path("/kaggle").exists() else "colab" if Path("/content").exists() and ("COLAB_RELEASE_TAG" in __import__("os").environ or "google.colab" in sys.modules) else "other"),
        "python": sys.version.split()[0],
        "checks": {},
        "safe_to_install": False,
        "note": "Preflight only. Passing does not prove a model workflow can render.",
    }
    checks: dict[str, object] = report["checks"]  # type: ignore[assignment]

    rc, gpu_text = run([
        "nvidia-smi",
        "--query-gpu=name,memory.total",
        "--format=csv,noheader,nounits",
    ])
    gpu_rows = []
    if rc == 0:
        for line in gpu_text.splitlines():
            parts = [part.strip() for part in line.split(",")]
            if len(parts) >= 2:
                try:
                    gpu_rows.append({"name": parts[0], "vram_mib": int(parts[1])})
                except ValueError:
                    continue
    max_vram = max((int(row["vram_mib"]) for row in gpu_rows), default=0)
    checks["nvidia_gpu"] = {
        "ok": bool(gpu_rows) and max_vram >= MIN_VRAM_MIB,
        "devices": gpu_rows,
        "minimum_vram_mib": MIN_VRAM_MIB,
    }

    try:
        import torch  # type: ignore
        cuda_ok = bool(torch.cuda.is_available())
        device_name = torch.cuda.get_device_name(0) if cuda_ok else None
        torch_cuda = getattr(torch.version, "cuda", None)
        checks["pytorch_cuda"] = {
            "ok": cuda_ok,
            "torch_version": torch.__version__,
            "torch_cuda_version": torch_cuda,
            "device_name": device_name,
        }
    except Exception as exc:
        checks["pytorch_cuda"] = {"ok": False, "error": str(exc)}

    ffmpeg_rc, ffmpeg_version = run(["ffmpeg", "-version"])
    ffprobe_rc, ffprobe_version = run(["ffprobe", "-version"])
    checks["ffmpeg"] = {
        "ok": ffmpeg_rc == 0 and ffprobe_rc == 0,
        "ffmpeg": ffmpeg_version.splitlines()[0] if ffmpeg_version else None,
        "ffprobe": ffprobe_version.splitlines()[0] if ffprobe_version else None,
    }

    candidates = [Path("/kaggle/temp"), Path("/content"), Path("/tmp")]
    scratch = next((path for path in candidates if path.exists()), Path("/tmp"))
    try:
        free_gib = round(gib_free(scratch), 2)
        checks["scratch_disk"] = {
            "ok": free_gib >= MIN_SCRATCH_GIB,
            "path": str(scratch),
            "free_gib": free_gib,
            "minimum_gib": MIN_SCRATCH_GIB,
        }
    except Exception as exc:
        checks["scratch_disk"] = {"ok": False, "error": str(exc)}

    report["safe_to_install"] = all(
        bool(item.get("ok"))
        for item in checks.values()
        if isinstance(item, dict)
    )
    print(json.dumps(report, indent=2))
    return 0 if report["safe_to_install"] else 2


if __name__ == "__main__":
    raise SystemExit(main())
