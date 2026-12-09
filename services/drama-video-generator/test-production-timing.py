#!/usr/bin/env python3
"""Offline regression checks for the exact ten-minute Wan episode timing."""
from __future__ import annotations

import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
workflow = json.loads((HERE / "wan21-t2v-1.3b-api.json").read_text(encoding="utf-8"))
latent = next(
    node for node in workflow.values()
    if node.get("class_type") == "EmptyHunyuanLatentVideo"
)
create_video = next(
    node for node in workflow.values()
    if node.get("class_type") == "CreateVideo"
)
frames = int(latent["inputs"]["length"])
fps = float(create_video["inputs"]["fps"])
shot_seconds = frames / fps
shot_count = 111
planned_seconds = shot_seconds * shot_count
assert frames == 81, f"Expected 81 Wan frames, got {frames}"
assert abs(fps - 14.985) < 0.000001, f"Expected exact-ten-minute frame rate 14.985 fps, got {fps}"
assert abs(shot_seconds - (600.0 / shot_count)) < 0.000001, shot_seconds
assert abs(planned_seconds - 600.0) < 0.001, planned_seconds

planner = (HERE / "plan-drama-episode.py").read_text(encoding="utf-8")
assembler = (HERE / "assemble-drama-episode.py").read_text(encoding="utf-8")
assert "must target exactly 600 seconds" in planner
assert "must be assembled to exactly 600 seconds" in assembler
assert "tpad=stop_mode=clone" in assembler
assert "apad=pad_dur=1" in assembler
assert "duration={target_seconds:.3f}" in assembler
assert "abs(duration - target_seconds) > 0.001" in assembler

print(
    "TEN_MINUTE_TIMING_OK "
    f"frames={frames} fps={fps:g} shot_seconds={shot_seconds:.3f} "
    f"shots={shot_count} planned_seconds={planned_seconds:.3f} "
    "final_seconds=600.000"
)
