#!/usr/bin/env python3
"""Prepare the optional local 9jaLingo/SparkVox speech engine for Movie Studio.

This downloads public model/code assets only when a Nigerian-language screenplay
actually needs them. It does not call a paid API or start video generation.
"""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import venv
from pathlib import Path

ROOT = Path(os.environ.get("DRAMA_NAIJA_TTS_ROOT", "/kaggle/working/aam-naija-tts")).expanduser().resolve()
VENV_DIR = ROOT / "venv"
VENV_PYTHON = VENV_DIR / "bin" / "python"


def discover_asset(env_name: str, default: Path, relative_file: str, parent_index: int) -> Path:
    configured = os.environ.get(env_name, "").strip()
    if configured:
        candidate = Path(configured).expanduser().resolve()
        if (candidate / relative_file).is_file():
            return candidate
    if (default / relative_file).is_file():
        return default
    search_root = Path("/kaggle/input")
    if search_root.is_dir():
        try:
            for match in search_root.rglob(Path(relative_file).name):
                if match.is_file() and match.as_posix().endswith(relative_file):
                    return match.parents[parent_index] if parent_index else match.parent
        except (PermissionError, OSError):
            pass
    return default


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
    tts_repo_default = ROOT / "9jalingo-Spark-tts"
    sparkvox_default = ROOT / "SparkVox"
    model_default = ROOT / "models" / "9jaLingo-TTS-African-ckpt-25k"
    tts_repo = discover_asset("DRAMA_NAIJA_TTS_REPO_DIR", tts_repo_default, "src/inference.py", 1)
    sparkvox_repo = discover_asset(
        "DRAMA_NAIJA_SPARKVOX_DIR", sparkvox_default,
        "sparkvox/tools/tokenizer/audio_tokenizer/bicodec/audio_tokenizer.py", 5,
    )
    model_dir = discover_asset("DRAMA_NAIJA_TTS_MODEL_DIR", model_default, "speaker_global_tokens.json", 0)
    required_model_files = (
        "speaker_global_tokens.json", "config.yaml", "BiCodec/model.safetensors",
        "LLM/config.json", "LLM/model.safetensors",
        "wav2vec2-large-xlsr-53/config.json", "wav2vec2-large-xlsr-53/pytorch_model.bin",
    )
    if str(model_dir).startswith("/kaggle/input") and not all((model_dir / name).is_file() for name in required_model_files):
        model_dir = model_default
    sparkvox_generator_path = sparkvox_repo / "sparkvox" / "models" / "codec" / "BiCodec" / "modules" / "generator.py"
    if str(sparkvox_repo).startswith("/kaggle/input") and not sparkvox_generator_path.is_file():
        sparkvox_repo = sparkvox_default

    if not VENV_PYTHON.is_file():
        venv.EnvBuilder(with_pip=True, system_site_packages=True).create(VENV_DIR)
    python = str(VENV_PYTHON)

    # Reuse the GPU runtime's installed torch/torchaudio; never replace its CUDA build.
    run([python, "-c", "import torch, torchaudio; print(torch.__version__, torchaudio.__version__)"])
    run([python, "-m", "pip", "install", "--disable-pip-version-check",
         "lightning", "pytorch-lightning", "hydra-core", "omegaconf",
         "transformers", "accelerate", "safetensors", "librosa", "soundfile",
         "huggingface_hub", "sentencepiece", "einops", "scipy", "kokoro",
         "vector-quantize-pytorch", "descript-audiotools", "protobuf==3.20.3"], timeout=2400)

    if not (tts_repo / "src" / "inference.py").is_file():
        ensure_repo("https://github.com/9jaLingo/9jalingo-Spark-tts.git", tts_repo)
    if not (sparkvox_repo / "sparkvox" / "tools" / "tokenizer" / "audio_tokenizer" / "bicodec" / "audio_tokenizer.py").is_file():
        ensure_repo("https://github.com/SparkAudio/SparkVox.git", sparkvox_repo)

    # Upstream defaults to BF16 on every CUDA GPU. T4/P100-class devices may
    # not support BF16, so select FP16 when the installed GPU does not.
    inference_file = tts_repo / "src" / "inference.py"
    if inference_file.is_file():
        inference_source = inference_file.read_text(encoding="utf-8")
        upstream_dtype = 'torch_dtype=torch.bfloat16 if device.startswith("cuda") else torch.float32'
        adaptive_dtype = 'torch_dtype=(torch.bfloat16 if torch.cuda.is_bf16_supported() else torch.float16) if device.startswith("cuda") else torch.float32'
        if upstream_dtype in inference_source:
            inference_file.write_text(inference_source.replace(upstream_dtype, adaptive_dtype), encoding="utf-8")
        elif adaptive_dtype not in inference_source:
            raise RuntimeError("Could not apply the GPU-compatible precision setting to the 9jaLingo inference loader.")

    # PyTorch 2.6+ defaults torch.load(weights_only=True). SparkVox's trusted
    # internal checkpoint contains state_dict metadata and needs the explicit
    # upstream-documented weights_only=False compatibility setting.
    generator_file = sparkvox_repo / "sparkvox" / "models" / "codec" / "BiCodec" / "modules" / "generator.py"
    if generator_file.is_file():
        generator_source = generator_file.read_text(encoding="utf-8")
        unsafe_default = 'torch.load(ckpt_path, map_location="cpu")'
        explicit_load = 'torch.load(ckpt_path, map_location="cpu", weights_only=False)'
        if unsafe_default in generator_source:
            generator_file.write_text(generator_source.replace(unsafe_default, explicit_load), encoding="utf-8")
        elif explicit_load not in generator_source:
            raise RuntimeError("Could not apply the PyTorch 2.6+ checkpoint-loading compatibility patch to SparkVox.")

    required_model_files = tuple(required_model_files)
    if not all((model_dir / name).is_file() for name in required_model_files):
        disk_probe = model_dir.parent
        while not disk_probe.exists() and disk_probe != disk_probe.parent:
            disk_probe = disk_probe.parent
        free_gib = shutil.disk_usage(disk_probe if disk_probe.exists() else ROOT).free / (1024 ** 3)
        if free_gib < 8:
            raise RuntimeError(f"Only {free_gib:.1f} GiB free for 9jaLingo assets; at least 8 GiB is required before downloading.")
        model_dir.parent.mkdir(parents=True, exist_ok=True)
        code = (
            "from huggingface_hub import snapshot_download; "
            f"snapshot_download(repo_id='9jaLingo/9jaLingo-TTS-African-ckpt-25k', "
            f"local_dir={str(model_dir)!r})"
        )
        run([python, "-c", code], timeout=3600)

    required = [
        tts_repo / "src" / "inference.py",
        sparkvox_repo / "sparkvox" / "tools" / "tokenizer" / "audio_tokenizer" / "bicodec" / "audio_tokenizer.py",
        sparkvox_repo / "sparkvox" / "models" / "codec" / "BiCodec" / "modules" / "generator.py",
        *(model_dir / name for name in required_model_files),
    ]
    missing = [str(path) for path in required if not path.is_file()]
    if missing:
        raise RuntimeError("9jaLingo setup is incomplete: " + ", ".join(missing))

    print(json.dumps({
        "python": str(VENV_PYTHON),
        "repo_dir": str(tts_repo),
        "sparkvox_dir": str(sparkvox_repo),
        "model_dir": str(model_dir),
    }, separators=(",", ":")))


if __name__ == "__main__":
    main()
