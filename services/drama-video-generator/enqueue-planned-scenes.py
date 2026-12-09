#!/usr/bin/env python3
"""Submit a previously validated episode scene plan to the private Supabase queue.

All files are validated before the first insert. Supabase inserts are still
individual requests (not a transaction); if a later request fails, earlier
jobs remain queued and are reported so they are never blindly duplicated.
"""
from __future__ import annotations

import argparse
import importlib.util
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
SPEC = importlib.util.spec_from_file_location(
    "enqueue_drama_scene", HERE / "enqueue-drama-scene.py"
)
QUEUE = importlib.util.module_from_spec(SPEC)
assert SPEC and SPEC.loader
SPEC.loader.exec_module(QUEUE)


def load_plan(directory: Path) -> list[dict]:
    files = sorted(directory.glob("scene-*.job.json"))
    if not files:
        raise ValueError("No scene-*.job.json files found.")
    jobs = [json.loads(path.read_text(encoding="utf-8")) for path in files]
    episode_ids = {job.get("episode_id") for job in jobs}
    if len(episode_ids) != 1:
        raise ValueError("All planned scenes must belong to exactly one episode.")
    numbers = [job.get("scene_number") for job in jobs]
    if any(isinstance(n, bool) or not isinstance(n, int) for n in numbers):
        raise ValueError("Every planned scene must have an integer scene_number.")
    if sorted(numbers) != list(range(1, len(numbers) + 1)) or len(set(numbers)) != len(numbers):
        raise ValueError("Planned scene numbers must be unique and contiguous from 1.")
    # Revalidate each payload at submission time; plan files may have been edited.
    for job in jobs:
        required = {"episode_id", "scene_number", "prompt", "negative_prompt", "workflow", "dialogue"}
        if not required.issubset(job):
            raise ValueError(f"Scene {job.get('scene_number')} is missing required fields.")
        QUEUE.build_payload(
            job["episode_id"], job["scene_number"], job["prompt"],
            job["negative_prompt"], job["workflow"], job["dialogue"],
            job.get("expected_duration_seconds"),
        )
    return sorted(jobs, key=lambda job: job["scene_number"])


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--plan-dir", required=True, type=Path)
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args()
    jobs = load_plan(args.plan_dir)
    if args.dry_run:
        print(json.dumps({
            "dry_run": True, "episode_id": jobs[0]["episode_id"],
            "scene_numbers": [job["scene_number"] for job in jobs],
            "count": len(jobs),
        }, indent=2))
        return
    queued = []
    for job in jobs:
        try:
            row = QUEUE.enqueue(job)
            queued.append({
                "scene_number": job["scene_number"],
                "job_id": row["id"], "status": row["status"],
            })
        except Exception as exc:
            print(json.dumps({
                "queued_before_error": queued,
                "failed_scene_number": job["scene_number"],
                "error": str(exc),
                "instruction": "Inspect existing queued jobs before retrying; do not resubmit the whole plan blindly.",
            }, indent=2))
            raise SystemExit(1)
    print(json.dumps({"episode_id": jobs[0]["episode_id"], "queued": queued}, indent=2))


if __name__ == "__main__":
    main()
