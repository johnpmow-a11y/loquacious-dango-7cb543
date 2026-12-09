#!/usr/bin/env python3
"""Mux locally generated dialogue into a generated video without silently truncating it."""
from __future__ import annotations

import argparse
import json
import subprocess
from pathlib import Path


def probe(path: Path) -> tuple[float, bool, bool]:
    result = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries",
         "format=duration:stream=codec_type", "-of", "json", str(path)],
        check=True, capture_output=True, text=True, timeout=45,
    )
    data = json.loads(result.stdout)
    duration = float(data.get("format", {}).get("duration") or 0)
    types = [stream.get("codec_type") for stream in data.get("streams", [])]
    return duration, "video" in types, "audio" in types


def mux(video: Path, dialogue: Path, output: Path) -> Path:
    video_duration, has_video, _ = probe(video)
    audio_duration, _, has_audio = probe(dialogue)
    if not has_video:
        raise RuntimeError("Input video has no video stream.")
    if not has_audio:
        raise RuntimeError("Dialogue WAV has no audio stream.")
    if video_duration <= 0 or audio_duration <= 0:
        raise RuntimeError("Input video or dialogue has an invalid duration.")
    if audio_duration > video_duration + 0.05:
        raise RuntimeError(
            f"Dialogue ({audio_duration:.2f}s) is longer than the generated shot "
            f"({video_duration:.2f}s). Refusing to truncate speech or freeze/loop the actor."
        )
    output.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(
        ["ffmpeg", "-nostdin", "-y", "-i", str(video), "-i", str(dialogue),
         "-map", "0:v:0", "-map", "1:a:0", "-c:v", "libx264", "-pix_fmt", "yuv420p",
         "-preset", "veryfast", "-crf", "20", "-c:a", "aac", "-b:a", "192k",
         "-af", "apad=pad_dur=0.15", "-t", f"{video_duration:.3f}",
         "-movflags", "+faststart", str(output)],
        check=True, capture_output=True, text=True, timeout=600,
    )
    out_duration, out_video, out_audio = probe(output)
    if not out_video or not out_audio or out_duration <= 0:
        raise RuntimeError("Muxed scene did not contain valid video and audio streams.")
    check = subprocess.run(
        ["ffmpeg", "-nostdin", "-v", "error", "-i", str(output),
         "-map", "0:v:0", "-map", "0:a:0", "-f", "null", "-"],
        capture_output=True, text=True, timeout=900,
    )
    if check.returncode:
        raise RuntimeError(f"Muxed scene failed full decode: {(check.stderr or '')[-1000:]}")
    print(f"Created audio/video scene: {output} ({out_duration:.2f}s)")
    return output


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--video", required=True, type=Path)
    parser.add_argument("--dialogue", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    mux(args.video, args.dialogue, args.output)


if __name__ == "__main__":
    main()
