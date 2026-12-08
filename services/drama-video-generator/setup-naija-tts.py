#!/usr/bin/env python3
"""Prepare the optional local 9jaLingo/SparkVox speech engine for Movie Studio.

This downloads public model/code assets only when a Nigerian-language screenplay
actually needs them. It does not call a paid API or start video generation.
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
import venv
from pathlib import Path

ROOT = Path(os.environ.get("DRAMA_NAIJA_TTS_ROOT", "/kaggle/working/aam-naija-tts")).expanduser().resolve()
TTS_REPO = ROOT / "9jalingo-Spark-tts"
SPARKVOX_REPO = ROOT / "SparkVox"
MODEL_DIR = ROOT / "models" / "9jaLingo-TTS-African-ckpt-25k"
VENV_DIR = ROOT / "venv"
VENV_PYTHON = VENV_DIR / "bin" / "python"


def run(command: list[str], *, timeout: int = 1800) -> str:
    result = subprocess.run(command, check=True, capture_output=True, text=True, timeout=timeout)
    return result.stdout.strip()


def ensure_repo(url: str, path: Path) -> None:
    if (path / ".git").is_dir():
        return
    if path.exists() and any(path.iterdir()):
        raise RuntimeError(f"Refusing to overwrite non-empty directory: {path}")
    path.parent.mkdir(parents=True, exist_ok=True)
    run(["git", "clone", "--depth", "1", url, str(path)], timeout=900)


def main() -> None:
    ROOT.mkdir(parents=True, exist_ok=True)
    if not VENV_PYTHON.is_file():
        venv.EnvBuilder(with_pip=True, system_site_packages=True).create(VENV_DIR)
    python = str(VENV_PYTHON)

    # Reuse the GPU runtime's installed torch/torchaudio; never replace its CUDA build.
    run([python, "-c", "import torch, torchaudio; print(torch.__version__, torchaudio.__version__)"])
    run([python, "-m", "pip", "install", "--disable-pip-version-check",
         "transformers", "accelerate", "safetensors", "librosa", "soundfile",
         "huggingface_hub", "sentencepiece", "einops", "scipy"], timeout=1800)

    ensure_repo("https://github.com/9jaLingo/9jalingo-Spark-tts.git", TTS_REPO)
    ensure_repo("https://github.com/SparkAudio/SparkVox.git", SPARKVOX_REPO)

    # Upstream defaults to BF16 on every CUDA GPU. T4/P100-class devices may
    # not support BF16, so select FP16 when the installed GPU does not.
    inference_file = TTS_REPO / "src" / "inference.py"
    if inference_file.is_file():
        inference_source = inference_file.read_text(encoding="utf-8")
        upstream_dtype = 'torch_dtype=torch.bfloat16 if device.startswith("cuda") else torch.float32'
        adaptive_dtype = 'torch_dtype=(torch.bfloat16 if torch.cuda.is_bf16_supported() else torch.float16) if device.startswith("cuda") else torch.float32'
        if upstream_dtype in inference_source:
            inference_file.write_text(inference_source.replace(upstream_dtype, adaptive_dtype), encoding="utf-8")
        elif adaptive_dtype not in inference_source:
            raise RuntimeError("Could not apply the GPU-compatible precision setting to the 9jaLingo inference loader.")

    if not (MODEL_DIR / "speaker_global_tokens.json").is_file():
        MODEL_DIR.parent.mkdir(parents=True, exist_ok=True)
        code = (
            "from huggingface_hub import snapshot_download; "
            f"snapshot_download(repo_id='9jaLingo/9jaLingo-TTS-African-ckpt-25k', "
            f"local_dir={str(MODEL_DIR)!r}, local_dir_use_symlinks=False)"
        )
        run([python, "-c", code], timeout=3600)

    required = [
        TTS_REPO / "src" / "inference.py",
        SPARKVOX_REPO / "sparkvox" / "tools" / "tokenizer" / "audio_tokenizer" / "bicodec" / "audio_tokenizer.py",
        MODEL_DIR / "speaker_global_tokens.json",
    ]
    missing = [str(path) for path in required if not path.is_file()]
    if missing:
        raise RuntimeError("9jaLingo setup is incomplete: " + ", ".join(missing))

    print(json.dumps({
        "python": str(VENV_PYTHON),
        "repo_dir": str(TTS_REPO),
        "sparkvox_dir": str(SPARKVOX_REPO),
        "model_dir": str(MODEL_DIR),
    }, separators=(",", ":")))


if __name__ == "__main__":
    main()
