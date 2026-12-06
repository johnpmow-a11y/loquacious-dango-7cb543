#!/usr/bin/env python3
"""Validate that a shot is safe to send through single-speaker MuseTalk lip-sync.

MuseTalk applies one audio track to the visible face in a shot. This gate
refuses multi-speaker dialogue rather than animating the wrong actor.
"""
from __future__ import annotations

import argparse
import json
import math
import wave
from pathlib import Path
from typing import Any


def validate_manifest(manifest: dict[str, Any], audio_path: Path, video_duration: float) -> dict:
    if not isinstance(manifest, dict):
        raise ValueError("Dialogue timing manifest must be a JSON object.")
    lines = manifest.get("dialogue")
    if not isinstance(lines, list) or not lines:
        raise ValueError("Dialogue timing manifest has no dialogue lines.")
    if any(not isinstance(line, dict) for line in lines):
        raise ValueError("Every dialogue timing line must be an object.")
    speakers = {str(line.get("speaker") or "").strip() for line in lines}
    if "" in speakers or len(speakers) != 1:
        raise ValueError(
            "MuseTalk input must be a single-speaker shot. Split multi-speaker dialogue into separate shots."
        )
    if not math.isfinite(video_duration) or video_duration <= 0:
        raise ValueError("Video duration must be finite and positive.")
    previous_end = 0.0
    for index, line in enumerate(lines, start=1):
        if not isinstance(line, dict):
            raise ValueError(f"Dialogue timing line {index} must be an object.")
        try:
            start = float(line["start_seconds"])
            end = float(line["end_seconds"])
        except (KeyError, TypeError, ValueError) as exc:
            raise ValueError(f"Dialogue timing line {index} needs numeric start_seconds and end_seconds.") from exc
        if not math.isfinite(start) or not math.isfinite(end):
            raise ValueError(f"Dialogue timing line {index} has non-finite timing.")
        if start < previous_end or end <= start:
            raise ValueError(f"Dialogue timing line {index} has overlapping or invalid timing.")
        previous_end = end
    if not audio_path.is_file() or audio_path.stat().st_size == 0:
        raise ValueError(f"Dialogue audio is missing: {audio_path}")
    with wave.open(str(audio_path), "rb") as wav:
        audio_duration = wav.getnframes() / float(wav.getframerate())
    if not math.isfinite(audio_duration) or audio_duration <= 0:
        raise ValueError("Dialogue audio has no finite positive duration.")
    if previous_end > audio_duration + 0.15:
        raise ValueError("A dialogue timing line extends beyond the supplied WAV.")
    declared = float(manifest.get("duration_seconds") or 0)
    if declared <= 0 or abs(declared - audio_duration) > 0.15:
        raise ValueError("Timing manifest duration does not match the supplied WAV.")
    if audio_duration > video_duration + 0.15:
        raise ValueError("Dialogue audio is longer than the shot; refusing to truncate or stretch it.")
    return {
        "speaker": next(iter(speakers)),
        "dialogue_lines": len(lines),
        "audio_duration_seconds": round(audio_duration, 3),
        "video_duration_seconds": round(video_duration, 3),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--timing-manifest", required=True, type=Path)
    parser.add_argument("--audio", required=True, type=Path)
    parser.add_argument("--video-duration", required=True, type=float)
    args = parser.parse_args()
    manifest = json.loads(args.timing_manifest.read_text(encoding="utf-8"))
    print(json.dumps(validate_manifest(manifest, args.audio, args.video_duration), indent=2))


if __name__ == "__main__":
    main()
