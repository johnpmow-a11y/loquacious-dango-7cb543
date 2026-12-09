#!/usr/bin/env python3
"""Assemble an episode from approved, locally rendered scene MP4s.

This tool never generates footage, fetches remote media, publishes files, or
uploads anything. It accepts an explicit ordered manifest and writes a local
H.264/AAC portrait MP4 only after every input has passed stream and decode
checks. Missing scenes fail closed.
"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import tempfile
from datetime import date
from pathlib import Path


def run(command: list[str], *, timeout: int = 1800) -> subprocess.CompletedProcess:
    return subprocess.run(command, check=True, capture_output=True, text=True, timeout=timeout)


def probe(path: Path) -> tuple[float, dict, dict]:
    result = run([
        "ffprobe", "-v", "error", "-show_entries",
        "format=duration:stream=codec_type,codec_name,width,height",
        "-of", "json", str(path),
    ], timeout=60)
    data = json.loads(result.stdout)
    streams = data.get("streams", [])
    video = next((s for s in streams if s.get("codec_type") == "video"), None)
    audio = next((s for s in streams if s.get("codec_type") == "audio"), None)
    duration = float(data.get("format", {}).get("duration") or 0)
    if not video or not audio or duration <= 0:
        raise RuntimeError(f"{path}: expected a valid video stream and an audio stream.")
    return duration, video, audio


def subtitle_stream_count(path: Path) -> int:
    """Return the number of subtitle streams in an MP4, without decoding video."""
    result = subprocess.run([
        "ffprobe", "-v", "error", "-select_streams", "s",
        "-show_entries", "stream=index", "-of", "json", str(path),
    ], capture_output=True, text=True, timeout=60)
    if result.returncode:
        raise RuntimeError(f"{path}: subtitle stream probe failed: {(result.stderr or '')[-1000:]}")
    try:
        streams = json.loads(result.stdout).get("streams", [])
    except (TypeError, ValueError) as exc:
        raise RuntimeError(f"{path}: subtitle stream probe returned invalid JSON.") from exc
    return len(streams)


def require_subtitle_preservation(source: Path, output: Path) -> None:
    """Do not silently lose a caption track during scene or episode encoding."""
    if subtitle_stream_count(source) and not subtitle_stream_count(output):
        raise RuntimeError(f"{output}: subtitle track was lost during video assembly.")


def validate_subtitle_topology(inputs: list[Path]) -> int:
    """Require identical subtitle stream counts before concat demuxing scene MP4s.

    The concat demuxer maps streams by position. Mixing scenes with different
    subtitle stream counts can silently omit later captions or fail mid-assembly.
    """
    counts = [subtitle_stream_count(path) for path in inputs]
    if len(set(counts)) > 1:
        raise RuntimeError(
            "Scene subtitle stream counts do not match; refusing to concatenate "
            "a mixed-caption episode. Normalize subtitle tracks on every scene first."
        )
    return counts[0] if counts else 0


def full_decode(path: Path) -> None:
    result = subprocess.run([
        "ffmpeg", "-nostdin", "-v", "error", "-i", str(path),
        "-map", "0:v:0", "-map", "0:a:0", "-f", "null", "-",
    ], capture_output=True, text=True, timeout=1800)
    if result.returncode:
        raise RuntimeError(f"{path}: full decode failed: {(result.stderr or '')[-1200:]}")


def validate_scene_manifest(scenes: list, base: Path, target_seconds: float = 600.0, tolerance: float = 1.0) -> tuple[list[Path], float]:
    """Require contiguous scene numbering and the approved ten-minute runtime."""
    if not isinstance(scenes, list) or not scenes:
        raise RuntimeError("Manifest must contain a non-empty ordered 'scenes' array.")
    if target_seconds <= 0 or tolerance < 0:
        raise ValueError("Target duration must be positive and tolerance cannot be negative.")
    base = base.resolve()
    inputs: list[Path] = []
    total_duration = 0.0
    for index, scene in enumerate(scenes, start=1):
        if not isinstance(scene, dict) or not isinstance(scene.get("file"), str):
            raise RuntimeError(f"Scene {index} must contain a local 'file' path.")
        scene_number = scene.get("scene")
        if isinstance(scene_number, bool) or scene_number != index:
            raise RuntimeError(
                f"Scene manifest must be numbered contiguously from 1; expected {index}, got {scene_number!r}."
            )
        path = (base / scene["file"]).resolve()
        try:
            path.relative_to(base)
        except ValueError as exc:
            raise RuntimeError(f"Scene {index} path escapes the manifest directory.") from exc
        if not path.is_file():
            raise RuntimeError(f"Scene {index} is missing: {path}")
        duration, _, _ = probe(path)
        full_decode(path)
        inputs.append(path)
        total_duration += duration
    if abs(float(target_seconds) - 600.0) <= 0.001 and len(scenes) != 111:
        raise RuntimeError(f"Every ten-minute episode must contain exactly 111 scenes; found {len(scenes)}.")
    if abs(total_duration - target_seconds) > tolerance:
        raise RuntimeError(
            f"Scene runtime totals {total_duration:.2f}s; expected {target_seconds:.2f}s "
            f"within ±{tolerance:.2f}s. Refusing to assemble an incomplete or overlong episode."
        )
    return inputs, total_duration


def validate_episode_metadata(manifest: dict) -> tuple[int, str, str]:
    """Require durable episode numbering, title and planned release date."""
    if not isinstance(manifest, dict):
        raise RuntimeError("Episode manifest must be a JSON object.")
    number = manifest.get("episode_number")
    if isinstance(number, bool) or not isinstance(number, int) or number < 1:
        raise RuntimeError("Episode manifest needs a positive integer episode_number.")
    title = manifest.get("title")
    if not isinstance(title, str) or not title.strip() or len(title.strip()) > 160:
        raise RuntimeError("Episode manifest needs a non-empty title of at most 160 characters.")
    release_date = manifest.get("release_date")
    if not isinstance(release_date, str):
        raise RuntimeError("Episode manifest needs an ISO release_date (YYYY-MM-DD).")
    try:
        parsed = date.fromisoformat(release_date)
    except ValueError as exc:
        raise RuntimeError("Episode release_date must use ISO format YYYY-MM-DD.") from exc
    return number, title.strip(), parsed.isoformat()


def assemble(manifest_path: Path, output: Path, target_seconds: float = 600.0, tolerance: float = 1.0) -> Path:
    if abs(float(target_seconds) - 600.0) > 0.001:
        raise ValueError("Every Movie Studio episode must be assembled to exactly 600 seconds (10 minutes).")
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    episode_number, episode_title, release_date = validate_episode_metadata(manifest)
    series_title = str(manifest.get("series") or "All Ads Manager Movie").strip()[:160]
    scenes = manifest.get("scenes")
    base = manifest_path.resolve().parent
    inputs, planned_duration = validate_scene_manifest(
        scenes, base, target_seconds=target_seconds, tolerance=tolerance
    )
    validate_subtitle_topology(inputs)

    output = output.resolve()
    output.parent.mkdir(parents=True, exist_ok=True)
    use_r2 = os.environ.get("DRAMA_STORAGE_PROVIDER", "supabase").strip().lower() == "r2"
    video_bitrate = os.environ.get("DRAMA_FINAL_VIDEO_BITRATE", "2500k" if use_r2 else "1050k")
    video_maxrate = os.environ.get("DRAMA_FINAL_VIDEO_MAXRATE", "2700k" if use_r2 else "1100k")
    video_bufsize = os.environ.get("DRAMA_FINAL_VIDEO_BUFSIZE", "5400k" if use_r2 else "2200k")
    with tempfile.TemporaryDirectory(prefix="aam-episode-") as temp_dir:
        temp = Path(temp_dir)
        normalized: list[Path] = []
        for index, source in enumerate(inputs, start=1):
            target = temp / f"scene-{index:04d}.mp4"
            # Preserve the entire shot inside a portrait frame; do not stretch
            # faces or silently discard source content with a centre crop.
            run([
                "ffmpeg", "-nostdin", "-y", "-i", str(source),
                "-map", "0:v:0", "-map", "0:a:0", "-map", "0:s?",
                "-vf", "scale=1080:1920:force_original_aspect_ratio=decrease,"
                       "pad=1080:1920:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=25",
                "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "veryfast",
                "-crf", "20", "-c:a", "aac", "-b:a", "192k", "-c:s", "mov_text",
                "-ar", "48000", "-ac", "2", "-movflags", "+faststart", str(target),
            ], timeout=1200)
            probe(target)
            require_subtitle_preservation(source, target)
            full_decode(target)
            normalized.append(target)

        concat_list = temp / "concat.txt"
        concat_list.write_text(
            "".join("file '" + p.as_posix().replace("'", "'\\''") + "'\n" for p in normalized),
            encoding="utf-8",
        )
        run([
            "ffmpeg", "-nostdin", "-y", "-f", "concat", "-safe", "0",
            "-i", str(concat_list), "-c", "copy", "-movflags", "+faststart", str(output),
        ], timeout=1800)
        # Normalize the assembled episode to exactly 600.000 seconds. If the
        # approved scene total is fractionally short, extend only the final
        # frame and pad the audio with silence; if fractionally long, trim the
        # excess. This does not loop a scene or invent additional story footage.
        exact = temp / "episode-exact-runtime.mp4"
        run([
            "ffmpeg", "-nostdin", "-y", "-i", str(output), "-map", "0:v:0", "-map", "0:a:0", "-map", "0:s?",
            "-vf", f"tpad=stop_mode=clone:stop_duration=1,trim=duration={target_seconds:.3f},setpts=PTS-STARTPTS",
            "-af", f"apad=pad_dur=1,atrim=duration={target_seconds:.3f},asetpts=PTS-STARTPTS",
            "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "veryfast",
            "-b:v", video_bitrate, "-maxrate", video_maxrate, "-bufsize", video_bufsize, "-c:a", "aac", "-b:a", "128k", "-c:s", "mov_text", "-ar", "48000", "-ac", "2",
            "-movflags", "+faststart", str(exact),
        ], timeout=1800)
        require_subtitle_preservation(output, exact)
        os.replace(exact, output)
        # Embed durable episode identity into the MP4 container metadata.
        tagged = temp / "episode-tagged.mp4"
        run([
            "ffmpeg", "-nostdin", "-y", "-i", str(output), "-map", "0",
            "-c", "copy",
            "-metadata", f"title=Episode {episode_number:03d} — {episode_title}",
            "-metadata", f"episode_number={episode_number}",
            "-metadata", f"date={release_date}",
            "-metadata", f"description={series_title}",
            "-movflags", "+faststart", str(tagged),
        ], timeout=600)
        require_subtitle_preservation(exact, tagged)
        os.replace(tagged, output)

    duration, video, audio = probe(output)
    if video.get("codec_name") != "h264" or audio.get("codec_name") != "aac":
        raise RuntimeError("Final episode did not meet the H.264/AAC delivery format.")
    if int(video.get("width", 0)) != 1080 or int(video.get("height", 0)) != 1920:
        raise RuntimeError("Final episode is not 1080x1920 portrait.")
    full_decode(output)
    if abs(duration - target_seconds) > 0.001:
        raise RuntimeError(
            f"Final encoded episode is {duration:.3f}s; it must be exactly "
            f"{target_seconds:.3f}s (±0.001s container-duration tolerance)."
        )
    print(f"EPISODE_READY series={series_title!r} episode={episode_number:03d} title={episode_title!r} release_date={release_date} file={output} scenes={len(inputs)} duration_seconds={duration:.3f}")
    return output


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--manifest", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--target-seconds", type=float, default=600.0)
    parser.add_argument("--tolerance-seconds", type=float, default=1.0)
    args = parser.parse_args()
    assemble(args.manifest, args.output, args.target_seconds, args.tolerance_seconds)


if __name__ == "__main__":
    main()
