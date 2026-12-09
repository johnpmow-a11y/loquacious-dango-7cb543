#!/usr/bin/env python3
"""Collect a complete, ready episode from private Supabase or R2 storage for assembly.

This is a read-only collector: it never changes job/episode statuses and never
publishes. It refuses partial, failed, duplicate, or non-contiguous scene sets.
"""
from __future__ import annotations

import argparse
import json
import math
import os
import re
import tempfile
from datetime import datetime
from pathlib import Path
from urllib.parse import quote

import requests
from r2_storage import download_file as download_r2_file


UUID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$", re.I)
BUCKET = os.environ.get("DRAMA_MEDIA_BUCKET", "aam-social-media")


def config() -> tuple[str, str]:
    url = os.environ.get("SUPABASE_URL", "").rstrip("/")
    key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "")
    if not url or not key:
        raise RuntimeError("SUPABASE_URL and server-only SUPABASE_SERVICE_ROLE_KEY are required.")
    return url, key


def headers(key: str) -> dict[str, str]:
    result = {"apikey": key}
    # Supabase sb_secret_ keys are API keys, not JWTs; legacy service-role
    # JWTs still require the Authorization Bearer header.
    if not key.startswith("sb_secret_"):
        result["Authorization"] = f"Bearer {key}"
    return result


def fetch_json(url: str, key: str, path: str) -> list[dict]:
    response = requests.get(f"{url}/rest/v1/{path}", headers=headers(key), timeout=45)
    response.raise_for_status()
    data = response.json()
    if not isinstance(data, list):
        raise RuntimeError("Supabase returned an unexpected response.")
    return data


def validate_episode(episode: dict, url: str = "", key: str = "") -> tuple[int, str, str, str]:
    number = episode.get("episode_number")
    title = str(episode.get("title") or "").strip()
    release_at = episode.get("release_at")
    if isinstance(number, bool) or not isinstance(number, int) or number < 1:
        raise RuntimeError("Episode record has no valid positive episode_number.")
    if not title or len(title) > 160:
        raise RuntimeError("Episode record has no valid title.")
    if not isinstance(release_at, str):
        raise RuntimeError("Episode record has no planned release_at date.")
    try:
        release_date = datetime.fromisoformat(release_at.replace("Z", "+00:00")).date().isoformat()
    except ValueError as exc:
        raise RuntimeError("Episode release_at is not a valid timestamp.") from exc
    project_id = episode.get("movie_project_id")
    series_title = "The Last Bus Home"
    if project_id:
        projects = fetch_json(
            url, key,
            f"aam_movie_studio_projects?select=id,title&id=eq.{quote(str(project_id))}&limit=1",
        )
        if not projects or not str(projects[0].get("title") or "").strip():
            raise RuntimeError("The linked Movie Studio project title could not be found.")
        series_title = str(projects[0]["title"]).strip()
    return number, title, release_date, series_title


def validate_scene_storage_path(output_path: str, episode_id: str, scene_number: int) -> None:
    """Require a ready scene object to belong to this exact episode and scene."""
    supabase_prefix = f"admin/drama-generated/{episode_id}/scene-{scene_number:03d}-"
    if isinstance(output_path, str) and output_path.startswith(supabase_prefix):
        return
    bucket_name = os.environ.get("R2_BUCKET_NAME", "").strip()
    r2_prefix = f"r2://{bucket_name}/admin/drama-generated/{episode_id}/scene-{scene_number:03d}-"
    if bucket_name and isinstance(output_path, str) and output_path.startswith(r2_prefix):
        return
    raise RuntimeError(
        f"Scene {scene_number:03d} output is not linked to this episode's private scene storage."
    )


def validate_jobs(jobs: list[dict], episode_id: str | None = None) -> list[dict]:
    if not jobs:
        raise RuntimeError("No scene jobs exist for this episode.")
    ordered = sorted(jobs, key=lambda row: row.get("scene_number", 0))
    for expected, job in enumerate(ordered, start=1):
        if job.get("scene_number") != expected:
            raise RuntimeError(f"Scene jobs must be contiguous from 1; expected Scene {expected:03d}.")
        if job.get("status") != "ready":
            raise RuntimeError(f"Scene {expected:03d} is {job.get('status')!r}, not ready.")
        path = job.get("output_media_path")
        if episode_id is not None:
            validate_scene_storage_path(path, episode_id, expected)
        elif not isinstance(path, str) or not (path.startswith("admin/drama-generated/") or path.startswith("r2://")):
            raise RuntimeError(f"Scene {expected:03d} has no valid private output media path.")
        duration = job.get("output_duration_seconds")
        if isinstance(duration, bool) or not isinstance(duration, (int, float)) or not math.isfinite(float(duration)) or duration <= 0:
            raise RuntimeError(f"Scene {expected:03d} has no valid measured duration.")
    if len(ordered) != 111:
        raise RuntimeError(f"Every episode must contain exactly 111 ready scenes; found {len(ordered)}.")
    return ordered


def download_scene(url: str, key: str, object_path: str, destination: Path) -> None:
    if object_path.startswith("r2://"):
        total = download_r2_file(object_path, destination, max_bytes=100 * 1024 * 1024)
    else:
        safe_path = quote(object_path, safe="/")
        response = requests.get(
            f"{url}/storage/v1/object/{BUCKET}/{safe_path}",
            headers=headers(key), stream=True, timeout=(30, 300),
        )
        response.raise_for_status()
        total = 0
        with destination.open("xb") as target:
            for chunk in response.iter_content(1024 * 1024):
                if not chunk:
                    continue
                total += len(chunk)
                if total > 100 * 1024 * 1024:
                    raise RuntimeError(f"{object_path}: scene exceeds the 100 MB storage limit.")
                target.write(chunk)
    if total < 1024:
        destination.unlink(missing_ok=True)
        raise RuntimeError(f"{object_path}: downloaded scene is empty or incomplete.")


def collect(episode_id: str, output_dir: Path) -> Path:
    if not UUID_RE.fullmatch(episode_id):
        raise RuntimeError("episode_id must be a valid UUID.")
    url, key = config()
    episodes = fetch_json(
        url, key,
        f"aam_drama_episodes?select=id,episode_number,title,release_at,movie_project_id&id=eq.{episode_id}&limit=1",
    )
    if not episodes:
        raise RuntimeError("Episode record was not found.")
    number, title, release_date, series_title = validate_episode(episodes[0], url, key)
    jobs = fetch_json(
        url, key,
        f"aam_drama_generation_jobs?select=scene_number,status,output_media_path,output_duration_seconds"
        f"&episode_id=eq.{episode_id}&order=scene_number.asc",
    )
    ordered = validate_jobs(jobs, episode_id)

    output_dir = output_dir.resolve()
    scenes_dir = output_dir / "scenes"
    output_dir.mkdir(parents=True, exist_ok=True)
    scenes_dir.mkdir(parents=True, exist_ok=True)
    manifest_path = output_dir / "episode-manifest.json"
    if manifest_path.exists():
        raise FileExistsError(f"{manifest_path} already exists; refusing to overwrite an earlier manifest.")

    scene_entries = []
    with tempfile.TemporaryDirectory(prefix="aam-scene-collect-", dir=output_dir) as temp_dir:
        temp = Path(temp_dir)
        staged = []
        for job in ordered:
            scene_no = int(job["scene_number"])
            final_path = scenes_dir / f"scene-{scene_no:03d}.mp4"
            if final_path.exists():
                raise FileExistsError(f"{final_path} already exists; refusing to overwrite a prior scene.")
            staged_path = temp / final_path.name
            download_scene(url, key, job["output_media_path"], staged_path)
            staged.append((staged_path, final_path))
            scene_entries.append({
                "scene": scene_no,
                "scene_number": scene_no,
                "file": f"scenes/{final_path.name}",
                "duration_seconds": float(job["output_duration_seconds"]),
            })
        manifest = {
            "series": series_title,
            "episode_number": number,
            "title": title,
            "release_date": release_date,
            "scenes": scene_entries,
        }
        temporary_manifest = temp / "episode-manifest.json"
        temporary_manifest.write_text(
            json.dumps(manifest, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
        moved = []
        try:
            for staged_path, final_path in staged:
                final_path.parent.mkdir(parents=True, exist_ok=True)
                staged_path.replace(final_path)
                moved.append(final_path)
            temporary_manifest.replace(manifest_path)
        except Exception:
            for committed_path in moved:
                committed_path.unlink(missing_ok=True)
            raise

    print(f"COLLECTED episode={number:03d} scenes={len(scene_entries)} manifest={manifest_path}")
    return manifest_path


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--episode-id", required=True)
    parser.add_argument("--output-dir", required=True, type=Path)
    args = parser.parse_args()
    collect(args.episode_id, args.output_dir)


if __name__ == "__main__":
    main()
