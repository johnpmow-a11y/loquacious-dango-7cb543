#!/usr/bin/env python3
"""Read-only preflight for the Qwen multi-reference opening-frame stage.

This script does not download models, install dependencies, start ComfyUI,
read secrets, submit generation jobs, or spend credits. It only reports disk,
model-file, GPU and ComfyUI-node readiness.
"""
from __future__ import annotations

import argparse
import json
import shutil
import subprocess
from pathlib import Path
from urllib.error import URLError
from urllib.request import urlopen

MODEL_FILES = (
    ("diffusion_models/qwen_image_edit_2509_fp8_e4m3fn.safetensors", 19_030_000_000),
    ("text_encoders/qwen_2.5_vl_7b_fp8_scaled.safetensors", 8_740_000_000),
    ("vae/qwen_image_vae.safetensors", 242_000_000),
)
# Rounded up above the published ~28.01 GB total to leave room for metadata,
# temporary files and the ComfyUI download/cache path.
RECOMMENDED_FREE_GIB = 30.0
REQUIRED_NODES = (
    "UNETLoader", "CLIPLoader", "VAELoader", "LoadImage",
    "FluxKontextImageScale", "VAEEncode", "TextEncodeQwenImageEditPlus",
    "ModelSamplingAuraFlow", "CFGNorm", "KSampler", "VAEDecode", "SaveImage",
)


def read_gpu_inventory() -> list[dict[str, int | str]]:
    try:
        result = subprocess.run(
            ["nvidia-smi", "--query-gpu=name,memory.total,memory.free", "--format=csv,noheader,nounits"],
            check=False, capture_output=True, text=True, timeout=15,
        )
    except Exception:
        return []
    if result.returncode:
        return []
    devices = []
    for line in result.stdout.splitlines():
        parts = [part.strip() for part in line.split(",")]
        if len(parts) != 3:
            continue
        try:
            devices.append({"name": parts[0], "total_vram_mib": int(parts[1]), "free_vram_mib": int(parts[2])})
        except ValueError:
            continue
    return devices


def read_comfy_nodes(comfyui_url: str | None) -> tuple[bool | None, list[str], str | None]:
    if not comfyui_url:
        return None, [], "ComfyUI URL was not supplied; node registration was not checked."
    url = comfyui_url.rstrip("/") + "/object_info"
    try:
        with urlopen(url, timeout=8) as response:
            payload = json.loads(response.read().decode("utf-8"))
        missing = [name for name in REQUIRED_NODES if name not in payload]
        return not missing, missing, None
    except (OSError, ValueError, URLError) as exc:
        return False, list(REQUIRED_NODES), str(exc)


def build_report(comfy_dir: Path, scratch_dir: Path, comfyui_url: str | None) -> dict:
    model_root = comfy_dir / "models"
    present = {}
    for relative_path, expected_size in MODEL_FILES:
        path = model_root / relative_path
        present[relative_path] = {
            "present": path.is_file() and path.stat().st_size >= 1_000_000,
            "actual_bytes": path.stat().st_size if path.is_file() else 0,
            "published_size_bytes_approx": expected_size,
        }

    disk = shutil.disk_usage(scratch_dir)
    free_gib = disk.free / (1024 ** 3)
    gpu_devices = read_gpu_inventory()
    node_ok, missing_nodes, node_error = read_comfy_nodes(comfyui_url)
    all_models_present = all(item["present"] for item in present.values())
    enough_disk = free_gib >= RECOMMENDED_FREE_GIB

    return {
        "stage": "qwen_multi_reference_opening_frame",
        "model": "Qwen-Image-Edit-2509 (ComfyUI FP8 repack)",
        "reference_limit": 3,
        "model_files": present,
        "approx_published_model_files_gb": round(sum(size for _, size in MODEL_FILES) / 1_000_000_000, 2),
        "scratch_disk": {
            "path": str(scratch_dir),
            "free_gib": round(free_gib, 2),
            "recommended_free_gib_before_download": RECOMMENDED_FREE_GIB,
            "enough_for_model_download": enough_disk,
        },
        "gpu": {
            "detected": bool(gpu_devices),
            "devices": gpu_devices,
            "note": "VRAM suitability is deliberately not guessed; a real model-load and image smoke test is required.",
        },
        "comfyui_nodes": {
            "checked": node_ok is not None,
            "ok": node_ok,
            "missing": missing_nodes,
            "error": node_error,
        },
        "ready_for_manual_smoke_test": bool(all_models_present and gpu_devices and node_ok is True),
        "limitations": [
            "Passing this preflight does not prove GPU memory sufficiency or image quality.",
            "Qwen creates a still opening frame; Wan video identity drift must be tested separately.",
            "This workflow supports up to three reference images; scenes with more than three referenced cast members need a separately validated strategy.",
            "This script is read-only and never downloads or installs model files.",
        ],
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--comfy-dir", required=True, type=Path)
    parser.add_argument("--scratch-dir", type=Path, default=Path("/kaggle/temp"))
    parser.add_argument("--comfyui-url", default=None)
    args = parser.parse_args()

    report = build_report(
        args.comfy_dir.expanduser().resolve(),
        args.scratch_dir.expanduser().resolve(),
        args.comfyui_url,
    )
    print(json.dumps(report, indent=2))
    return 0 if report["ready_for_manual_smoke_test"] else 2


if __name__ == "__main__":
    raise SystemExit(main())
