#!/usr/bin/env python3
"""Estimate Kaggle GPU session/week needs from a measured render benchmark.

No speed is assumed. Supply seconds-per-frame from an actual test render.
This is a planning calculator only; it does not contact Kaggle or start compute.
"""
from __future__ import annotations

import argparse
import math


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--seconds-per-frame", type=float, required=True,
                        help="Measured wall-clock seconds per generated frame.")
    parser.add_argument("--frames-per-scene", type=int, required=True,
                        help="Frames required for one scene.")
    parser.add_argument("--scenes", type=int, required=True,
                        help="Number of scenes to render.")
    parser.add_argument("--weekly-hours", type=float, required=True,
                        help="Enter the GPU hours currently displayed in your Kaggle account.")
    parser.add_argument("--session-hours", type=float, default=12.0,
                        help="Maximum planned duration per session (default: 12).")
    parser.add_argument("--overhead-percent", type=float, default=20.0,
                        help="Extra time for model load, retries and saving (default: 20).")
    args = parser.parse_args()

    if args.seconds_per_frame <= 0 or args.frames_per_scene <= 0 or args.scenes <= 0:
        parser.error("benchmark, frames-per-scene and scenes must all be positive.")
    if args.weekly_hours <= 0 or args.session_hours <= 0:
        parser.error("weekly-hours and session-hours must be positive.")
    if args.overhead_percent < 0 or args.overhead_percent > 300:
        parser.error("overhead-percent must be between 0 and 300.")

    raw_seconds = args.seconds_per_frame * args.frames_per_scene * args.scenes
    total_seconds = raw_seconds * (1 + args.overhead_percent / 100)
    session_seconds = args.session_hours * 3600
    weekly_seconds = args.weekly_hours * 3600
    sessions = math.ceil(total_seconds / session_seconds)
    weeks = math.ceil(total_seconds / weekly_seconds)

    print("Kaggle GPU compute estimate (based on your measured benchmark)")
    print(f"Scenes: {args.scenes}")
    print(f"Frames per scene: {args.frames_per_scene}")
    print(f"Measured speed: {args.seconds_per_frame:.3f} seconds/frame")
    print(f"Overhead allowance: {args.overhead_percent:.1f}%")
    print(f"Estimated total GPU time: {total_seconds / 3600:.2f} hours")
    print(f"Planned session cap: {args.session_hours:.2f} hours")
    print(f"Sessions required (minimum): {sessions}")
    print(f"Your entered weekly quota: {args.weekly_hours:.2f} hours")
    print(f"Weeks required (minimum): {weeks}")
    print("")
    print("This is an estimate, not a Kaggle quota guarantee. Real speed varies by GPU,")
    print("resolution, model, frame count, memory pressure, queueing and failed attempts.")
    print("A session can also end earlier for platform or resource reasons.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
