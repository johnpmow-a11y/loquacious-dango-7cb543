#!/usr/bin/env python3
"""Validate that an approved scene/shot outline totals the required episode runtime."""
from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any


def validate_runtime(script: dict[str, Any], target_seconds: float = 600.0, tolerance: float = 1.0) -> dict:
    if not isinstance(script, dict) or not isinstance(script.get("scenes"), list) or not script["scenes"]:
        raise ValueError("Approved script must contain a non-empty scenes array.")
    if target_seconds <= 0 or tolerance < 0:
        raise ValueError("Target duration must be positive and tolerance cannot be negative.")
    scenes = script["scenes"]
    if abs(float(target_seconds) - 600.0) <= 0.001 and len(scenes) != 111:
        raise ValueError(f"Every ten-minute episode must contain exactly 111 scenes; found {len(scenes)}.")
    numbers = []
    total = 0.0
    for index, scene in enumerate(scenes, start=1):
        if not isinstance(scene, dict):
            raise ValueError(f"Scene {index} must be an object.")
        number = scene.get("scene_number")
        if isinstance(number, bool) or not isinstance(number, int) or number < 1:
            raise ValueError(f"Scene {index} needs a positive integer scene_number.")
        numbers.append(number)
        try:
            duration = float(scene["duration_seconds"])
        except (KeyError, TypeError, ValueError) as exc:
            raise ValueError(f"Scene {number} needs numeric duration_seconds.") from exc
        if duration < 1.0 or duration > 30.0:
            raise ValueError(f"Scene {number} duration must be between 1 and 30 seconds.")
        total += duration
    if sorted(numbers) != list(range(1, len(scenes) + 1)) or len(set(numbers)) != len(numbers):
        raise ValueError("Scene numbers must be unique and contiguous from 1.")
    difference = total - target_seconds
    if abs(difference) > tolerance:
        raise ValueError(
            f"Episode runtime is {total:.2f}s, target is {target_seconds:.2f}s "
            f"(difference {difference:+.2f}s; tolerance ±{tolerance:.2f}s)."
        )
    return {
        "episode_number": script.get("episode_number"),
        "scene_count": len(scenes),
        "target_seconds": round(target_seconds, 2),
        "planned_seconds": round(total, 2),
        "runtime_minutes": round(total / 60, 2),
        "within_tolerance": True,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--script", required=True, type=Path)
    parser.add_argument("--target-seconds", type=float, default=600.0)
    parser.add_argument("--tolerance-seconds", type=float, default=1.0)
    args = parser.parse_args()
    script = json.loads(args.script.read_text(encoding="utf-8"))
    print(json.dumps(
        validate_runtime(script, args.target_seconds, args.tolerance_seconds),
        indent=2,
    ))


if __name__ == "__main__":
    main()
