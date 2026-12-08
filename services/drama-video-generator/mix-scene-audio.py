#!/usr/bin/env python3
"""Mix generated dialogue with ambience, music and timed sound effects.

Audio layer manifest format:
{
  "layers": [
    {"file": "ambience.wav", "kind": "ambience", "start_seconds": 0, "volume": 0.18, "loop": true},
    {"file": "music.wav", "kind": "music", "start_seconds": 0, "volume": 0.12, "loop": true},
    {"file": "door.wav", "kind": "sfx", "start_seconds": 14.5, "volume": 0.8, "loop": false}
  ]
}
Dialogue remains the foreground track. Existing audio embedded in the source
video is retained at a reduced level beneath dialogue. This tool does not create
sound assets or lip-sync; it mixes assets that already exist and verifies the MP4.
"""
from __future__ import annotations

import argparse
import json
import math
import subprocess
from pathlib import Path
from typing import Any


VOLUME_LIMITS = {"ambience": 0.5, "music": 0.35, "sfx": 1.5}


def run(command: list[str], timeout: int = 1800) -> subprocess.CompletedProcess:
    return subprocess.run(command, check=True, capture_output=True, text=True, timeout=timeout)


def probe(path: Path) -> tuple[float, set[str]]:
    result = run([
        "ffprobe", "-v", "error", "-show_entries",
        "format=duration:stream=codec_type", "-of", "json", str(path)
    ], timeout=60)
    data = json.loads(result.stdout)
    duration = float(data.get("format", {}).get("duration") or 0)
    streams = {str(s.get("codec_type")) for s in data.get("streams", [])}
    return duration, streams


def load_layers(path: Path | None, video_duration: float) -> list[dict[str, Any]]:
    if path is None:
        return []
    data = json.loads(path.read_text(encoding="utf-8"))
    layers = data.get("layers") if isinstance(data, dict) else None
    if not isinstance(layers, list):
        raise ValueError("Audio layer manifest must contain a layers array.")
    if len(layers) > 20:
        raise ValueError("Audio layer manifest cannot contain more than 20 layers.")
    validated = []
    for index, layer in enumerate(layers):
        if not isinstance(layer, dict):
            raise ValueError(f"Audio layer {index} must be an object.")
        kind = str(layer.get("kind") or "")
        if kind not in VOLUME_LIMITS:
            raise ValueError(f"Audio layer {index} kind must be ambience, music, or sfx.")
        file_path = Path(str(layer.get("file") or "")).expanduser()
        if not file_path.is_file():
            raise FileNotFoundError(f"Audio layer {index} file does not exist: {file_path}")
        start = float(layer.get("start_seconds", 0))
        volume = float(layer.get("volume", 0.15 if kind != "sfx" else 0.8))
        loop_value = layer.get("loop", kind in ("ambience", "music"))
        if not isinstance(loop_value, bool):
            raise ValueError(f"Audio layer {index} loop must be a JSON boolean.")
        loop = loop_value
        if not math.isfinite(start) or start < 0 or start >= video_duration:
            raise ValueError(f"Audio layer {index} start time must be finite and inside the video.")
        if not math.isfinite(volume) or not 0 <= volume <= VOLUME_LIMITS[kind]:
            raise ValueError(
                f"Audio layer {index} volume must be between 0 and {VOLUME_LIMITS[kind]}."
            )
        if kind == "sfx" and loop:
            raise ValueError(f"Sound effect layer {index} cannot loop.")
        validated.append({
            "file": file_path,
            "kind": kind,
            "start": start,
            "volume": volume,
            "loop": loop,
        })
    return validated


def mix(video: Path, dialogue: Path, output: Path, layers_manifest: Path | None = None, subtitles_path: Path | None = None) -> Path:
    video_duration, video_streams = probe(video)
    dialogue_duration, dialogue_streams = probe(dialogue)
    if "video" not in video_streams:
        raise RuntimeError("Source shot has no video stream.")
    if "audio" not in dialogue_streams or dialogue_duration <= 0:
        raise RuntimeError("Dialogue file has no valid audio stream.")
    if video_duration <= 0 or video_duration > 600:
        raise RuntimeError("Source shot duration must be greater than zero and no more than 600 seconds.")
    if dialogue_duration > video_duration + 0.05:
        raise RuntimeError(
            f"Dialogue ({dialogue_duration:.2f}s) exceeds shot duration "
            f"({video_duration:.2f}s); refusing to truncate speech."
        )

    layers = load_layers(layers_manifest, video_duration)
    output.parent.mkdir(parents=True, exist_ok=True)

    command = ["ffmpeg", "-nostdin", "-y", "-i", str(video), "-i", str(dialogue)]
    for layer in layers:
        if layer["loop"]:
            command.extend(["-stream_loop", "-1"])
        command.extend(["-i", str(layer["file"])])
    subtitle_input_index = 2 + len(layers)
    if subtitles_path is not None:
        if not subtitles_path.is_file():
            raise FileNotFoundError(f"Subtitle file does not exist: {subtitles_path}")
        command.extend(["-i", str(subtitles_path)])

    filters = [
        f"[1:a]volume=1.0,apad,atrim=duration={video_duration:.3f},asetpts=PTS-STARTPTS[dialogue]"
    ]
    mix_labels = ["[dialogue]"]
    next_input_index = 2
    # Preserve any sound already present in the generated shot (for example,
    # environmental audio) while keeping synthesized dialogue in the foreground.
    if "audio" in video_streams:
        filters.append(
            f"[0:a]volume=0.35,apad,atrim=duration={video_duration:.3f},"
            "asetpts=PTS-STARTPTS[sourceaudio]"
        )
        mix_labels.append("[sourceaudio]")
    for index, layer in enumerate(layers, start=next_input_index):
        delay_ms = round(layer["start"] * 1000)
        label = f"layer{index}"
        filters.append(
            f"[{index}:a]volume={layer['volume']},adelay={delay_ms}|{delay_ms},"
            f"apad,atrim=duration={video_duration:.3f},asetpts=PTS-STARTPTS[{label}]"
        )
        mix_labels.append(f"[{label}]")

    filters.append(
        "".join(mix_labels)
        + f"amix=inputs={len(mix_labels)}:duration=longest:dropout_transition=2:normalize=0,"
        + "alimiter=limit=0.95[aout]"
    )
    command.extend([
        "-filter_complex", ";".join(filters),
        "-map", "0:v:0", "-map", "[aout]",
        *(["-map", f"{subtitle_input_index}:0", "-c:s", "mov_text", "-metadata:s:s:0", "title=Subtitles"] if subtitles_path is not None else []),
        "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "veryfast", "-crf", "20",
        "-c:a", "aac", "-b:a", "192k", "-t", f"{video_duration:.3f}",
        "-movflags", "+faststart", str(output),
    ])
    run(command, timeout=1800)

    duration, streams = probe(output)
    if not {"video", "audio"}.issubset(streams) or abs(duration - video_duration) > 0.25:
        raise RuntimeError("Mixed scene failed stream or duration validation.")
    decode = subprocess.run(
        ["ffmpeg", "-nostdin", "-v", "error", "-i", str(output),
         "-map", "0:v:0", "-map", "0:a:0", "-f", "null", "-"],
        capture_output=True, text=True, timeout=1800,
    )
    if decode.returncode:
        raise RuntimeError(f"Mixed scene failed full decode: {(decode.stderr or '')[-1500:]}")
    print(f"Verified audio mix: {output} ({duration:.2f}s, {len(layers)} additional layers)")
    return output


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--video", required=True, type=Path)
    parser.add_argument("--dialogue", required=True, type=Path)
    parser.add_argument("--layers", type=Path, help="Optional JSON manifest for ambience, music and timed SFX.")
    parser.add_argument("--subtitles", type=Path, help="Optional timed SRT subtitle track.")
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    mix(args.video, args.dialogue, args.output, args.layers, args.subtitles)


if __name__ == "__main__":
    main()
