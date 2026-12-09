#!/usr/bin/env python3
"""Run official MuseTalk 1.5 inference for one generated drama shot.

This is an adapter around MuseTalk's upstream inference CLI. It does not
silently substitute a still image or claim lip-sync succeeded when inference
fails. Install MuseTalk and its model assets separately on the GPU host.
"""
from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path


def require_media(path: Path, label: str) -> None:
    if not path.is_file() or path.stat().st_size == 0:
        raise ValueError(f"{label} does not exist or is empty: {path}")


def run_checked(command: list[str], *, cwd: Path, timeout: int) -> None:
    print("+", " ".join(command), flush=True)
    result = subprocess.run(command, cwd=cwd, text=True, capture_output=True, timeout=timeout)
    if result.returncode:
        detail = (result.stderr or result.stdout or "No diagnostic output")[-5000:]
        raise RuntimeError(f"MuseTalk command failed ({result.returncode}):\n{detail}")


def probe(path: Path) -> dict:
    result = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries",
         "format=duration:stream=codec_type", "-of", "json", str(path)],
        check=True, capture_output=True, text=True, timeout=45,
    )
    data = json.loads(result.stdout)
    streams = [s.get("codec_type") for s in data.get("streams", [])]
    return {
        "duration_seconds": float(data.get("format", {}).get("duration") or 0),
        "has_video": "video" in streams,
        "has_audio": "audio" in streams,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--musetalk-root", required=True, type=Path)
    parser.add_argument("--video", required=True, type=Path)
    parser.add_argument("--audio", required=True, type=Path)
    parser.add_argument("--timing-manifest", required=True, type=Path,
                        help="Kokoro dialogue timing JSON; must contain one speaker only")
    parser.add_argument("--output-dir", required=True, type=Path)
    parser.add_argument("--unet-model", required=True, type=Path,
                        help="MuseTalk 1.5 unet.pth checkpoint")
    parser.add_argument("--unet-config", required=True, type=Path,
                        help="MuseTalk 1.5 musetalk.json config")
    parser.add_argument("--python", default=sys.executable,
                        help="Python executable from the MuseTalk environment")
    parser.add_argument("--bbox-shift", type=int, default=-7)
    parser.add_argument("--timeout-seconds", type=int, default=3600)
    args = parser.parse_args()

    root = args.musetalk_root.resolve()
    video = args.video.resolve()
    audio = args.audio.resolve()
    output_dir = args.output_dir.resolve()
    checkpoint = args.unet_model.resolve()
    unet_config = args.unet_config.resolve()

    if not (root / "scripts" / "inference.py").is_file():
        raise SystemExit(f"Not a MuseTalk checkout: {root}")
    for path, label in [
        (video, "Input video"), (audio, "Dialogue audio"),
        (args.timing_manifest.resolve(), "Dialogue timing manifest"),
        (checkpoint, "MuseTalk checkpoint"), (unet_config, "MuseTalk model config"),
    ]:
        require_media(path, label)
    for tool in ("ffmpeg", "ffprobe"):
        if shutil.which(tool) is None:
            raise SystemExit(f"Required executable not found on PATH: {tool}")

    source_probe = probe(video)
    if not source_probe["has_video"] or source_probe["duration_seconds"] <= 0:
        raise SystemExit("Input shot has no valid video stream or duration.")
    manifest = json.loads(args.timing_manifest.read_text(encoding="utf-8"))
    gate_spec = __import__("importlib.util", fromlist=["spec_from_file_location"])
    gate_path = Path(__file__).with_name("validate-musetalk-shot.py")
    gate = gate_spec.spec_from_file_location("validate_musetalk_shot", gate_path)
    gate_module = gate_spec.module_from_spec(gate)
    gate.loader.exec_module(gate_module)
    gate_result = gate_module.validate_manifest(manifest, audio, source_probe["duration_seconds"])
    print("LIP_SYNC_INPUT_GATE=" + json.dumps(gate_result), flush=True)

    before = {p.resolve() for p in output_dir.rglob("*.mp4")} if output_dir.exists() else set()
    output_dir.mkdir(parents=True, exist_ok=True)

    # Upstream MuseTalk test.yaml accepts one or more task_N mappings.
    # Keep the generated config in a temp directory and pass absolute media paths.
    try:
        import yaml
    except ImportError as exc:
        raise SystemExit("PyYAML is required in the MuseTalk environment.") from exc

    with tempfile.TemporaryDirectory(prefix="aam-musetalk-") as temp:
        config_path = Path(temp) / "inference.yaml"
        config_path.write_text(
            yaml.safe_dump({
                "task_0": {
                    "video_path": str(video),
                    "audio_path": str(audio),
                    "bbox_shift": args.bbox_shift,
                }
            }, sort_keys=False),
            encoding="utf-8",
        )
        command = [
            args.python, "-m", "scripts.inference",
            "--inference_config", str(config_path),
            "--result_dir", str(output_dir),
            "--unet_model_path", str(checkpoint),
            "--unet_config", str(unet_config),
            "--version", "v15",
        ]
        run_checked(command, cwd=root, timeout=args.timeout_seconds)

    candidates = [
        p for p in output_dir.rglob("*.mp4")
        if p.resolve() not in before and p.stat().st_size > 0
    ]
    if not candidates:
        raise RuntimeError(
            "MuseTalk exited successfully but produced no new MP4 in the requested output directory."
        )
    candidates.sort(key=lambda p: p.stat().st_mtime, reverse=True)
    result_video = candidates[0]
    streams = probe(result_video)
    if not streams["has_video"] or not streams["has_audio"] or streams["duration_seconds"] <= 0:
        raise RuntimeError(f"MuseTalk output is missing a valid video/audio stream: {streams}")

    decode = subprocess.run(
        ["ffmpeg", "-nostdin", "-v", "error", "-i", str(result_video),
         "-map", "0:v:0", "-map", "0:a:0", "-f", "null", "-"],
        capture_output=True, text=True, timeout=args.timeout_seconds,
    )
    if decode.returncode:
        raise RuntimeError(f"MuseTalk MP4 failed full decode: {(decode.stderr or '')[-3000:]}")

    print(f"LIP_SYNC_OUTPUT={result_video}")
    print(f"DURATION_SECONDS={streams['duration_seconds']:.3f}")
    print("VALIDATION=video+audio streams present; full decode passed")
    print("NOTE=Automated stream validation does not replace visual lip-sync review.")


if __name__ == "__main__":
    main()
