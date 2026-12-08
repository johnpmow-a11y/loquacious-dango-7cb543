#!/usr/bin/env python3
"""Download the public Wan 2.2 TI2V-5B ComfyUI checkpoints.

This model supports both text-to-video and image-to-video. The download is
large and checks free disk space before touching the model directory. It does
not start a GPU session or render anything.
"""
from __future__ import annotations

import argparse
import shutil
from pathlib import Path

MODEL_FILES = (
    (
        "Comfy-Org/Wan_2.2_ComfyUI_Repackaged",
        "split_files/diffusion_models/wan2.2_ti2v_5B_fp16.safetensors",
        "diffusion_models/wan2.2_ti2v_5B_fp16.safetensors",
    ),
    (
        "Comfy-Org/Wan_2.1_ComfyUI_repackaged",
        "split_files/text_encoders/umt5_xxl_fp8_e4m3fn_scaled.safetensors",
        "text_encoders/umt5_xxl_fp8_e4m3fn_scaled.safetensors",
    ),
    (
        "Comfy-Org/Wan_2.2_ComfyUI_Repackaged",
        "split_files/vae/wan2.2_vae.safetensors",
        "vae/wan2.2_vae.safetensors",
    ),
)
MIN_FREE_GIB = 28.0


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--comfy-dir", required=True, type=Path)
    parser.add_argument("--min-free-gib", type=float, default=MIN_FREE_GIB)
    args = parser.parse_args()

    comfy_dir = args.comfy_dir.expanduser().resolve()
    model_root = comfy_dir / "models"
    model_root.mkdir(parents=True, exist_ok=True)
    free_gib = shutil.disk_usage(model_root).free / (1024 ** 3)
    if free_gib < args.min_free_gib:
        raise RuntimeError(
            f"Only {free_gib:.2f} GiB free at {model_root}; "
            f"Wan 2.2 TI2V-5B setup requires at least {args.min_free_gib:.2f} GiB free."
        )

    from huggingface_hub import hf_hub_download

    print("Preparing public Wan 2.2 TI2V-5B ComfyUI model files.")
    print("This downloads approximately 17 GB of model weights; it does not run inference.")
    for repo_id, filename, relative_destination in MODEL_FILES:
        destination = model_root / relative_destination
        destination.parent.mkdir(parents=True, exist_ok=True)
        if destination.is_file() and destination.stat().st_size > 1024 * 1024:
            print(f"Already present: {destination.name}")
            continue
        downloaded = hf_hub_download(
            repo_id=repo_id,
            filename=filename,
            local_dir=model_root / ".wan22-ti2v-download-cache",
        )
        source = Path(downloaded)
        if not source.is_file() or source.stat().st_size < 1024 * 1024:
            raise RuntimeError(f"Model download did not produce a valid file: {filename}")
        shutil.copy2(source, destination)
        print(f"Installed: {destination}")

    print("Wan 2.2 TI2V-5B files are present.")
    print("A compatible ComfyUI version, available GPU memory and an actual test render are still required.")


if __name__ == "__main__":
    main()
