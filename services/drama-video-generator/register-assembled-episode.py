#!/usr/bin/env python3
"""Validate and register a finished local episode MP4 in private Supabase storage.

The file is uploaded only after the manifest, scene queue, streams, duration,
portrait dimensions, MP4 identity tags, and complete audio/video decode pass.
This command does not approve or publish the episode.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import quote

import requests
from r2_storage import enabled as r2_enabled, upload_file as upload_r2_file


UUID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$", re.I)
BUCKET = os.environ.get("DRAMA_MEDIA_BUCKET", "aam-social-media")
# Supabase Free currently enforces a 50 MiB maximum for each object.
# A user-configured value must never silently override that plan-level cap.
SUPABASE_FREE_OBJECT_LIMIT = 50 * 1024 * 1024
_configured_max_bytes = int(os.environ.get(
    "DRAMA_MAX_EPISODE_BYTES",
    str(2 * 1024 * 1024 * 1024 if os.environ.get("DRAMA_STORAGE_PROVIDER", "supabase").strip().lower() == "r2" else SUPABASE_FREE_OBJECT_LIMIT),
))
MAX_BYTES = _configured_max_bytes if r2_enabled() else min(_configured_max_bytes, SUPABASE_FREE_OBJECT_LIMIT)


def run(args: list[str], timeout: int = 900) -> subprocess.CompletedProcess:
    return subprocess.run(args, check=True, capture_output=True, text=True, timeout=timeout)


def inspect_video(path: Path, expected_number: int, expected_title: str, expected_date: str,
                  target_seconds: float = 600.0, tolerance: float = 1.0, enforce_upload_limit: bool = True) -> float:
    if not path.is_file() or path.stat().st_size < 1024:
        raise RuntimeError("Finished episode MP4 is missing or empty.")
    if enforce_upload_limit and path.stat().st_size > MAX_BYTES:
        raise RuntimeError(
            f"Episode MP4 is {path.stat().st_size} bytes, above the active {MAX_BYTES}-byte "
            "single-object limit. Supabase Free cannot store this episode as one MP4; "
            "the worker and player must use segmented HLS storage for this file."
        )
    result = run([
        "ffprobe", "-v", "error", "-show_entries",
        "format=duration:format_tags=title,episode_number,date:stream=codec_type,codec_name,width,height",
        "-of", "json", str(path),
    ], timeout=60)
    data = json.loads(result.stdout)
    streams = data.get("streams", [])
    video = next((row for row in streams if row.get("codec_type") == "video"), None)
    audio = next((row for row in streams if row.get("codec_type") == "audio"), None)
    duration = float(data.get("format", {}).get("duration") or 0)
    tags = {str(k).lower(): str(v) for k, v in data.get("format", {}).get("tags", {}).items()}
    if not video or not audio or video.get("codec_name") != "h264" or audio.get("codec_name") != "aac":
        raise RuntimeError("Final episode must contain H.264 video and AAC audio.")
    if (int(video.get("width", 0)), int(video.get("height", 0))) != (1080, 1920):
        raise RuntimeError("Final episode must be 1080x1920 portrait.")
    if abs(duration - target_seconds) > tolerance:
        raise RuntimeError(f"Final episode runtime {duration:.2f}s is outside the approved target.")
    if tags.get("episode_number") != str(expected_number):
        raise RuntimeError("MP4 episode_number metadata does not match the episode record.")
    if tags.get("date") != expected_date:
        raise RuntimeError("MP4 release-date metadata does not match the episode record.")
    if tags.get("title") != f"Episode {expected_number:03d} — {expected_title}":
        raise RuntimeError("MP4 title metadata does not match the episode record.")
    run([
        "ffmpeg", "-nostdin", "-v", "error", "-i", str(path),
        "-map", "0:v:0", "-map", "0:a:0", "-f", "null", "-",
    ], timeout=1800)
    return duration


def api_headers(key: str) -> dict[str, str]:
    result = {"apikey": key, "Content-Type": "application/json"}
    # Supabase sb_secret_ keys are API keys, not JWTs; legacy service-role
    # JWTs still require the Authorization Bearer header.
    if not key.startswith("sb_secret_"):
        result["Authorization"] = f"Bearer {key}"
    return result


def request_json(url: str, key: str, path: str) -> list[dict]:
    response = requests.get(f"{url}/rest/v1/{path}", headers=api_headers(key), timeout=45)
    response.raise_for_status()
    return response.json()


def validate_hls_playlist(playlist: Path, hls_dir: Path, max_bytes: int = MAX_BYTES) -> list[Path]:
    if not playlist.is_file():
        raise RuntimeError("HLS playlist is missing; refusing to register an incomplete segmented episode.")
    lines = playlist.read_text(encoding="utf-8").splitlines()
    if not lines or lines[0].strip() != "#EXTM3U" or "#EXT-X-ENDLIST" not in lines:
        raise RuntimeError("HLS playlist is incomplete or is not a finished VOD playlist.")
    segments: list[Path] = []
    durations: list[float] = []
    for line in lines:
        value = line.strip()
        if value.startswith("#EXTINF:"):
            try:
                durations.append(float(value.split(":", 1)[1].split(",", 1)[0]))
            except ValueError as exc:
                raise RuntimeError("HLS playlist contains an invalid segment duration.") from exc
        elif value and not value.startswith("#"):
            relative = Path(value)
            if relative.is_absolute() or len(relative.parts) != 1 or relative.name != value or value in (".", ".."):
                raise RuntimeError("HLS playlist contains an unsafe segment path.")
            segment = (hls_dir / value).resolve()
            try:
                segment.relative_to(hls_dir.resolve())
            except ValueError as exc:
                raise RuntimeError("HLS segment escapes its output directory.") from exc
            if not segment.is_file() or segment.stat().st_size < 188 or segment.stat().st_size > max_bytes:
                raise RuntimeError(f"HLS segment {value} is missing, empty or exceeds the active per-object upload limit.")
            segments.append(segment)
    if not segments or len(segments) != len(durations):
        raise RuntimeError("HLS playlist segment references and EXTINF durations do not match.")
    if abs(sum(durations) - 600.0) > 0.1:
        raise RuntimeError(f"HLS segment runtime {sum(durations):.3f}s is not the complete 600-second episode.")
    return segments


def register(episode_id: str, video: Path, manifest_path: Path, hls_dir: Path | None = None) -> dict:
    if not UUID_RE.fullmatch(episode_id):
        raise RuntimeError("episode_id must be a valid UUID.")
    url = os.environ.get("SUPABASE_URL", "").rstrip("/")
    key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "")
    if not url or not key:
        raise RuntimeError("SUPABASE_URL and server-only SUPABASE_SERVICE_ROLE_KEY are required.")
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    if not isinstance(manifest, dict) or not isinstance(manifest.get("scenes"), list) or not manifest["scenes"]:
        raise RuntimeError("A complete episode manifest with ordered scenes is required.")

    episodes = request_json(
        url, key,
        f"aam_drama_episodes?select=id,episode_number,title,release_at,status,production_status"
        f"&id=eq.{episode_id}&limit=1",
    )
    if not episodes:
        raise RuntimeError("Episode record was not found.")
    episode = episodes[0]
    if episode.get("status") == "published" or episode.get("production_status") in ("approved", "published"):
        raise RuntimeError("Approved or published episodes cannot be replaced by this registration command.")
    number = episode.get("episode_number")
    title = str(episode.get("title") or "").strip()
    release_at = episode.get("release_at")
    if not isinstance(release_at, str):
        raise RuntimeError("Episode record has no planned release date.")
    release_date = datetime.fromisoformat(release_at.replace("Z", "+00:00")).date().isoformat()
    if manifest.get("episode_number") != number or manifest.get("title") != title or manifest.get("release_date") != release_date:
        raise RuntimeError("Episode manifest identity does not match the authoritative episode database record.")

    manifest_base = manifest_path.resolve().parent
    jobs = request_json(
        url, key,
        f"aam_drama_generation_jobs?select=scene_number,status,output_media_path,output_duration_seconds&episode_id=eq.{episode_id}&order=scene_number.asc",
    )
    if len(jobs) != len(manifest["scenes"]):
        raise RuntimeError("Manifest scene count does not match the episode's queued scene jobs.")
    planned_total = 0.0
    for expected, job in enumerate(jobs, start=1):
        if job.get("scene_number") != expected or job.get("status") != "ready":
            raise RuntimeError(f"Scene {expected:03d} is missing, out of order, or not ready.")
        scene = manifest["scenes"][expected - 1]
        if scene.get("scene_number") != expected:
            raise RuntimeError(f"Manifest scene {expected:03d} is missing or out of order.")
        scene_file = scene.get("file")
        if not isinstance(scene_file, str) or Path(scene_file).is_absolute() or ".." in Path(scene_file).parts:
            raise RuntimeError(f"Manifest Scene {expected:03d} has an unsafe local file path.")
        scene_path = (manifest_base / scene_file).resolve()
        try:
            scene_path.relative_to(manifest_base)
        except ValueError as exc:
            raise RuntimeError(f"Manifest Scene {expected:03d} escapes its manifest directory.") from exc
        if not scene_path.is_file() or scene_path.stat().st_size < 1024:
            raise RuntimeError(f"Manifest Scene {expected:03d} file is missing or empty.")
        try:
            manifest_duration = float(scene.get("duration_seconds"))
            stored_duration = float(job.get("output_duration_seconds"))
        except (TypeError, ValueError) as exc:
            raise RuntimeError(f"Scene {expected:03d} has no valid measured duration.") from exc
        if abs(manifest_duration - stored_duration) > 0.01:
            raise RuntimeError(f"Manifest Scene {expected:03d} duration does not match the completed scene record.")
        planned_total += manifest_duration
        output_path = job.get("output_media_path")
        if not isinstance(output_path, str) or not (output_path.startswith(
            f"admin/drama-generated/{episode_id}/scene-{expected:03d}-"
        ) or output_path.startswith("r2://")):
            raise RuntimeError(f"Scene {expected:03d} output is not linked to this episode's private scene storage.")

    if abs(planned_total - 600.0) > 1.0:
        raise RuntimeError(f"Manifest scene runtime {planned_total:.2f}s is not a complete ten-minute episode.")
    duration = inspect_video(video, number, title, release_date, enforce_upload_limit=hls_dir is None)
    if hls_dir is not None:
        hls_dir = hls_dir.resolve()
        playlist = hls_dir / "index.m3u8"
        segments = validate_hls_playlist(playlist, hls_dir)
        object_prefix = f"admin/episodes/{episode_id}"
        for segment in segments:
            name = segment.name
            segment_path = f"{object_prefix}/{name}"
            if r2_enabled():
                upload_r2_file(segment, segment_path, "video/mp2t")
            else:
                with segment.open("rb") as source:
                    response = requests.post(f"{url}/storage/v1/object/{BUCKET}/{quote(segment_path, safe='/')}",
                        headers={**api_headers(key), "Content-Type": "video/mp2t", "x-upsert": "true"}, data=source, timeout=(30, 300))
                response.raise_for_status()
        playlist_path = f"{object_prefix}/index.m3u8"
        if r2_enabled():
            stored_media_path = upload_r2_file(playlist, playlist_path, "application/vnd.apple.mpegurl")
        else:
            with playlist.open("rb") as source:
                response = requests.post(f"{url}/storage/v1/object/{BUCKET}/{quote(playlist_path, safe='/')}",
                    headers={**api_headers(key), "Content-Type": "application/vnd.apple.mpegurl", "x-upsert": "true"}, data=source, timeout=(30, 60))
            response.raise_for_status()
            stored_media_path = playlist_path
        subtitles = hls_dir / "subtitles.vtt"
        if subtitles.is_file():
            if subtitles.stat().st_size <= 0 or subtitles.stat().st_size > MAX_BYTES:
                raise RuntimeError("The extracted WebVTT subtitle file is empty or exceeds the active per-object limit.")
            subtitle_path = f"{object_prefix}/subtitles.vtt"
            if r2_enabled():
                upload_r2_file(subtitles, subtitle_path, "text/vtt")
            else:
                with subtitles.open("rb") as source:
                    response = requests.post(f"{url}/storage/v1/object/{BUCKET}/{quote(subtitle_path, safe='/')}",
                        headers={**api_headers(key), "Content-Type": "text/vtt", "x-upsert": "true"}, data=source, timeout=(30, 60))
                response.raise_for_status()
    else:
        object_path = f"admin/episodes/{episode_id}.mp4"
        if r2_enabled():
            stored_media_path = upload_r2_file(video, object_path, "video/mp4")
        else:
            with video.open("rb") as source:
                response = requests.post(
                    f"{url}/storage/v1/object/{BUCKET}/{quote(object_path, safe='/')}",
                    headers={**api_headers(key), "Content-Type": "video/mp4", "x-upsert": "true"},
                    data=source, timeout=(30, 1200),
                )
            response.raise_for_status()
            stored_media_path = object_path

    now = datetime.now(timezone.utc).isoformat()
    patch = requests.patch(
        f"{url}/rest/v1/aam_drama_episodes?id=eq.{episode_id}",
        headers={**api_headers(key), "Prefer": "return=representation"},
        json={
            "status": "ready",
            "production_status": "quality_check",
            "media_path": stored_media_path,
            "last_error": None,
            "updated_at": now,
        },
        timeout=45,
    )
    patch.raise_for_status()
    rows = patch.json()
    if not rows:
        raise RuntimeError("Media uploaded, but the episode record update was not confirmed; retry safely.")
    print(f"EPISODE_REGISTERED episode={number:03d} duration={duration:.2f}s media_path={stored_media_path} production_status=quality_check")
    return rows[0]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--episode-id", required=True)
    parser.add_argument("--video", required=True, type=Path)
    parser.add_argument("--manifest", required=True, type=Path)
    parser.add_argument("--hls-dir", type=Path, default=None, help="Upload validated HLS segments and playlist instead of a single MP4 object.")
    args = parser.parse_args()
    register(args.episode_id, args.video, args.manifest, args.hls_dir)


if __name__ == "__main__":
    main()
