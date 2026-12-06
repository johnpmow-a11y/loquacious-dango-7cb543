#!/usr/bin/env python3
"""Safely bootstrap ComfyUI on a temporary Kaggle GPU without replacing Torch.

This installs ComfyUI's Python requirements into an isolated venv that can see
Kaggle's preinstalled packages. Exact constraints pin the existing torch stack.
No model weights or custom nodes are downloaded, and the server is not started.
"""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import venv


PROTECTED = ("torch", "torchvision", "torchaudio", "triton", "xformers")
MIN_TORCH = (2, 7)


def run(command: list[str], *, timeout: int = 1800, check: bool = True) -> str:
    result = subprocess.run(command, text=True, capture_output=True, timeout=timeout)
    if check and result.returncode:
        raise RuntimeError(
            f"Command failed ({result.returncode}): {' '.join(command)}\n"
            f"{(result.stderr or result.stdout)[-4000:]}"
        )
    return result.stdout.strip()


def installed_stack() -> dict:
    import importlib.metadata as metadata
    import torch

    result = {
        "torch": torch.__version__,
        "torch_cuda": getattr(torch.version, "cuda", None),
        "cuda_available": bool(torch.cuda.is_available()),
        "gpu_name": torch.cuda.get_device_name(0) if torch.cuda.is_available() else None,
        "protected_packages": {},
    }
    for package in PROTECTED[1:]:
        try:
            result["protected_packages"][package] = metadata.version(package)
        except metadata.PackageNotFoundError:
            pass
    return result


def version_tuple(value: str) -> tuple[int, ...]:
    parts = []
    for part in value.split("."):
        digits = "".join(ch for ch in part if ch.isdigit())
        if not digits:
            break
        parts.append(int(digits))
    return tuple(parts)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=Path("/kaggle/temp/aam-drama"))
    parser.add_argument("--comfyui-ref", default="master")
    parser.add_argument("--min-free-gib", type=float, default=8.0)
    args = parser.parse_args()

    if not (3, 12) <= sys.version_info[:2] <= (3, 14):
        raise RuntimeError(
            f"Python {sys.version_info.major}.{sys.version_info.minor} is outside "
            "ComfyUI's currently recommended 3.12–3.14 range."
        )
    if shutil.which("nvidia-smi") is None:
        raise RuntimeError("nvidia-smi is missing; no NVIDIA GPU runtime is available.")
    run(["nvidia-smi", "-L"])
    before = installed_stack()
    if not before["cuda_available"]:
        raise RuntimeError("Kaggle PyTorch cannot access CUDA. Refusing installation.")
    if version_tuple(before["torch"].split("+")[0]) < MIN_TORCH:
        raise RuntimeError(
            f"Installed PyTorch {before['torch']} is below ComfyUI's documented minimum 2.7."
        )

    args.root.mkdir(parents=True, exist_ok=True)
    free_gib = shutil.disk_usage(args.root).free / (1024 ** 3)
    if free_gib < args.min_free_gib:
        raise RuntimeError(
            f"Only {free_gib:.2f} GiB free at {args.root}; "
            f"need at least {args.min_free_gib:.2f} GiB for code and dependencies."
        )

    comfy_dir = args.root / "ComfyUI"
    if not comfy_dir.exists():
        run([
            "git", "clone", "--depth", "1", "--branch", args.comfyui_ref,
            "https://github.com/Comfy-Org/ComfyUI.git", str(comfy_dir)
        ], timeout=600)
    elif not (comfy_dir / "requirements.txt").is_file():
        raise RuntimeError(f"Existing directory is not a ComfyUI checkout: {comfy_dir}")

    venv_dir = args.root / "comfyui-venv"
    if not venv_dir.exists():
        venv.EnvBuilder(with_pip=True, system_site_packages=True).create(venv_dir)
    python = venv_dir / "bin" / "python"
    if not python.exists():
        raise RuntimeError(f"Virtual environment Python was not created: {python}")

    constraints = args.root / "protected-constraints.txt"
    protected_versions = {"torch": before["torch"]}
    protected_versions.update(before["protected_packages"])
    constraints.write_text(
        "\n".join(f"{name}=={version}" for name, version in protected_versions.items()) + "\n",
        encoding="utf-8",
    )

    # Constraints make pip fail rather than silently replacing Kaggle's GPU stack.
    run([
        str(python), "-m", "pip", "install",
        "-r", str(comfy_dir / "requirements.txt"),
        "-c", str(constraints),
    ], timeout=2400)

    after_json = run([
        str(python), "-c",
        "import json,torch,importlib.metadata as m; "
        "names=['torch','torchvision','torchaudio','triton','xformers']; "
        "d={n:(m.version(n) if any(x.metadata['Name'].lower()==n for x in m.distributions()) else None) for n in names}; "
        "print(json.dumps({'torch':torch.__version__,'torch_cuda':torch.version.cuda,"
        "'cuda_available':torch.cuda.is_available(),"
        "'gpu_name':torch.cuda.get_device_name(0) if torch.cuda.is_available() else None,"
        "'protected_packages':d}))"
    ])
    after = json.loads(after_json)
    if after["torch"] != before["torch"]:
        raise RuntimeError(
            f"PyTorch changed from {before['torch']} to {after['torch']}; "
            "environment is not accepted."
        )
    if after["torch_cuda"] != before["torch_cuda"] or not after["cuda_available"]:
        raise RuntimeError("CUDA runtime changed or became unavailable; environment is not accepted.")
    for name, version in protected_versions.items():
        if after["protected_packages"].get(name) != version and name != "torch":
            raise RuntimeError(
                f"Protected package {name} changed from {version} "
                f"to {after['protected_packages'].get(name)}."
            )

    commit = run(["git", "-C", str(comfy_dir), "rev-parse", "HEAD"])
    report = {
        "status": "dependencies_installed_torch_preserved",
        "comfyui_path": str(comfy_dir),
        "venv_python": str(python),
        "comfyui_commit": commit,
        "before": before,
        "after": after,
        "model_weights_downloaded": False,
        "custom_nodes_installed": False,
        "server_started": False,
        "next_command": f"{python} {comfy_dir / 'main.py'} --listen 127.0.0.1 --port 8188",
    }
    print(json.dumps(report, indent=2))
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as exc:
        print(json.dumps({"status": "aborted_safely", "error": str(exc)}, indent=2), file=sys.stderr)
        raise SystemExit(2)
