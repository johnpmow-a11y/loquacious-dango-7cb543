#!/usr/bin/env python3
"""Download the ungated Apache-2.0 Wan 2.1 1.3B ComfyUI checkpoints.

This downloads model files only; it does not create GPU hardware or start ComfyUI.
"""
from __future__ import annotations

import argparse
from pathlib import Path

REPO_ID = "Comfy-Org/Wan_2.1_ComfyUI_repackaged"
FILES = {
    "split_files/diffusion_models/wan2.1_t2v_1.3B_fp16.safetensors": "diffusion_models/wan2.1_t2v_1.3B_fp16.safetensors",
    "split_files/text_encoders/umt5_xxl_fp8_e4m3fn_scaled.safetensors": "text_encoders/umt5_xxl_fp8_e4m3fn_scaled.safetensors",
    "split_files/vae/wan_2.1_vae.safetensors": "vae/wan_2.1_vae.safetensors",
}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--comfy-dir", required=True, type=Path)
    args = parser.parse_args()
    from huggingface_hub import hf_hub_download

    model_root = args.comfy_dir.expanduser().resolve() / "models"
    print(f"Downloading public Apache-2.0 checkpoints from {REPO_ID}")
    for filename, relative_destination in FILES.items():
        destination = model_root / relative_destination
        destination.parent.mkdir(parents=True, exist_ok=True)
        if destination.is_file() and destination.stat().st_size > 1024 * 1024:
            print(f"Already present: {destination.name}")
            continue
        downloaded = hf_hub_download(
            repo_id=REPO_ID,
            filename=filename,
            local_dir=model_root / ".wan21-download-cache",
        )
        source = Path(downloaded)
        destination.parent.mkdir(parents=True, exist_ok=True)
        source.replace(destination)
        print(f"Installed: {destination}")
    print("Wan 2.1 model files are present. A compatible GPU and API workflow are still required.")


if __name__ == "__main__":
    main()
