#!/usr/bin/env python3
"""Generate a scene's offline dialogue and mix it with video and sound design.

This composes existing local stages:
  1. Kokoro dialogue WAV + speaker timing manifest.
  2. Dialogue, ambience, music and timed effects mixed into the shot.
  3. Final audio/video full-decode validation.

It does not generate the video shot, create original music/effects, or perform
lip-sync. Those remain separate production stages.
"""
from __future__ import annotations

import argparse
import importlib.util
import json
import sys
from pathlib import Path


HERE = Path(__file__).resolve().parent


def load_module(filename: str, module_name: str):
    path = HERE / filename
    spec = importlib.util.spec_from_file_location(module_name, path)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Cannot load pipeline stage: {path}")
    module = importlib.util.module_from_spec(spec)
    sys.modules[module_name] = module
    spec.loader.exec_module(module)
    return module


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--video", required=True, type=Path)
    parser.add_argument("--dialogue-json", required=True, type=Path)
    parser.add_argument("--output-dir", required=True, type=Path)
    parser.add_argument("--layers", type=Path)
    parser.add_argument("--reuse-existing-dialogue", action="store_true", help="Use the already preflighted WAV and SRT instead of synthesizing speech again.")
    parser.add_argument("--pause-ms", type=int, default=300)
    args = parser.parse_args()

    if not args.video.is_file():
        raise FileNotFoundError(f"Generated shot does not exist: {args.video}")
    if not args.dialogue_json.is_file():
        raise FileNotFoundError(f"Dialogue JSON does not exist: {args.dialogue_json}")
    if args.pause_ms < 0 or args.pause_ms > 3000:
        raise ValueError("pause-ms must be between 0 and 3000")

    dialogue_data = json.loads(args.dialogue_json.read_text(encoding="utf-8"))
    scene_id = str(dialogue_data.get("scene_id") or args.dialogue_json.stem)
    args.output_dir.mkdir(parents=True, exist_ok=True)

    tts = load_module("generate-dialogue-audio.py", "drama_local_tts")
    mixer = load_module("mix-scene-audio.py", "drama_scene_audio_mixer")

    dialogue_wav = args.output_dir / f"{scene_id}.wav"
    subtitle_file = args.output_dir / f"{scene_id}.srt"
    if args.reuse_existing_dialogue:
        if not dialogue_wav.is_file() or not subtitle_file.is_file():
            raise FileNotFoundError("Preflighted dialogue WAV or subtitle file is missing.")
    else:
        dialogue_wav = tts.generate(args.dialogue_json, args.output_dir, args.pause_ms)
    output = args.output_dir / f"{scene_id}-final.mp4"
    mixer.mix(args.video, dialogue_wav, output, args.layers, subtitle_file if subtitle_file.is_file() else None)
    print(json.dumps({
        "status": "scene_audio_video_validated",
        "scene_id": scene_id,
        "video_input": str(args.video),
        "dialogue_audio": str(dialogue_wav),
        "sound_layers_manifest": str(args.layers) if args.layers else None,
        "output": str(output),
        "lip_sync_applied": False,
        "human_review_required": True,
    }, indent=2))


if __name__ == "__main__":
    main()
