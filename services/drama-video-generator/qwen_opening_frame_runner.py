#!/usr/bin/env python3
"""Generate and privately register one Qwen multi-character opening frame.

This is an opt-in GPU command. Importing the module or running --help performs no
network requests, downloads, model loading, or generation. The operator must
supply private environment variables and explicitly run the command.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import time
import uuid
from pathlib import Path
from typing import Any
from urllib.parse import quote

import requests

from build_qwen_multiref_workflow import build_qwen_multiref_api_workflow
from scene_cast_resolver import resolve_scene_cast_references
from validate_qwen_api_graph import validate_api_graph_against_object_info


PNG_SIGNATURE = bytes([137, 80, 78, 71, 13, 10, 26, 10])
BUCKET = "aam-social-media"
MAX_FRAME_BYTES = 16 * 1024 * 1024


def require_uuid(value: str, label: str) -> str:
    if not re.fullmatch(r"[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}", value, re.I):
        raise ValueError(f"{label} must be a valid UUID.")
    return value


def project_cast(project_data: dict[str, Any], names: list[str]) -> list[dict[str, Any]]:
    """Resolve exactly the requested cast from saved project bible and image records."""
    characters = project_data.get("characters")
    references = project_data.get("character_references")
    if not isinstance(characters, dict) or not isinstance(references, dict):
        raise ValueError("The project must have a saved character bible and reference images.")
    bible = [
        {"name": name, **record}
        for name, record in characters.items()
        if isinstance(record, dict)
    ]
    selected = []
    for name in names:
        record = references.get(name)
        if not isinstance(record, dict):
            raise ValueError(f"{name} has no saved reference image in this project.")
        selected.append({"character_name": name, **record})
    return resolve_scene_cast_references(
        project_id=str(project_data.get("_project_id") or ""),
        scene_characters=names,
        character_bible=bible,
        references=selected,
    )


def replace_reference_placeholders(graph: dict[str, dict[str, Any]], uploaded_names: list[str]) -> dict[str, dict[str, Any]]:
    """Replace each numbered Qwen LoadImage placeholder exactly once."""
    import copy
    result = copy.deepcopy(graph)
    for index, uploaded_name in enumerate(uploaded_names, start=1):
        placeholder = f"__CHARACTER_REFERENCE_{index}__"
        nodes = [
            node for node in result.values()
            if isinstance(node, dict) and node.get("class_type") == "LoadImage"
            and isinstance(node.get("inputs"), dict) and node["inputs"].get("image") == placeholder
        ]
        if len(nodes) != 1:
            raise ValueError(f"Qwen graph must contain exactly one placeholder for reference {index}.")
        nodes[0]["inputs"]["image"] = uploaded_name
    return result


def validate_png(data: bytes) -> None:
    if not isinstance(data, bytes) or len(data) < 64 or len(data) > MAX_FRAME_BYTES or not data.startswith(PNG_SIGNATURE):
        raise ValueError("Qwen output is not a valid-size PNG opening frame.")


def api_headers(service_key: str) -> dict[str, str]:
    headers = {"apikey": service_key}
    if not service_key.startswith("sb_secret_"):
        headers["Authorization"] = f"Bearer {service_key}"
    return headers


def run(args: argparse.Namespace) -> dict[str, Any]:
    supabase_url = os.environ["SUPABASE_URL"].rstrip("/")
    service_key = os.environ["SUPABASE_SERVICE_ROLE_KEY"]
    comfy_url = os.environ["COMFYUI_URL"].rstrip("/")
    function_url = os.environ["DRAMA_EPISODES_FUNCTION_URL"]
    admin_token = os.environ["DRAMA_ADMIN_TOKEN"]
    if not all([supabase_url, service_key, comfy_url, function_url, admin_token]):
        raise ValueError("Supabase, ComfyUI, deployed drama-episodes function and admin token settings are required.")

    project_id = require_uuid(args.project_id, "Project ID")
    episode_id = require_uuid(args.episode_id, "Episode ID")
    if not 1 <= args.scene_number <= 111:
        raise ValueError("Scene number must be between 1 and 111.")
    if not 1 <= len(args.characters) <= 3:
        raise ValueError("Qwen opening frames support one to three named characters.")
    if isinstance(args.seed, bool) or not 0 <= args.seed <= 9007199254740991:
        raise ValueError("The generation seed must be between zero and JavaScript's maximum safe integer.")
    if not args.prompt.strip() or len(args.prompt) > 8000 or len(args.negative_prompt) > 2000:
        raise ValueError("Scene prompt is required (maximum 8,000 characters); negative prompt maximum is 2,000.")

    session = requests.Session()
    headers = api_headers(service_key)
    project_response = session.get(
        f"{supabase_url}/rest/v1/aam_movie_studio_projects",
        params={"select": "id,project_data", "id": f"eq.{project_id}", "limit": "1"},
        headers=headers, timeout=30,
    )
    project_response.raise_for_status()
    projects = project_response.json()
    if not projects:
        raise ValueError("Selected movie project was not found.")
    project_data = projects[0].get("project_data") if isinstance(projects[0].get("project_data"), dict) else {}
    project_data["_project_id"] = project_id

    episode_response = session.get(
        f"{supabase_url}/rest/v1/aam_drama_episodes",
        params={"select": "id,movie_project_id", "id": f"eq.{episode_id}", "limit": "1"},
        headers=headers, timeout=30,
    )
    episode_response.raise_for_status()
    episodes = episode_response.json()
    if not episodes or str(episodes[0].get("movie_project_id")) != project_id:
        raise ValueError("Selected episode does not belong to the selected movie project.")

    references = project_cast(project_data, args.characters)
    graph = build_qwen_multiref_api_workflow(
        references=references,
        scene_prompt=args.prompt,
        negative_prompt=args.negative_prompt,
        seed=args.seed,
    )

    object_info_response = session.get(f"{comfy_url}/object_info", timeout=30)
    object_info_response.raise_for_status()
    graph_errors = validate_api_graph_against_object_info(graph, object_info_response.json())
    if graph_errors:
        raise RuntimeError("Qwen graph failed live ComfyUI schema validation: " + "; ".join(graph_errors))

    uploaded_names = []
    for reference in references:
        path = quote(reference["storage_path"], safe="/")
        image_response = session.get(
            f"{supabase_url}/storage/v1/object/authenticated/{BUCKET}/{path}",
            headers=headers, timeout=60,
        )
        image_response.raise_for_status()
        image_bytes = image_response.content
        if not image_bytes or len(image_bytes) > 4 * 1024 * 1024:
            raise ValueError(f"Saved reference for {reference['character_name']} is empty or exceeds 4 MiB.")
        mime = reference["mime_type"]
        valid = (
            (mime == "image/jpeg" and image_bytes.startswith(bytes([255, 216, 255])))
            or (mime == "image/png" and image_bytes.startswith(PNG_SIGNATURE))
            or (mime == "image/webp" and image_bytes[:4] == b"RIFF" and image_bytes[8:12] == b"WEBP")
        )
        if not valid:
            raise ValueError(f"Saved reference for {reference['character_name']} failed its image signature check.")
        upload = session.post(
            f"{comfy_url}/upload/image",
            files={"image": (Path(reference["storage_path"]).name, image_bytes, mime)},
            data={"type": "input", "overwrite": "true"},
            timeout=90,
        )
        upload.raise_for_status()
        upload_data = upload.json()
        name = str(upload_data.get("name") or "").strip()
        subfolder = str(upload_data.get("subfolder") or "").strip("/")
        if not name:
            raise RuntimeError("ComfyUI did not return a filename for a character reference.")
        uploaded_names.append(f"{subfolder}/{name}" if subfolder else name)

    graph = replace_reference_placeholders(graph, uploaded_names)
    prompt_response = session.post(
        f"{comfy_url}/prompt",
        json={"prompt": graph, "client_id": str(uuid.uuid4())},
        timeout=60,
    )
    prompt_response.raise_for_status()
    prompt_id = str(prompt_response.json().get("prompt_id") or "")
    if not prompt_id:
        raise RuntimeError("ComfyUI did not return a prompt ID.")

    deadline = time.monotonic() + args.timeout
    image_output = None
    while time.monotonic() < deadline:
        history_response = session.get(f"{comfy_url}/history/{quote(prompt_id)}", timeout=30)
        history_response.raise_for_status()
        record = history_response.json().get(prompt_id, {})
        status = record.get("status", {})
        if status.get("status_str") == "error" or status.get("completed") is False and status.get("messages") and any(
            "execution_error" in str(message) for message in status.get("messages", [])
        ):
            raise RuntimeError("ComfyUI reported a Qwen opening-frame generation error.")
        outputs = record.get("outputs", {})
        for node in outputs.values():
            images = node.get("images", []) if isinstance(node, dict) else []
            if images:
                image_output = images[0]
                break
        if image_output:
            break
        time.sleep(3)
    if not image_output:
        raise TimeoutError(f"Qwen opening-frame generation did not finish within {args.timeout} seconds.")

    view_response = session.get(
        f"{comfy_url}/view",
        params={
            "filename": image_output.get("filename"),
            "subfolder": image_output.get("subfolder", ""),
            "type": image_output.get("type", "output"),
        },
        timeout=90,
    )
    view_response.raise_for_status()
    png_bytes = view_response.content
    validate_png(png_bytes)

    frame_path = (
        f"admin/drama-opening-frames/{project_id}/"
        f"{episode_id}-scene-{args.scene_number}-{uuid.uuid4()}.png"
    )
    storage_response = session.post(
        f"{supabase_url}/storage/v1/object/{BUCKET}/{quote(frame_path, safe='/')}",
        data=png_bytes,
        headers={**headers, "Content-Type": "image/png", "Cache-Control": "3600", "x-upsert": "false"},
        timeout=90,
    )
    storage_response.raise_for_status()

    manifest = [
        {
            "character_name": item["character_name"],
            "storage_path": item["storage_path"],
            "mime_type": item["mime_type"],
            "character_bible": item["character_bible"],
        }
        for item in references
    ]
    registration = session.post(
        function_url,
        json={
            "token": admin_token,
            "action": "opening_frame_register",
            "movie_project_id": project_id,
            "episode_id": episode_id,
            "scene_number": args.scene_number,
            "opening_frame_path": frame_path,
            "reference_manifest": manifest,
            "scene_prompt": args.prompt,
            "negative_prompt": args.negative_prompt,
            "generation_seed": args.seed,
            "workflow_version": "qwen-image-edit-2509-api-v1",
        },
        timeout=45,
    )
    if not registration.ok:
        # Avoid leaving an unregistered private frame behind if approval-record creation fails.
        session.delete(
            f"{supabase_url}/storage/v1/object/{BUCKET}",
            json={"prefixes": [frame_path]},
            headers=headers, timeout=30,
        )
        raise RuntimeError(f"Opening frame was generated but registration failed: {registration.text[:500]}")
    result = registration.json()
    return {
        "ok": True,
        "frame_id": result.get("frame", {}).get("id"),
        "status": result.get("frame", {}).get("status", "pending"),
        "movie_project_id": project_id,
        "episode_id": episode_id,
        "scene_number": args.scene_number,
        "characters": args.characters,
        "frame_path": frame_path,
        "prompt_id": prompt_id,
        "message": "Private opening frame registered for administrator visual review. It is not approved and cannot be used by Wan until approved.",
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project-id", required=True)
    parser.add_argument("--episode-id", required=True)
    parser.add_argument("--scene-number", type=int, required=True)
    parser.add_argument("--characters", nargs="+", required=True, help="One to three exact saved character-bible names, in scene order.")
    parser.add_argument("--prompt", required=True)
    parser.add_argument("--negative-prompt", default="")
    parser.add_argument("--seed", type=int, default=362225868152841)
    parser.add_argument("--timeout", type=int, default=1800)
    args = parser.parse_args()
    try:
        result = run(args)
        print(json.dumps(result, indent=2))
        return 0
    except Exception as exc:
        print(json.dumps({"ok": False, "error": str(exc)}, indent=2), file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
