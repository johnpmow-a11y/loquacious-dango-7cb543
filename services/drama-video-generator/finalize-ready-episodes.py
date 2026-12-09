#!/usr/bin/env python3
"""Automatically assemble and register an episode once all 111 scene jobs are ready.

The final MP4 is never published here. Registration moves the episode to the
Admin Studio's quality-check gate; an administrator must still play and approve it.
"""
from __future__ import annotations

import argparse
import json
import math
import os
import subprocess
import sys
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import quote

import requests

HERE = Path(__file__).resolve().parent
SCENE_COUNT = 111
BUCKET = os.environ.get("DRAMA_MEDIA_BUCKET", "aam-social-media")


def config() -> tuple[str, str]:
    url = os.environ.get("SUPABASE_URL", "").rstrip("/")
    key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "")
    if not url or not key:
        raise RuntimeError("SUPABASE_URL and server-only SUPABASE_SERVICE_ROLE_KEY are required.")
    return url, key


def headers(key: str, extra: dict | None = None) -> dict:
    result = {"apikey": key, "Content-Type": "application/json"}
    # Supabase sb_secret_ keys are API keys, not JWTs; legacy service-role
    # JWTs still require the Authorization Bearer header.
    if not key.startswith("sb_secret_"):
        result["Authorization"] = f"Bearer {key}"
    result.update(extra or {})
    return result


def fetch_rows(url: str, key: str, path: str) -> list[dict]:
    response = requests.get(f"{url}/rest/v1/{path}", headers=headers(key), timeout=45)
    response.raise_for_status()
    rows = response.json()
    if not isinstance(rows, list):
        raise RuntimeError("Supabase returned an unexpected response while checking episode readiness.")
    return rows


def patch_rows(url: str, key: str, path: str, values: dict) -> list[dict]:
    response = requests.patch(
        f"{url}/rest/v1/{path}",
        headers=headers(key, {"Prefer": "return=representation"}),
        json=values,
        timeout=45,
    )
    response.raise_for_status()
    rows = response.json()
    return rows if isinstance(rows, list) else []


def ready_scene_batch(jobs: list[dict]) -> bool:
    if len(jobs) != SCENE_COUNT:
        return False
    ordered = sorted(jobs, key=lambda row: row.get("scene_number", 0))
    for expected, job in enumerate(ordered, start=1):
        if job.get("scene_number") != expected or job.get("status") != "ready":
            return False
        path = job.get("output_media_path")
        if not isinstance(path, str) or not (path.startswith("admin/drama-generated/") or path.startswith("r2://")):
            return False
        raw_duration = job.get("output_duration_seconds")
        if isinstance(raw_duration, bool):
            return False
        try:
            duration = float(raw_duration)
        except (TypeError, ValueError):
            return False
        if not math.isfinite(duration) or not 0 < duration <= 30:
            return False
    total = sum(float(row["output_duration_seconds"]) for row in ordered)
    return abs(total - 600.0) <= 1.0


def finalize_one(url: str, key: str, episode: dict, work_root: Path) -> bool:
    episode_id = str(episode["id"])
    # Atomic compare-and-set prevents two worker processes finalizing the same episode.
    claimed = patch_rows(
        url, key,
        f"aam_drama_episodes?id=eq.{quote(episode_id)}&status=eq.draft&production_status=in.(queued,rendering)",
        {"production_status": "assembling", "last_error": None, "updated_at": datetime.now(timezone.utc).isoformat()},
    )
    if not claimed:
        return False

    try:
        with tempfile.TemporaryDirectory(prefix=f"aam-finalize-{episode_id[:8]}-", dir=work_root) as tmp:
            output_dir = Path(tmp)
            manifest = output_dir / "episode-manifest.json"
            video = output_dir / "episode-final.mp4"
            subprocess.run(
                [sys.executable, str(HERE / "collect-ready-episode-scenes.py"),
                 "--episode-id", episode_id, "--output-dir", str(output_dir)],
                check=True, capture_output=True, text=True, timeout=3600,
            )
            subprocess.run(
                [sys.executable, str(HERE / "assemble-drama-episode.py"),
                 "--manifest", str(manifest), "--output", str(video),
                 "--target-seconds", "600", "--tolerance-seconds", "1"],
                check=True, capture_output=True, text=True, timeout=7200,
            )
            # Store the finished episode as short HLS transport-stream objects.
            # This keeps every Supabase Storage object below its 50 MiB Free-plan cap
            # without reducing the approved MP4's video bitrate or visual quality.
            hls_dir = output_dir / "hls"
            hls_dir.mkdir(parents=True, exist_ok=True)
            playlist = hls_dir / "index.m3u8"
            subprocess.run(
                ["ffmpeg", "-nostdin", "-y", "-i", str(video),
                 "-map", "0:v:0", "-map", "0:a:0", "-c", "copy",
                 "-f", "hls", "-hls_time", "6", "-hls_list_size", "0",
                 "-hls_playlist_type", "vod", "-hls_flags", "independent_segments",
                 "-hls_segment_filename", str(hls_dir / "segment_%05d.ts"),
                 str(playlist)],
                check=True, capture_output=True, text=True, timeout=1800,
            )
            # Preserve the first embedded subtitle track as a separate WebVTT
            # sidecar so the HLS player can display captions without losing them.
            subtitle_probe = subprocess.run(
                ["ffprobe", "-v", "error", "-select_streams", "s",
                 "-show_entries", "stream=index", "-of", "json", str(video)],
                check=True, capture_output=True, text=True, timeout=60,
            )
            subtitle_streams = json.loads(subtitle_probe.stdout).get("streams", [])
            if subtitle_streams:
                subprocess.run(
                    ["ffmpeg", "-nostdin", "-y", "-i", str(video), "-map", "0:s:0",
                     "-c:s", "webvtt", str(hls_dir / "subtitles.vtt")],
                    check=True, capture_output=True, text=True, timeout=300,
                )
            subprocess.run(
                [sys.executable, str(HERE / "register-assembled-episode.py"),
                 "--episode-id", episode_id, "--video", str(video), "--manifest", str(manifest),
                 "--hls-dir", str(hls_dir)],
                check=True, capture_output=True, text=True, timeout=1800,
            )
        print(f"FINALIZATION_COMPLETE episode_id={episode_id}; status=quality_check")
        return True
    except Exception as exc:
        message = str(exc)
        if isinstance(exc, subprocess.CalledProcessError):
            message = (exc.stderr or exc.stdout or message)[-2500:]
        patch_rows(
            url, key,
            f"aam_drama_episodes?id=eq.{quote(episode_id)}&production_status=eq.assembling",
            {"production_status": "rendering", "last_error": f"Automatic assembly failed: {message}"[:4000],
             "updated_at": datetime.now(timezone.utc).isoformat()},
        )
        print(f"FINALIZATION_RETRY episode_id={episode_id}: {message[-1200:]}")
        return False


def run(max_episodes: int = 1, episode_id: str | None = None) -> int:
    url, key = config()
    work_root = Path(os.environ.get("DRAMA_FINALIZE_WORK_DIR", "/tmp/aam-drama-finalize")).resolve()
    work_root.mkdir(parents=True, exist_ok=True)

    # Recover a finalization claim left behind by a worker that was terminated
    # for more than three hours. Normal assembly is protected from being stolen.
    stale_before = (datetime.now(timezone.utc) - timedelta(hours=3)).isoformat()
    patch_rows(
        url, key,
        f"aam_drama_episodes?production_status=eq.assembling&updated_at=lt.{quote(stale_before, safe='')}",
        {"production_status": "rendering", "last_error": "Recovered an expired automatic-assembly claim.",
         "updated_at": datetime.now(timezone.utc).isoformat()},
    )

    if episode_id:
        candidates = fetch_rows(
            url, key,
            f"aam_drama_episodes?select=id,episode_number,title,status,production_status"
            f"&id=eq.{quote(episode_id)}&status=eq.draft&production_status=in.(queued,rendering)&limit=1",
        )
    else:
        candidates = fetch_rows(
            url, key,
            "aam_drama_episodes?select=id,episode_number,title,status,production_status"
            "&status=eq.draft&production_status=in.(queued,rendering)&order=created_at.asc&limit=50",
        )
    completed = 0
    attempted = 0
    for episode in candidates:
        episode_id = str(episode.get("id") or "")
        jobs = fetch_rows(
            url, key,
            f"aam_drama_generation_jobs?select=scene_number,status,output_media_path,output_duration_seconds"
            f"&episode_id=eq.{quote(episode_id)}&order=scene_number.asc",
        )
        if not ready_scene_batch(jobs):
            continue
        attempted += 1
        if finalize_one(url, key, episode, work_root):
            completed += 1
        if attempted >= max_episodes:
            break
    if attempted == 0:
        print("NO_COMPLETE_EPISODE_READY_FOR_ASSEMBLY")
    return completed


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--max-episodes", type=int, default=1)
    parser.add_argument("--episode-id", default=None, help="Check only this episode instead of scanning the queue.")
    args = parser.parse_args()
    if args.max_episodes < 1:
        raise SystemExit("--max-episodes must be at least 1.")
    run(args.max_episodes, args.episode_id)


if __name__ == "__main__":
    main()
