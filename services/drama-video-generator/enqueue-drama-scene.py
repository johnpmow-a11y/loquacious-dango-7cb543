#!/usr/bin/env python3
"""Queue one fully specified drama scene for the private self-hosted worker.

This is the explicit episode/scene -> Supabase queue hand-off. It does not
generate media, overwrite existing scene jobs, or expose the service key.
"""
from __future__ import annotations

import argparse
import json
import os
import re
from pathlib import Path
from typing import Any
from urllib.parse import quote

import requests

# Kokoro preset families: American/British English, Spanish, French, Hindi, Italian, Japanese, Brazilian Portuguese, Mandarin Chinese.
VOICE_RE = re.compile(r"^[abefhijpz][fm]_[a-z]+$")
NAIJA_VOICE_RE = re.compile(r"^naija:(hau|ig|yor|pcm):[A-Za-z0-9_-]+$", re.I)
VIDEO_SAVERS = {"SaveVideo", "VHS_VideoCombine", "LTXVSaveVideo"}
DEFAULT_NEGATIVE_PROMPT = (
    "cartoon, anime, illustration, 2D animation, 3D animation, CGI, plastic skin, "
    "doll, toy, chibi, exaggerated chibi proportions, distorted face, duplicate people, "
    "extra limbs, malformed hands, face morphing, flicker, text, watermark, low resolution"
)


def build_payload(
    episode_id: str, scene_number: int, prompt: str,
    negative_prompt: str, workflow: dict[str, Any], dialogue: list[dict[str, Any]],
    expected_duration_seconds: float | None = None,
) -> dict[str, Any]:
    import uuid
    try:
        uuid.UUID(episode_id)
    except (ValueError, TypeError, AttributeError) as exc:
        raise ValueError("episode_id must be the UUID of an existing aam_drama_episodes row.") from exc
    if isinstance(scene_number, bool) or not isinstance(scene_number, int) or scene_number < 1:
        raise ValueError("scene_number must be a positive integer.")
    if not isinstance(prompt, str) or not 10 <= len(prompt.strip()) <= 12000:
        raise ValueError("prompt must contain between 10 and 12000 characters.")
    if expected_duration_seconds is not None:
        if isinstance(expected_duration_seconds, bool) or not isinstance(expected_duration_seconds, (int, float)) or not 1 <= expected_duration_seconds <= 30:
            raise ValueError("expected_duration_seconds must be between 1 and 30.")
    if not isinstance(negative_prompt, str):
        raise ValueError("negative_prompt must be text.")
    if not isinstance(workflow, dict) or not workflow:
        raise ValueError("workflow must be a non-empty ComfyUI API-format object.")
    if "nodes" in workflow:
        raise ValueError("workflow is a canvas export; use ComfyUI API-format JSON.")
    if not all(
        isinstance(node, dict) and isinstance(node.get("class_type"), str)
        and isinstance(node.get("inputs"), dict)
        for node in workflow.values()
    ):
        raise ValueError("workflow contains an invalid ComfyUI API node.")
    if not any(node["class_type"] in VIDEO_SAVERS for node in workflow.values()):
        raise ValueError("workflow needs a recognized video-save node.")
    serialized = json.dumps(workflow, ensure_ascii=False)
    if "{{DRAMA_PROMPT}}" not in serialized:
        raise ValueError("workflow must include the {{DRAMA_PROMPT}} placeholder.")
    if not isinstance(dialogue, list) or not dialogue:
        raise ValueError("dialogue must be a non-empty array; silent shots need spoken dialogue.")
    normalized = []
    for index, line in enumerate(dialogue, start=1):
        if not isinstance(line, dict):
            raise ValueError(f"dialogue line {index} must be an object.")
        speaker = str(line.get("speaker") or "").strip()
        text = str(line.get("text") or "").strip()
        voice = str(line.get("voice") or "").strip()
        if not speaker or not text:
            raise ValueError(f"dialogue line {index} needs speaker and text.")
        if voice and not (VOICE_RE.fullmatch(voice) or NAIJA_VOICE_RE.fullmatch(voice)):
            raise ValueError(f"dialogue line {index} has an invalid Kokoro voice ID.")
        item = {"speaker": speaker, "text": text}
        if "subtitle_text" in line:
            subtitle_text = line["subtitle_text"]
            if not isinstance(subtitle_text, str) or not subtitle_text.strip() or len(subtitle_text.strip()) > 2000:
                raise ValueError(f"dialogue line {index} subtitle_text must contain 1–2000 characters when supplied.")
            item["subtitle_text"] = subtitle_text.strip()
        if voice:
            item["voice"] = voice
        if "speed" in line:
            try:
                speed = float(line["speed"])
            except (TypeError, ValueError) as exc:
                raise ValueError(f"dialogue line {index} speed must be numeric.") from exc
            if not 0.5 <= speed <= 1.5:
                raise ValueError(f"dialogue line {index} speed must be between 0.5 and 1.5.")
            item["speed"] = speed
        normalized.append(item)
    return {
        "episode_id": episode_id,
        "scene_number": scene_number,
        "prompt": prompt.strip(),
        "negative_prompt": negative_prompt.strip() or DEFAULT_NEGATIVE_PROMPT,
        "workflow": workflow,
        "dialogue": normalized,
        **({"expected_duration_seconds": round(float(expected_duration_seconds), 3)} if expected_duration_seconds is not None else {}),
    }


def enqueue(payload: dict[str, Any]) -> dict[str, Any]:
    base = os.environ["SUPABASE_URL"].rstrip("/")
    key = os.environ["SUPABASE_SERVICE_ROLE_KEY"]
    session = requests.Session()
    session.headers.update({
        "apikey": key,
        "Authorization": f"Bearer {key}",
        "Content-Type": "application/json",
    })
    # Refuse duplicates rather than silently replacing a running/finished scene.
    query = (
        "aam_drama_generation_jobs?"
        f"episode_id=eq.{quote(payload['episode_id'])}"
        f"&scene_number=eq.{payload['scene_number']}"
        "&select=id,status"
    )
    existing = session.get(f"{base}/rest/v1/{query}", timeout=30)
    existing.raise_for_status()
    if existing.json():
        raise RuntimeError(
            "A job already exists for this episode/scene. Inspect or explicitly resolve "
            "that job before attempting another enqueue."
        )
    response = session.post(
        f"{base}/rest/v1/aam_drama_generation_jobs",
        json=payload,
        headers={"Prefer": "return=representation"},
        timeout=45,
    )
    response.raise_for_status()
    rows = response.json()
    if not rows:
        raise RuntimeError("Supabase accepted the request but returned no inserted job row.")
    return rows[0]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--episode-id", required=True)
    parser.add_argument("--scene-number", required=True, type=int)
    parser.add_argument("--prompt", required=True)
    parser.add_argument("--workflow", type=Path, default=Path(__file__).resolve().with_name("wan21-t2v-1.3b-api.json"))
    parser.add_argument("--dialogue", required=True, type=Path)
    parser.add_argument("--negative-prompt", default="")
    parser.add_argument("--duration-seconds", type=float)
    args = parser.parse_args()
    workflow = json.loads(args.workflow.read_text(encoding="utf-8"))
    dialogue_data = json.loads(args.dialogue.read_text(encoding="utf-8"))
    if not isinstance(dialogue_data, dict) or "dialogue" not in dialogue_data:
        raise ValueError("Dialogue file must be an object containing a dialogue array.")
    payload = build_payload(
        args.episode_id, args.scene_number, args.prompt, args.negative_prompt,
        workflow, dialogue_data["dialogue"], args.duration_seconds,
    )
    row = enqueue(payload)
    print(json.dumps({
        "queued": True, "job_id": row["id"], "status": row["status"],
        "episode_id": row["episode_id"], "scene_number": row["scene_number"],
    }, indent=2))


if __name__ == "__main__":
    main()
