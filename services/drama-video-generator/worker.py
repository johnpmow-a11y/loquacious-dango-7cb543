#!/usr/bin/env python3
"""AAM self-hosted drama generation worker.

Runs beside a ComfyUI server on a GPU machine. It claims jobs from Supabase,
submits the stored ComfyUI API workflow, waits for the result, validates the
video/audio streams, and uploads the result to the configured private storage (Supabase by default, or Cloudflare R2 when enabled).

This worker never publishes episodes and never deletes source media.
"""
from __future__ import annotations

import argparse
import json
import math
import os
import re
import socket
import time
import uuid
import shutil
import subprocess
import sys
from threading import Event, Thread
from pathlib import Path
from typing import Any
from urllib.parse import quote

import requests
from r2_storage import enabled as r2_enabled, upload_file as upload_r2_file

SUPABASE_URL = os.environ["SUPABASE_URL"].rstrip("/")
SERVICE_KEY = os.environ["SUPABASE_SERVICE_ROLE_KEY"]
COMFYUI_URL = os.environ.get("COMFYUI_URL", "").rstrip("/")
BUCKET = os.environ.get("DRAMA_MEDIA_BUCKET", "aam-social-media")
WORKER_ID = os.environ.get("DRAMA_WORKER_ID", f"{socket.gethostname()}-{uuid.uuid4().hex[:12]}")
POLL_SECONDS = max(3, int(os.environ.get("DRAMA_POLL_SECONDS", "8")))
LEASE_SECONDS = 480
OUT = Path(os.environ.get("DRAMA_WORK_DIR", "/tmp/aam-drama-generator"))
OUT.mkdir(parents=True, exist_ok=True)

WORKER_HEARTBEAT = Path(os.environ.get("DRAMA_WORKER_HEARTBEAT", "/tmp/aam-drama-worker-heartbeat"))

def supabase_auth_headers(api_key: str) -> dict[str, str]:
    """Use Supabase secret API keys as apikey only; legacy service-role JWTs also need Bearer auth."""
    headers = {"apikey": api_key}
    if not api_key.startswith("sb_secret_"):
        headers["Authorization"] = f"Bearer {api_key}"
    return headers


SESSION = requests.Session()
SESSION.headers.update(supabase_auth_headers(SERVICE_KEY))


def api(path: str, *, method: str = "GET", **kwargs: Any) -> requests.Response:
    response = SESSION.request(method, f"{SUPABASE_URL}/rest/v1/{path}", timeout=45, **kwargs)
    response.raise_for_status()
    return response


NAIJA_TTS_ASSETS_READY = False


def ensure_naija_tts_assets() -> None:
    """Use preinstalled Nigerian TTS assets or prepare them on first use."""
    global NAIJA_TTS_ASSETS_READY
    if NAIJA_TTS_ASSETS_READY:
        return
    model_dir = Path(os.environ.get("DRAMA_NAIJA_TTS_MODEL_DIR", "")).expanduser()
    repo_dir = Path(os.environ.get("DRAMA_NAIJA_TTS_REPO_DIR", "")).expanduser()
    sparkvox_dir = Path(os.environ.get("DRAMA_NAIJA_SPARKVOX_DIR", "")).expanduser()
    python = Path(os.environ.get("DRAMA_NAIJA_TTS_PYTHON", "")).expanduser()
    required_model_files = (
        "speaker_global_tokens.json", "config.yaml", "BiCodec/model.safetensors",
        "LLM/config.json", "LLM/model.safetensors",
        "wav2vec2-large-xlsr-53/config.json", "wav2vec2-large-xlsr-53/pytorch_model.bin",
    )
    sparkvox_generator = sparkvox_dir / "sparkvox" / "models" / "codec" / "BiCodec" / "modules" / "generator.py"
    generator_is_patched = sparkvox_generator.is_file() and "weights_only=False" in sparkvox_generator.read_text(encoding="utf-8")
    required_assets_ready = (
        all((model_dir / name).is_file() for name in required_model_files)
        and (repo_dir / "src" / "inference.py").is_file()
        and (sparkvox_dir / "sparkvox" / "tools" / "tokenizer" / "audio_tokenizer" / "bicodec" / "audio_tokenizer.py").is_file()
        and generator_is_patched
        and python.is_file()
    )
    if required_assets_ready:
        NAIJA_TTS_ASSETS_READY = True
        return
    auto_setup = str(os.environ.get("DRAMA_NAIJA_TTS_AUTO_SETUP", "true")).strip().lower()
    if auto_setup not in {"1", "true", "yes", "on"}:
        raise RuntimeError("Nigerian-language TTS assets are not installed and DRAMA_NAIJA_TTS_AUTO_SETUP is disabled.")
    setup_script = Path(__file__).with_name("setup-naija-tts.py")
    try:
        result = subprocess.run(
            [sys.executable, str(setup_script)],
            check=True, capture_output=True, text=True, timeout=7200,
        )
    except subprocess.CalledProcessError as exc:
        detail = (exc.stderr or exc.stdout or str(exc))[-4000:]
        raise RuntimeError("Automatic 9jaLingo setup failed: " + detail) from exc
    lines = [line.strip() for line in result.stdout.splitlines() if line.strip()]
    if not lines:
        raise RuntimeError("9jaLingo setup completed without returning its asset paths.")
    try:
        paths = json.loads(lines[-1])
    except json.JSONDecodeError as exc:
        raise RuntimeError("9jaLingo setup returned an invalid asset-path manifest.") from exc
    os.environ["DRAMA_NAIJA_TTS_PYTHON"] = str(paths["python"])
    os.environ["DRAMA_NAIJA_TTS_REPO_DIR"] = str(paths["repo_dir"])
    os.environ["DRAMA_NAIJA_SPARKVOX_DIR"] = str(paths["sparkvox_dir"])
    os.environ["DRAMA_NAIJA_TTS_MODEL_DIR"] = str(paths["model_dir"])
    NAIJA_TTS_ASSETS_READY = True


def free_comfyui_models_for_naija_tts() -> None:
    """Release ComfyUI video models before loading the larger Nigerian speech model."""
    if not COMFYUI_URL:
        raise RuntimeError("COMFYUI_URL is required before 9jaLingo TTS can release GPU memory safely.")
    response = requests.post(
        f"{COMFYUI_URL}/free",
        json={"unload_models": True, "free_memory": True},
        timeout=45,
    )
    response.raise_for_status()


def claim_job() -> dict | None:
    response = SESSION.post(
        f"{SUPABASE_URL}/rest/v1/rpc/aam_claim_drama_generation_job",
        json={"p_worker_id": WORKER_ID},
        timeout=30,
    )
    response.raise_for_status()
    rows = response.json()
    return rows[0] if rows else None


def update_job(job_id: str, values: dict) -> None:
    response = api(
        f"aam_drama_generation_jobs?id=eq.{quote(job_id)}&worker_id=eq.{quote(WORKER_ID)}&status=eq.running",
        method="PATCH",
        json=values,
        headers={"Prefer": "return=representation"},
    )
    if response.status_code not in (200, 204):
        response.raise_for_status()
    rows = response.json() if response.content else []
    if not rows:
        raise RuntimeError("The scene job lease was lost; refusing to report an update that did not persist.")


def heartbeat(job_id: str) -> None:
    from datetime import datetime, timezone, timedelta
    now = datetime.now(timezone.utc)
    update_job(job_id, {
        "heartbeat_at": now.isoformat(),
        "lease_expires_at": (now + timedelta(seconds=LEASE_SECONDS)).isoformat(),
        "updated_at": now.isoformat(),
    })


def maintain_lease(job_id: str, stop: Event, lost: Event) -> None:
    """Keep the eight-minute database lease alive during downloads, FFmpeg and uploads."""
    while not stop.wait(60):
        try:
            heartbeat(job_id)
        except Exception as exc:
            lost.set()
            print(f"Lease heartbeat failed for {job_id}: {exc}")
            return


def require_live_lease(lost: Event) -> None:
    if lost.is_set():
        raise RuntimeError("The scene job lease could not be renewed; refusing to upload or mark this scene ready.")


def finalize_completed_episodes(episode_id: str | None = None) -> None:
    """Run the automatic collector/assembler/registrar while worker heartbeats continue."""
    script = Path(__file__).with_name("finalize-ready-episodes.py")
    try:
        result = subprocess.run(
            [sys.executable, str(script), "--max-episodes", "1"] + (["--episode-id", episode_id] if episode_id else []),
            cwd=str(script.parent),
            capture_output=True,
            text=True,
            timeout=7200,
        )
        if result.stdout.strip():
            print(result.stdout.strip())
        if result.stderr.strip():
            print(result.stderr.strip()[-2500:])
        if result.returncode:
            print(f"Automatic episode finalizer exited with code {result.returncode}.")
    except subprocess.TimeoutExpired:
        print("Automatic episode finalizer exceeded its two-hour safety limit; the episode claim will be recovered after expiry.")
    except Exception as exc:
        print(f"Automatic episode finalizer could not run: {exc}")


def validate_api_workflow(workflow: dict) -> None:
    """Accept only a self-hosted ComfyUI API graph."""
    if not isinstance(workflow, dict) or not workflow:
        raise RuntimeError("The scene has no self-hosted generation workflow.")
    if "nodes" in workflow and isinstance(workflow.get("nodes"), list):
        raise RuntimeError(
            "This is a ComfyUI canvas workflow export, not API format. "
            "Export the workflow using ComfyUI's API format before queueing it."
        )
    workflow_nodes = {
        node_id: node for node_id, node in workflow.items()
        if node_id not in {"__drama_character_references", "__drama_approved_opening_frame"}
    }
    invalid = [
        str(node_id) for node_id, node in workflow_nodes.items()
        if not isinstance(node, dict)
        or not isinstance(node.get("class_type"), str)
        or not isinstance(node.get("inputs"), dict)
    ]
    if invalid:
        raise RuntimeError(
            "ComfyUI API workflow contains invalid node records: "
            + ", ".join(invalid[:8])
        )
    video_savers = {"SaveVideo", "VHS_VideoCombine", "LTXVSaveVideo"}
    if not any(node.get("class_type") in video_savers for node in workflow_nodes.values()):
        raise RuntimeError(
            "ComfyUI API workflow has no recognized video-save node "
            "(expected SaveVideo, VHS_VideoCombine, or LTXVSaveVideo). "
            "A still-image-only workflow cannot produce a drama scene."
        )


def apply_scene_prompts(workflow: dict, prompt: str, negative_prompt: str) -> dict:
    """Inject per-scene prompt text into explicit workflow placeholders."""
    import copy
    if not isinstance(prompt, str) or not prompt.strip():
        raise RuntimeError(
            "The scene has an empty positive prompt. Generation was stopped before it could waste GPU time."
        )
    result = copy.deepcopy(workflow)
    positive_token = "{{DRAMA_PROMPT}}"
    negative_token = "{{DRAMA_NEGATIVE_PROMPT}}"
    positive_found = False

    def visit(value):
        nonlocal positive_found
        if isinstance(value, dict):
            return {key: visit(item) for key, item in value.items()}
        if isinstance(value, list):
            return [visit(item) for item in value]
        if isinstance(value, str):
            if positive_token in value:
                positive_found = True
                value = value.replace(positive_token, prompt)
            if negative_token in value:
                value = value.replace(negative_token, negative_prompt)
            return value
        return value

    result = visit(result)
    if not positive_found:
        raise RuntimeError(
            "The workflow is missing the {{DRAMA_PROMPT}} placeholder. "
            "The scene prompt was not injected, so generation was stopped safely."
        )
    return result


def apply_scene_duration(workflow: dict, expected_duration: Any) -> dict:
    """Set Wan latent frames from the approved clip duration instead of using a fixed 5.4s shot.

    Wan's temporal latent length uses 4n+1 frames. Select the nearest valid frame
    count, then set CreateVideo FPS to make the encoded duration match the
    requested target exactly rather than accumulating per-scene drift.
    """
    import copy
    if expected_duration is None:
        return copy.deepcopy(workflow)
    try:
        target = float(expected_duration)
    except (TypeError, ValueError) as exc:
        raise RuntimeError("Queued expected_duration_seconds is not numeric.") from exc
    if not math.isfinite(target) or not 1 <= target <= 30:
        raise RuntimeError("Queued expected_duration_seconds must be a finite number between 1 and 30.")

    result = copy.deepcopy(workflow)
    fps_values = [
        node.get("inputs", {}).get("fps")
        for node in result.values()
        if isinstance(node, dict) and node.get("class_type") == "CreateVideo"
    ]
    if not fps_values:
        raise RuntimeError("The selected workflow has no CreateVideo FPS setting; cannot honour clip duration.")
    try:
        fps = float(fps_values[0])
    except (TypeError, ValueError) as exc:
        raise RuntimeError("The selected workflow has an invalid CreateVideo FPS setting.") from exc
    if not math.isfinite(fps) or fps <= 0:
        raise RuntimeError("The selected workflow has an invalid CreateVideo FPS setting.")

    supported_latent_types = {"EmptyHunyuanLatentVideo", "Wan22ImageToVideoLatent"}
    latent_nodes = [
        node for node in result.values()
        if isinstance(node, dict)
        and node.get("class_type") in supported_latent_types
        and isinstance(node.get("inputs"), dict)
        and "length" in node["inputs"]
    ]
    if len(latent_nodes) != 1:
        raise RuntimeError(
            "The selected workflow must contain exactly one supported Wan/Hunyuan video latent length input."
        )

    requested_frames = target * fps
    lower_k = max(1, int(math.floor((requested_frames - 1) / 4)))
    candidates = {4 * lower_k + 1, 4 * (lower_k + 1) + 1}
    selected_frames = min(candidates, key=lambda frames: abs(frames - requested_frames))

    # Retain the workflow's known-good temporal length when the requested clip
    # is close to its default duration. In particular, the official Wan 2.2
    # 5B template uses 121 frames; keep that tested length for a 5.405s scene
    # and encode at 121 / 5.405 FPS instead of stretching the model to 129.
    template_frames = int(latent_nodes[0]["inputs"]["length"])
    if (
        abs(target - template_frames / fps) <= 0.05
        or (template_frames == 121 and abs(target - (600.0 / 111.0)) <= 0.05)
    ):
        selected_frames = template_frames

    # Keep Wan's required 4n+1 latent frame count, then derive the output FPS
    # from the chosen frame count and requested duration so episode duration
    # does not drift when Wan 2.1 and Wan 2.2 scenes are mixed.
    effective_fps = selected_frames / target
    if not math.isfinite(effective_fps) or not 1 <= effective_fps <= 60:
        raise RuntimeError("The selected Wan frame count cannot represent the requested duration at a supported FPS.")
    latent_nodes[0]["inputs"]["length"] = selected_frames
    for node in result.values():
        if isinstance(node, dict) and node.get("class_type") == "CreateVideo":
            node.setdefault("inputs", {})["fps"] = effective_fps
    return result


def attach_approved_opening_frame(workflow: dict, job: dict) -> dict:
    """Attach only a project/episode/scene-matched, administrator-approved Qwen frame."""
    import copy
    from io import BytesIO

    result = copy.deepcopy(workflow)
    metadata = result.pop("__drama_approved_opening_frame", None)
    if metadata is None:
        return result
    if "__drama_character_references" in result:
        raise RuntimeError("An approved group opening frame cannot be combined with the legacy lead-character image path.")
    if not isinstance(metadata, dict):
        raise RuntimeError("Approved opening-frame metadata is invalid.")
    frame_id = str(metadata.get("frame_id") or "")
    scene_characters = metadata.get("scene_characters")
    if not re.fullmatch(
        r"[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}",
        frame_id,
        re.I,
    ):
        raise RuntimeError("Approved opening-frame ID is invalid.")
    if not isinstance(scene_characters, list) or not 1 <= len(scene_characters) <= 3:
        raise RuntimeError("Approved opening-frame handoff requires one to three named scene characters.")
    names = [str(name or "").strip() for name in scene_characters]
    if any(not name for name in names) or len({name.casefold() for name in names}) != len(names):
        raise RuntimeError("Scene character names are empty or duplicated.")

    frame_rows = api(
        f"aam_drama_opening_frames?select=id,movie_project_id,episode_id,scene_number,opening_frame_path,reference_manifest,status&id=eq.{quote(frame_id)}&limit=1"
    ).json()
    if not frame_rows:
        raise RuntimeError("The approved opening-frame record could not be found.")
    frame = frame_rows[0]
    if frame.get("status") != "approved":
        raise RuntimeError("The opening frame has not received administrator approval.")
    if str(frame.get("episode_id") or "") != str(job.get("episode_id") or ""):
        raise RuntimeError("The approved opening frame belongs to a different episode.")
    if int(frame.get("scene_number") or 0) != int(job.get("scene_number") or 0):
        raise RuntimeError("The approved opening frame belongs to a different scene number.")

    episode_rows = api(
        f"aam_drama_episodes?select=movie_project_id&id=eq.{quote(str(job['episode_id']))}&limit=1"
    ).json()
    if not episode_rows or not episode_rows[0].get("movie_project_id"):
        raise RuntimeError("The scene's movie project could not be verified for its approved opening frame.")
    project_id = str(episode_rows[0]["movie_project_id"])
    if str(frame.get("movie_project_id") or "") != project_id:
        raise RuntimeError("The approved opening frame belongs to another movie project.")

    # Re-check the saved character bible and reference records at render time.
    # An administrator-approved frame must not outlive a changed/deleted identity reference.
    project_rows = api(
        f"aam_movie_studio_projects?select=project_data&id=eq.{quote(project_id)}&limit=1"
    ).json()
    if not project_rows:
        raise RuntimeError("The approved frame's movie project could not be loaded for identity verification.")
    project_data = project_rows[0].get("project_data")
    if not isinstance(project_data, dict):
        raise RuntimeError("The approved frame's movie project has no valid saved character data.")
    characters = project_data.get("characters")
    references = project_data.get("character_references")
    if not isinstance(characters, dict) or not isinstance(references, dict):
        raise RuntimeError("The approved frame's project character bible or saved references are missing.")
    expected_prefix = f"admin/drama-opening-frames/{project_id}/"
    storage_path = str(frame.get("opening_frame_path") or "")
    if (not storage_path.startswith(expected_prefix) or ".." in storage_path.split("/")
            or "\\" in storage_path or "/" in storage_path[len(expected_prefix):]
            or not storage_path.lower().endswith(".png")):
        raise RuntimeError("Approved opening-frame storage path is not a project-scoped PNG.")

    manifest = frame.get("reference_manifest")
    if not isinstance(manifest, list) or len(manifest) != len(names):
        raise RuntimeError("Approved opening-frame character manifest does not match the scene cast.")
    manifest_names = [str(item.get("character_name") or "").strip() for item in manifest if isinstance(item, dict)]
    if len(manifest_names) != len(names) or [name.casefold() for name in manifest_names] != [name.casefold() for name in names]:
        raise RuntimeError("Approved opening-frame character order or names do not match the queued scene.")
    for item in manifest:
        name = str(item.get("character_name") or "").strip()
        saved_reference = references.get(name)
        saved_character = characters.get(name)
        if (not isinstance(saved_character, dict) or not isinstance(saved_reference, dict)
                or saved_reference.get("storage_path") != item.get("storage_path")
                or saved_reference.get("mime_type") != item.get("mime_type")
                or saved_character != item.get("character_bible")):
            raise RuntimeError(
                f"Approved opening-frame identity for {name} is stale or no longer matches the project's saved character reference. Regenerate and re-approve the frame."
            )
    for item in manifest:
        ref_path = str(item.get("storage_path") or "")
        if not ref_path.startswith(f"admin/drama-character-references/{project_id}/") or ".." in ref_path.split("/"):
            raise RuntimeError("An approved frame manifest contains a cross-project character reference.")
        if item.get("mime_type") not in {"image/jpeg", "image/png", "image/webp"} or not isinstance(item.get("character_bible"), dict):
            raise RuntimeError("Approved frame manifest contains invalid character identity data.")

    encoded_path = quote(storage_path, safe="/")
    response = SESSION.get(
        f"{SUPABASE_URL}/storage/v1/object/authenticated/{BUCKET}/{encoded_path}",
        timeout=45,
    )
    response.raise_for_status()
    image_bytes = response.content
    if not image_bytes or len(image_bytes) > 16 * 1024 * 1024 or image_bytes[:8] != bytes([137, 80, 78, 71, 13, 10, 26, 10]):
        raise RuntimeError("Approved opening frame is empty, too large, or not a valid PNG image.")

    load_nodes = [
        node for node in result.values()
        if isinstance(node, dict)
        and node.get("class_type") == "LoadImage"
        and isinstance(node.get("inputs"), dict)
        and node["inputs"].get("image") == "{{DRAMA_APPROVED_OPENING_FRAME}}"
    ]
    if len(load_nodes) != 1:
        raise RuntimeError("Wan I2V workflow must contain exactly one approved opening-frame placeholder.")

    upload = requests.post(
        f"{COMFYUI_URL}/upload/image",
        files={"image": ("approved-opening-frame.png", BytesIO(image_bytes), "image/png")},
        data={"type": "input", "overwrite": "true"},
        timeout=90,
    )
    upload.raise_for_status()
    upload_data = upload.json()
    uploaded_name = str(upload_data.get("name") or "").strip()
    subfolder = str(upload_data.get("subfolder") or "").strip("/")
    if not uploaded_name:
        raise RuntimeError("ComfyUI did not return the approved opening-frame image name.")
    load_nodes[0]["inputs"]["image"] = f"{subfolder}/{uploaded_name}" if subfolder else uploaded_name
    print(f"Attached administrator-approved group opening frame {frame_id} to scene {job.get('scene_number')}.")
    return result


def attach_character_reference_image(workflow: dict, job: dict) -> dict:
    """Download one approved lead-character reference and attach it to a Wan2.2 LoadImage node."""
    import copy
    from io import BytesIO

    result = copy.deepcopy(workflow)
    references = result.pop("__drama_character_references", None)
    if references is None:
        return result
    if not isinstance(references, list) or len(references) != 1:
        raise RuntimeError("Wan 2.2 currently accepts exactly one lead-character reference image per scene.")
    reference = references[0]
    if not isinstance(reference, dict):
        raise RuntimeError("Character reference metadata is invalid.")
    character_name = str(reference.get("character_name") or "").strip()
    storage_path = str(reference.get("storage_path") or "")
    mime_type = str(reference.get("mime_type") or "").lower()
    if not character_name or mime_type not in {"image/jpeg", "image/png", "image/webp"}:
        raise RuntimeError("Character reference name or image type is invalid.")

    episode_rows = api(
        f"aam_drama_episodes?select=movie_project_id&id=eq.{quote(str(job['episode_id']))}&limit=1"
    ).json()
    if not episode_rows or not episode_rows[0].get("movie_project_id"):
        raise RuntimeError("The scene's movie project could not be verified for its character reference.")
    project_id = str(episode_rows[0]["movie_project_id"])
    expected_prefix = f"admin/drama-character-references/{project_id}/"
    if not storage_path.startswith(expected_prefix) or ".." in storage_path.split("/"):
        raise RuntimeError("Character reference storage path does not belong to this movie project.")

    encoded_path = quote(storage_path, safe="/")
    response = SESSION.get(
        f"{SUPABASE_URL}/storage/v1/object/authenticated/{BUCKET}/{encoded_path}",
        timeout=45,
    )
    response.raise_for_status()
    image_bytes = response.content
    if not image_bytes or len(image_bytes) > 4 * 1024 * 1024:
        raise RuntimeError("Character reference download is empty or exceeds the 4 MiB limit.")
    valid_signature = (
        (mime_type == "image/jpeg" and image_bytes[:3] == bytes([255, 216, 255]))
        or (mime_type == "image/png" and image_bytes[:8] == bytes([137, 80, 78, 71, 13, 10, 26, 10]))
        or (mime_type == "image/webp" and image_bytes[:4] == b"RIFF" and image_bytes[8:12] == b"WEBP")
    )
    if not valid_signature:
        raise RuntimeError("Stored character reference image failed its file-signature check.")

    load_nodes = [
        node for node in result.values()
        if isinstance(node, dict)
        and node.get("class_type") == "LoadImage"
        and isinstance(node.get("inputs"), dict)
        and node["inputs"].get("image") == "{{DRAMA_REFERENCE_IMAGE}}"
    ]
    if len(load_nodes) != 1:
        raise RuntimeError("Wan 2.2 workflow must contain exactly one DRAMA_REFERENCE_IMAGE LoadImage placeholder.")

    upload = requests.post(
        f"{COMFYUI_URL}/upload/image",
        files={"image": (f"{character_name}.png", BytesIO(image_bytes), mime_type)},
        data={"type": "input", "overwrite": "true"},
        timeout=90,
    )
    upload.raise_for_status()
    upload_data = upload.json()
    uploaded_name = str(upload_data.get("name") or "").strip()
    subfolder = str(upload_data.get("subfolder") or "").strip("/")
    if not uploaded_name:
        raise RuntimeError("ComfyUI did not return the uploaded character reference image name.")
    load_nodes[0]["inputs"]["image"] = f"{subfolder}/{uploaded_name}" if subfolder else uploaded_name
    print(f"Attached lead-character reference image for {character_name} to scene {job.get('scene_number')}.")
    return result


def comfy_submit(workflow: dict) -> str:
    response = requests.post(
        f"{COMFYUI_URL}/prompt",
        json={"prompt": workflow, "client_id": WORKER_ID},
        timeout=60,
    )
    response.raise_for_status()
    data = response.json()
    prompt_id = data.get("prompt_id")
    if not prompt_id:
        raise RuntimeError(f"ComfyUI did not return a prompt_id: {data}")
    return prompt_id


def comfy_wait(prompt_id: str, job_id: str) -> list[dict]:
    deadline = time.monotonic() + 60 * 60
    while time.monotonic() < deadline:
        heartbeat(job_id)
        response = requests.get(f"{COMFYUI_URL}/history/{quote(prompt_id)}", timeout=30)
        response.raise_for_status()
        history = response.json().get(prompt_id)
        if history and history.get("status", {}).get("completed"):
            outputs = history.get("outputs", {})
            found = []
            for node in outputs.values():
                for key in ("videos", "gifs", "images"):
                    found.extend(node.get(key, []))
            if not found:
                raise RuntimeError("ComfyUI completed but returned no media output.")
            return found
        if history and history.get("status", {}).get("status_str") == "error":
            raise RuntimeError("ComfyUI reported a generation error.")
        time.sleep(6)
    raise TimeoutError("Generation exceeded the one-hour worker window.")


def download_comfy_output(item: dict, destination: Path) -> None:
    params = {
        "filename": item["filename"],
        "subfolder": item.get("subfolder", ""),
        "type": item.get("type", "output"),
    }
    # Bound temporary source downloads so a malformed workflow cannot fill the
    # GPU host disk before the final 100 MB storage check is reached.
    max_source_bytes = max(10 * 1024 * 1024, int(os.environ.get("DRAMA_MAX_SOURCE_BYTES", str(512 * 1024 * 1024))))
    downloaded = 0
    with requests.get(f"{COMFYUI_URL}/view", params=params, stream=True, timeout=180) as response:
        response.raise_for_status()
        declared_size = response.headers.get("Content-Length")
        if declared_size and int(declared_size) > max_source_bytes:
            raise RuntimeError("Generated source exceeds the configured temporary-download size limit.")
        with destination.open("wb") as target:
            for chunk in response.iter_content(1024 * 1024):
                if not chunk:
                    continue
                downloaded += len(chunk)
                if downloaded > max_source_bytes:
                    raise RuntimeError("Generated source exceeded the configured temporary-download size limit.")
                target.write(chunk)
    if not destination.exists() or destination.stat().st_size < 1024:
        raise RuntimeError("Generated output is empty.")


def validate_media(path: Path, *, require_audio: bool = True, require_subtitles: bool = False) -> tuple[float, str]:
    import subprocess
    result = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries",
         "format=duration:stream=codec_type,codec_name,width,height",
         "-of", "json", str(path)],
        check=True, capture_output=True, text=True, timeout=45,
    )
    data = json.loads(result.stdout)
    streams = data.get("streams", [])
    video = next((s for s in streams if s.get("codec_type") == "video"), None)
    audio = next((s for s in streams if s.get("codec_type") == "audio"), None)
    subtitles = next((s for s in streams if s.get("codec_type") == "subtitle"), None)
    duration = float(data.get("format", {}).get("duration") or 0)
    if not video or (require_audio and not audio):
        raise RuntimeError("Generated scene must contain video and, when required, an audio stream.")
    if require_subtitles and not subtitles:
        raise RuntimeError("Generated scene lost its required subtitle track during final normalization.")
    if duration <= 0 or duration > 600:
        raise RuntimeError("Generated scene duration is invalid or exceeds ten minutes.")
    if video.get("codec_name") not in ("h264", "hevc", "vp9", "av1"):
        raise RuntimeError("Generated scene uses an unsupported video codec.")
    if not video.get("width") or not video.get("height"):
        raise RuntimeError("Generated video dimensions are missing.")
    return duration, str(audio.get("codec_name", "none")) if audio else "none"


def _auto_select_audio_layers(job: dict, asset_root: Path) -> list[dict]:
    """Select only explicitly tagged, locally installed assets matching this scene."""
    catalog_value = os.environ.get("DRAMA_AUDIO_CATALOG", "").strip()
    catalog_path = Path(catalog_value).expanduser().resolve() if catalog_value else (asset_root / "catalog.json").resolve()
    try:
        catalog_path.relative_to(asset_root)
    except ValueError as exc:
        raise RuntimeError("DRAMA_AUDIO_CATALOG must be inside DRAMA_AUDIO_ASSET_ROOT.") from exc
    if not catalog_path.is_file():
        return []
    try:
        catalog = json.loads(catalog_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise RuntimeError(f"Could not read sound-design catalog: {exc}") from exc
    entries = catalog.get("assets") if isinstance(catalog, dict) else None
    if not isinstance(entries, list):
        raise RuntimeError("Sound-design catalog must contain an assets array.")
    context_fields = ("action", "location", "time_of_day", "genre", "scene_type", "setting", "cultural_grounding", "scene_label", "prompt")
    # The queue persists the approved full scene prompt; use it as the authoritative
    # fallback because legacy job rows do not carry each screenplay field separately.
    context = " ".join(str(job.get(key) or "") for key in context_fields).casefold()
    # Explicit user exclusions override automatic catalogue matching. Without
    # this guard, the phrase "no music" could accidentally match the music tag.
    exclusions = {
        "music": r"\b(?:no|without|remove|exclude|avoid|mute|turn off|do not include|don't include|never use)\s+(?:any\s+)?(?:the\s+)?(?:background\s+)?music\b",
        "ambience": r"\b(?:no|without|remove|exclude|avoid|mute|turn off|do not include|don't include|never use)\s+(?:any\s+)?(?:the\s+)?(?:background\s+)?ambience\b",
        "sfx": r"\b(?:no|without|remove|exclude|avoid|mute|turn off|do not include|don't include|never use)\s+(?:any\s+)?(?:sound effects?|sfx)\b",
    }
    suppressed_kinds = {
        kind for kind, pattern in exclusions.items() if re.search(pattern, context, flags=re.IGNORECASE)
    }
    selected = []
    used_kinds = set()
    for entry in entries:
        if not isinstance(entry, dict):
            raise RuntimeError("Every sound-design catalog asset must be an object.")
        kind = str(entry.get("kind") or "")
        tags = entry.get("tags")
        if kind not in ("ambience", "music", "sfx") or not isinstance(tags, list) or not tags:
            raise RuntimeError("Each catalog asset needs a valid kind and non-empty tags array.")
        normalized_tags = [str(tag).strip().casefold() for tag in tags if str(tag).strip()]
        matched = [tag for tag in normalized_tags if re.search(r"(?<!\w)" + re.escape(tag) + r"(?!\w)", context)]
        if not matched or kind in used_kinds or kind in suppressed_kinds:
            continue
        asset = str(entry.get("asset") or "").strip()
        if not asset:
            raise RuntimeError("Matched sound-design catalog asset has no asset path.")
        selected.append({
            "asset": asset,
            "kind": kind,
            "start_seconds": entry.get("start_seconds", 0),
            "volume": entry.get("volume", 0.12 if kind != "sfx" else 0.65),
            "loop": entry.get("loop", kind in ("ambience", "music")),
            "_score": len(matched),
        })
        used_kinds.add(kind)
    selected.sort(key=lambda item: (-item.pop("_score"), ("ambience", "music", "sfx").index(item["kind"])))
    return selected[:3]


def build_audio_layers_manifest(job: dict, work_dir: Path) -> Path | None:
    """Resolve explicit layers or scene-aware catalog matches from trusted local assets."""
    layers = job.get("audio_layers")
    asset_root_value = os.environ.get("DRAMA_AUDIO_ASSET_ROOT", "").strip()
    if layers is None:
        if not asset_root_value or job.get("audio_design_auto") is False:
            return None
        asset_root = Path(asset_root_value).expanduser().resolve()
        layers = _auto_select_audio_layers(job, asset_root)
    if not isinstance(layers, list):
        raise RuntimeError("Queued audio_layers must be an array.")
    if not layers:
        return None
    if not asset_root_value:
        raise RuntimeError("Audio layers were queued but DRAMA_AUDIO_ASSET_ROOT is not configured.")
    asset_root = Path(asset_root_value).expanduser().resolve()
    expected_value = job.get("expected_duration_seconds")
    expected_duration = None
    if expected_value is not None:
        if isinstance(expected_value, bool):
            raise RuntimeError("Scene target duration for audio validation must be numeric.")
        expected_duration = float(expected_value)
        if not math.isfinite(expected_duration) or expected_duration <= 0:
            raise RuntimeError("Scene target duration for audio validation is invalid.")
    if len(layers) > 20:
        raise RuntimeError("Audio layer manifest cannot contain more than 20 layers.")
    volume_limits = {"ambience": 0.5, "music": 0.35, "sfx": 1.5}
    normalized = []
    for index, layer in enumerate(layers):
        if not isinstance(layer, dict):
            raise RuntimeError(f"Audio layer {index} must be an object.")
        kind = str(layer.get("kind") or "")
        if kind not in volume_limits:
            raise RuntimeError(f"Audio layer {index} kind must be ambience, music, or sfx.")
        relative = str(layer.get("asset") or "").strip()
        if not relative:
            raise RuntimeError(f"Audio layer {index} is missing its asset path.")
        candidate = (asset_root / relative).resolve()
        try:
            candidate.relative_to(asset_root)
        except ValueError as exc:
            raise RuntimeError(f"Audio layer {index} escapes the configured asset directory.") from exc
        if not candidate.is_file():
            raise RuntimeError(f"Audio layer {index} asset is missing: {relative}")
        raw_start = layer.get("start_seconds", 0)
        raw_volume = layer.get("volume", 0.15 if kind != "sfx" else 0.8)
        if isinstance(raw_start, bool) or isinstance(raw_volume, bool):
            raise RuntimeError(f"Audio layer {index} start time and volume must be numeric.")
        try:
            start = float(raw_start)
            volume = float(raw_volume)
        except (TypeError, ValueError, OverflowError) as exc:
            raise RuntimeError(f"Audio layer {index} start time and volume must be numeric.") from exc
        if not math.isfinite(start) or start < 0 or (expected_duration is not None and start >= expected_duration):
            raise RuntimeError(f"Audio layer {index} start time must be finite and inside the scene.")
        if not math.isfinite(volume) or not 0 <= volume <= volume_limits[kind]:
            raise RuntimeError(f"Audio layer {index} volume must be between 0 and {volume_limits[kind]}.")
        loop = layer.get("loop", kind in ("ambience", "music"))
        if not isinstance(loop, bool):
            raise RuntimeError(f"Audio layer {index} loop must be a JSON boolean.")
        if kind == "sfx" and loop:
            raise RuntimeError(f"Sound effect layer {index} cannot loop.")
        normalized.append({
            "file": str(candidate),
            "kind": kind,
            "start_seconds": start,
            "volume": volume,
            "loop": loop,
        })
    manifest = work_dir / "audio-layers.json"
    manifest.write_text(json.dumps({"layers": normalized}, ensure_ascii=False, indent=2), encoding="utf-8")
    return manifest


def preflight_scene_audio(job: dict, job_id: str) -> Path:
    """Synthesize and validate dialogue and sound assets before spending GPU time.

    If the actual speech runs long, perform one bounded natural-speed correction
    (never above Kokoro's supported 1.5x) and persist the corrected voice speeds.
    """
    import math
    import subprocess
    import wave

    dialogue = job.get("dialogue")
    if not isinstance(dialogue, list) or not dialogue:
        raise RuntimeError("Scene dialogue is missing; refusing to start video generation.")
    scene_id = str(job.get("scene_id") or f"scene-{job.get('scene_number', 'unknown')}")
    if not scene_id.replace("-", "").replace("_", "").isalnum():
        raise RuntimeError("Scene ID contains unsafe filename characters.")
    expected = float(job.get("expected_duration_seconds") or 0)
    if not math.isfinite(expected) or expected <= 0 or expected > 600:
        raise RuntimeError("Scene target duration is invalid; refusing to start video generation.")

    work_dir = OUT / f"{job_id}.audio"
    work_dir.mkdir(parents=True, exist_ok=True)
    dialogue_json = work_dir / "dialogue.json"
    dialogue_rows = [dict(line) for line in dialogue if isinstance(line, dict)]
    if len(dialogue_rows) != len(dialogue):
        raise RuntimeError("Scene dialogue contains an invalid line; refusing to start video generation.")

    def write_dialogue():
        dialogue_json.write_text(
            json.dumps({"scene_id": scene_id, "dialogue": dialogue_rows}, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )

    def synthesize_and_measure() -> float:
        has_naija_voice = any(str(line.get("voice") or "").startswith("naija:") for line in dialogue_rows)
        if has_naija_voice:
            ensure_naija_tts_assets()
            # The TTS subprocess exits after synthesis, releasing its GPU allocation
            # before ComfyUI loads the Wan video model for this scene.
            free_comfyui_models_for_naija_tts()
            tts_python = os.environ.get("DRAMA_NAIJA_TTS_PYTHON") or os.environ.get("DRAMA_TTS_PYTHON", sys.executable)
        else:
            tts_python = os.environ.get("DRAMA_TTS_PYTHON", sys.executable)
        generator = Path(__file__).with_name("generate-dialogue-audio.py")
        subprocess.run(
            [tts_python, str(generator), "--input", str(dialogue_json), "--output-dir", str(work_dir)],
            check=True, capture_output=True, text=True, timeout=2400,
        )
        dialogue_wav = work_dir / f"{scene_id}.wav"
        if not dialogue_wav.is_file() or dialogue_wav.stat().st_size < 128:
            raise RuntimeError("Dialogue preflight did not produce a valid WAV file.")
        try:
            with wave.open(str(dialogue_wav), "rb") as audio:
                frames = audio.getnframes()
                rate = audio.getframerate()
                channels = audio.getnchannels()
                duration = frames / rate if rate else 0
        except (wave.Error, EOFError) as exc:
            raise RuntimeError(f"Dialogue preflight produced an unreadable WAV: {exc}") from exc
        if not math.isfinite(duration) or duration <= 0 or channels < 1:
            raise RuntimeError("Dialogue preflight produced an invalid audio duration.")
        return duration

    # Resolve every optional sound asset now, before the ComfyUI/GPU workflow.
    build_audio_layers_manifest(job, work_dir)
    write_dialogue()
    duration = synthesize_and_measure()
    corrected = False
    if duration > expected + 0.05:
        # One bounded correction pass preserves every word and raises voice
        # speed only as much as necessary, capped at the supported 1.5x.
        target = max(0.1, expected - 0.05)
        factor = duration / target
        adjusted_rows = []
        changed = False
        for line in dialogue_rows:
            try:
                old_speed = float(line.get("speed", 1.0))
            except (TypeError, ValueError) as exc:
                raise RuntimeError("Dialogue contains an invalid voice speed.") from exc
            if not math.isfinite(old_speed) or not 0.5 <= old_speed <= 1.5:
                raise RuntimeError("Dialogue contains an unsupported voice speed.")
            new_speed = min(1.5, round(old_speed * factor, 3))
            if new_speed > old_speed:
                changed = True
            adjusted = dict(line)
            adjusted["speed"] = new_speed
            adjusted_rows.append(adjusted)
        if changed:
            dialogue_rows = adjusted_rows
            write_dialogue()
            duration = synthesize_and_measure()
            if duration <= expected + 0.05:
                job["dialogue"] = dialogue_rows
                update_job(job_id, {"dialogue": dialogue_rows})
                corrected = True
    if duration > expected + 0.05:
        raise RuntimeError(
            f"Dialogue audio is {duration:.2f}s but this scene is only {expected:.2f}s. "
            "It still does not fit after one safe speed-correction pass (maximum 1.5x). "
            "Shorten the dialogue or increase the scene duration; no GPU render was started."
        )
    subtitle = work_dir / f"{scene_id}.srt"
    timing = work_dir / f"{scene_id}.dialogue-timing.json"
    if not subtitle.is_file() or not timing.is_file():
        raise RuntimeError("Dialogue preflight did not produce its subtitle and timing manifests.")
    print(
        f"AUDIO_PREFLIGHT_OK scene={scene_id} duration={duration:.2f}s "
        f"target={expected:.2f}s speed_corrected={str(corrected).lower()}"
    )
    # Resolve every explicit or automatic sound asset before the video model is submitted.
    # This keeps missing files and unsafe paths from wasting a GPU render.
    build_audio_layers_manifest(job, work_dir)
    return work_dir


def finalize_silent_video_with_dialogue(job: dict, silent_video: Path, job_id: str) -> Path:
    """Add locally synthesized dialogue to a ComfyUI shot before acceptance.

    This is used for both silent and audio-bearing source clips so dialogue is
    never silently skipped. The mixer keeps embedded source audio at reduced
    volume beneath generated dialogue and any supplied sound-design layers.
    The queue payload must contain a dialogue array. Kokoro is installed in the
    worker environment or in DRAMA_TTS_PYTHON's separate local environment.
    """
    dialogue = job.get("dialogue")
    if not isinstance(dialogue, list) or not dialogue:
        raise RuntimeError(
            "ComfyUI returned silent video and this job has no dialogue array; "
            "refusing to label the shot as a finished scene."
        )
    scene_id = str(job.get("scene_id") or f"scene-{job.get('scene_number', 'unknown')}")
    if not scene_id.replace("-", "").replace("_", "").isalnum():
        raise RuntimeError("Scene ID contains unsafe filename characters.")

    import subprocess
    work_dir = OUT / f"{job_id}.audio"
    work_dir.mkdir(parents=True, exist_ok=True)
    dialogue_json = work_dir / "dialogue.json"
    dialogue_json.write_text(
        json.dumps({"scene_id": scene_id, "dialogue": dialogue}, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    layers_manifest = build_audio_layers_manifest(job, work_dir)
    tts_python = os.environ.get("DRAMA_TTS_PYTHON", sys.executable)
    finalizer = Path(__file__).with_name("finalize-dialogue-scene.py")
    subprocess.run(
        [
            tts_python, str(finalizer),
            "--video", str(silent_video),
            "--dialogue-json", str(dialogue_json),
            "--output-dir", str(work_dir),
            *(["--layers", str(layers_manifest)] if layers_manifest else []),
            *(["--reuse-existing-dialogue"] if (work_dir / f"{scene_id}.wav").is_file() and (work_dir / f"{scene_id}.srt").is_file() else []),
        ],
        check=True, capture_output=True, text=True, timeout=2400,
    )
    result = work_dir / f"{scene_id}-final.mp4"
    if not result.is_file() or result.stat().st_size < 1024:
        raise RuntimeError("Dialogue finalizer did not produce a playable MP4.")
    validate_media(result, require_audio=True)
    verify_full_decode(result)
    return result


def apply_musetalk_if_configured(job: dict, video: Path, work_dir: Path) -> tuple[Path, str]:
    """Apply local MuseTalk when its private model environment is fully configured."""
    import subprocess
    required = {
        "root": os.environ.get("DRAMA_MUSETALK_ROOT"),
        "unet_model": os.environ.get("DRAMA_MUSETALK_UNET_MODEL"),
        "unet_config": os.environ.get("DRAMA_MUSETALK_UNET_CONFIG"),
    }
    if not all(required.values()):
        return video, "not_configured"

    scene_id = str(job.get("scene_id") or f"scene-{job.get('scene_number', 'unknown')}")
    audio = work_dir / f"{scene_id}.wav"
    timing = work_dir / f"{scene_id}.dialogue-timing.json"
    if not audio.is_file() or not timing.is_file():
        raise RuntimeError("MuseTalk is configured, but Kokoro audio/timing inputs are missing.")

    output_dir = work_dir / "musetalk-output"
    command = [
        os.environ.get("DRAMA_MUSETALK_PYTHON", sys.executable),
        str(Path(__file__).with_name("run-musetalk-lipsync.py")),
        "--musetalk-root", required["root"],
        "--video", str(video),
        "--audio", str(audio),
        "--timing-manifest", str(timing),
        "--output-dir", str(output_dir),
        "--unet-model", required["unet_model"],
        "--unet-config", required["unet_config"],
        "--timeout-seconds", os.environ.get("DRAMA_MUSETALK_TIMEOUT_SECONDS", "3600"),
    ]
    result = subprocess.run(command, check=True, capture_output=True, text=True, timeout=3700)
    marker = next((line.partition("=")[2].strip() for line in result.stdout.splitlines()
                   if line.startswith("LIP_SYNC_OUTPUT=")), None)
    if not marker:
        raise RuntimeError("MuseTalk completed without reporting its validated output path.")
    lip_synced = Path(marker).resolve()
    if not lip_synced.is_file() or lip_synced.stat().st_size < 1024:
        raise RuntimeError("MuseTalk reported an output file that is missing or empty.")
    validate_media(lip_synced, require_audio=True)
    verify_full_decode(lip_synced)
    return lip_synced, "applied"


def validate_expected_duration(actual: float, expected: Any, tolerance: float = 0.75) -> None:
    """Reject generated footage that materially differs from its approved shot length."""
    if expected is None:
        return
    try:
        target = float(expected)
    except (TypeError, ValueError) as exc:
        raise RuntimeError("Queued expected_duration_seconds is not numeric.") from exc
    if not math.isfinite(target) or not 1 <= target <= 30:
        raise RuntimeError("Queued expected_duration_seconds must be a finite number between 1 and 30.")
    if not math.isfinite(actual) or actual <= 0:
        raise RuntimeError("Generated shot duration must be a finite positive number.")
    if not math.isfinite(tolerance) or tolerance < 0:
        raise RuntimeError("Shot duration tolerance must be finite and non-negative.")
    if abs(actual - target) > tolerance:
        raise RuntimeError(
            f"Generated shot duration {actual:.2f}s does not match approved "
            f"{target:.2f}s within ±{tolerance:.2f}s."
        )


def verify_full_decode(path: Path) -> None:
    """Decode every frame and audio sample; container metadata alone is not enough."""
    import subprocess
    result = subprocess.run(
        ["ffmpeg", "-nostdin", "-v", "error", "-i", str(path),
         "-map", "0:v:0", "-map", "0:a:0", "-f", "null", "-"],
        capture_output=True, text=True, timeout=900,
    )
    if result.returncode != 0:
        detail = (result.stderr or "Unknown decode error.")[-1200:]
        raise RuntimeError(f"Generated scene failed full audio/video decoding: {detail}")


def upload_media(path: Path, object_path: str) -> str:
    if r2_enabled():
        return upload_r2_file(path, object_path, "video/mp4")
    url = f"{SUPABASE_URL}/storage/v1/object/{BUCKET}/{quote(object_path, safe='/')}"
    headers = dict(SESSION.headers)
    # Idempotent retry: a prior upload may have succeeded before a worker restart.
    headers.update({"Content-Type": "video/mp4", "x-upsert": "true"})
    with path.open("rb") as source:
        response = requests.post(url, headers=headers, data=source, timeout=(30, 900))
    response.raise_for_status()
    return object_path


def build_final_normalize_command(video_source: Path, output: Path, subtitles_path: Path | None = None) -> list[str]:
    """Normalize scene video/audio without silently dropping its subtitle track."""
    command = ["ffmpeg", "-nostdin", "-y", "-i", str(video_source)]
    if subtitles_path is not None and subtitles_path.is_file():
        command.extend(["-i", str(subtitles_path)])
        subtitle_map = ["-map", "1:0", "-c:s", "mov_text", "-metadata:s:s:0", "title=Subtitles"]
    else:
        subtitle_map = ["-map", "0:s?", "-c:s", "mov_text"]
    command.extend([
        "-map", "0:v:0", "-map", "0:a:0", *subtitle_map,
        "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "veryfast", "-crf", "22",
        "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", str(output),
    ])
    return command


def process(job: dict) -> None:
    job_id = job["id"]
    episode_id = job["episode_id"]
    scene_no = int(job["scene_number"])
    raw = OUT / f"{job_id}.source"
    final = OUT / f"{job_id}.mp4"
    audio_work_dir = OUT / f"{job_id}.audio"
    video_source = raw
    stop_heartbeat = Event()
    lease_lost = Event()
    heartbeat_thread = Thread(target=maintain_lease, args=(job_id, stop_heartbeat, lease_lost), daemon=True)
    heartbeat_thread.start()
    try:
        workflow = job["workflow"]
        validate_api_workflow(workflow)
        workflow = apply_scene_prompts(
            workflow,
            str(job.get("prompt") or "").strip(),
            str(job.get("negative_prompt") or "").strip(),
        )
        workflow = apply_scene_duration(workflow, job.get("expected_duration_seconds"))
        workflow = attach_approved_opening_frame(workflow, job)
        workflow = attach_character_reference_image(workflow, job)
        # Synthesize speech and resolve optional sound assets only after all
        # workflow/identity checks, but before spending GPU time on the video.
        preflight_scene_audio(job, job_id)
        require_live_lease(lease_lost)
        prompt_id = comfy_submit(workflow)
        outputs = comfy_wait(prompt_id, job_id)

        # Pick the first actual video container. GIFs and still images are not accepted.
        video_item = next((x for x in outputs if str(x.get("filename", "")).lower().endswith(
            (".mp4", ".webm", ".mov", ".mkv"))), None)
        if not video_item:
            raise RuntimeError("The self-hosted workflow produced no video file; still images are not accepted.")
        download_comfy_output(video_item, raw)
        # Always synthesize the queued character dialogue. Do not mistake
        # incidental audio embedded in a generated clip for the scene script.
        validate_media(raw, require_audio=False)
        video_source = finalize_silent_video_with_dialogue(job, raw, job_id)
        lip_sync_status = "not_configured"
        if all(os.environ.get(key) for key in (
            "DRAMA_MUSETALK_ROOT", "DRAMA_MUSETALK_UNET_MODEL", "DRAMA_MUSETALK_UNET_CONFIG"
        )):
            speakers = {
                str(line.get("speaker") or "").strip()
                for line in job.get("dialogue", [])
                if isinstance(line, dict) and str(line.get("speaker") or "").strip()
            }
            if len(speakers) == 1:
                video_source, lip_sync_status = apply_musetalk_if_configured(
                    job, video_source, audio_work_dir
                )
            else:
                # MuseTalk's current adapter accepts one visible speaker/audio
                # track per shot. Keep the validated dialogue mix and do not
                # fail an otherwise playable multi-character conversation.
                lip_sync_status = "skipped_multi_speaker_shot"
        print(f"LIP_SYNC_STATUS={lip_sync_status} episode={episode_id} scene={scene_no}")

        import subprocess
        scene_id = str(job.get("scene_id") or f"scene-{scene_no}")
        subtitle_track = audio_work_dir / f"{scene_id}.srt"
        subprocess.run(
            build_final_normalize_command(video_source, final, subtitle_track),
            check=True, capture_output=True, text=True, timeout=600,
        )
        duration, audio_codec = validate_media(final, require_subtitles=subtitle_track.is_file())
        validate_expected_duration(duration, job.get("expected_duration_seconds"))
        verify_full_decode(final)
        if final.stat().st_size > 100 * 1024 * 1024:
            raise RuntimeError("Normalized scene exceeds the existing 100 MB storage limit.")

        require_live_lease(lease_lost)
        object_path = f"admin/drama-generated/{episode_id}/scene-{scene_no:03d}-{job_id}.mp4"
        stored_path = upload_media(final, object_path)
        require_live_lease(lease_lost)

        from datetime import datetime, timezone
        now = datetime.now(timezone.utc).isoformat()
        update_job(job_id, {
            "status": "ready",
            "output_media_path": stored_path,
            "output_mime_type": "video/mp4",
            "output_duration_seconds": duration,
            "lip_sync_status": lip_sync_status,
            "last_error": None,
            "finished_at": now,
            "updated_at": now,
            "lease_expires_at": None,
            "heartbeat_at": now,
        })
        print(f"READY episode={episode_id} scene={scene_no} duration={duration:.2f}s audio={audio_codec}")
    except Exception as exc:
        from datetime import datetime, timezone
        now = datetime.now(timezone.utc).isoformat()
        message = str(exc)[:1500]
        try:
            update_job(job_id, {
                "status": "failed",
                "last_error": message,
                "finished_at": now,
                "updated_at": now,
                "lease_expires_at": None,
            })
        except Exception as update_exc:
            print(f"Could not record failure for {job_id}: {update_exc}")
        print(f"FAILED job={job_id}: {message}")
    finally:
        stop_heartbeat.set()
        heartbeat_thread.join(timeout=5)
        raw.unlink(missing_ok=True)
        final.unlink(missing_ok=True)
        if audio_work_dir.exists():
            shutil.rmtree(audio_work_dir, ignore_errors=True)


def idle_timeout_reached(idle_stop_seconds: int, last_activity_monotonic: float, now_monotonic: float | None = None) -> bool:
    """Return whether an empty queue has remained idle beyond its configured stop window."""
    if idle_stop_seconds <= 0:
        return False
    current = time.monotonic() if now_monotonic is None else now_monotonic
    return current - last_activity_monotonic >= idle_stop_seconds


def main() -> None:
    parser = argparse.ArgumentParser(description="Run the AAM drama queue worker.")
    parser.add_argument(
        "--max-jobs", type=int,
        default=int(os.environ.get("DRAMA_MAX_JOBS", "0")),
        help="Stop after this many claimed jobs; 0 means unlimited (default: 0).",
    )
    parser.add_argument(
        "--stop-after-seconds", type=int,
        default=int(os.environ.get("DRAMA_STOP_AFTER_SECONDS", "0")),
        help="Stop claiming new jobs after this many seconds; 0 means unlimited (default: 0).",
    )
    parser.add_argument(
        "--idle-stop-seconds", type=int,
        default=int(os.environ.get("DRAMA_IDLE_STOP_SECONDS", "0")),
        help="Stop after the queue remains empty for this many seconds; 0 disables idle shutdown.",
    )
    args = parser.parse_args()
    if args.max_jobs < 0 or args.stop_after_seconds < 0 or args.idle_stop_seconds < 0:
        raise SystemExit("--max-jobs, --stop-after-seconds and --idle-stop-seconds must be zero or positive.")
    if not COMFYUI_URL:
        raise SystemExit("COMFYUI_URL is required to run the generation worker; import-only validation is allowed without it.")

    # A bounded session stops only BETWEEN jobs. A claimed job is allowed to
    # finish; if the remote host is forcibly shut down, its database lease can
    # expire and be reclaimed by another worker.
    deadline = (
        time.monotonic() + args.stop_after_seconds
        if args.stop_after_seconds else None
    )
    claimed_count = 0
    last_finalize_check = 0.0
    last_activity_monotonic = time.monotonic()

    WORKER_HEARTBEAT.unlink(missing_ok=True)
    stop_heartbeat = Event()

    def publish_remote_heartbeat(state: str) -> None:
        """Publish Kaggle/remote-host liveness to Supabase, not the converter's local disk."""
        from datetime import datetime, timezone
        comfy_reachable = False
        try:
            probe = requests.get(f"{COMFYUI_URL}/system_stats", timeout=5)
            comfy_reachable = probe.ok
        except requests.RequestException:
            pass
        payload = {
            "worker_id": WORKER_ID,
            "status": state,
            "last_seen_at": datetime.now(timezone.utc).isoformat(),
            "comfyui_reachable": comfy_reachable,
            "host_name": socket.gethostname()[:120],
        }
        response = SESSION.post(
            f"{SUPABASE_URL}/rest/v1/aam_drama_worker_heartbeats",
            params={"on_conflict": "worker_id"},
            headers={"Prefer": "resolution=merge-duplicates,return=minimal", "Content-Type": "application/json"},
            json=payload,
            timeout=15,
        )
        response.raise_for_status()

    def write_heartbeat() -> None:
        while not stop_heartbeat.is_set():
            temporary = WORKER_HEARTBEAT.with_suffix(".tmp")
            temporary.write_text(str(time.time()), encoding="utf-8")
            temporary.replace(WORKER_HEARTBEAT)
            try:
                publish_remote_heartbeat("active")
            except Exception as exc:
                print(f"Remote worker heartbeat failed: {exc}")
            stop_heartbeat.wait(10)

    # Send one synchronous liveness record before the first queue poll. This
    # avoids a startup race where the worker begins checking jobs before the
    # dashboard has ever seen its first heartbeat. The background loop retries
    # every ten seconds if this first network attempt fails.
    try:
        publish_remote_heartbeat("active")
    except Exception as exc:
        print(f"Initial remote worker heartbeat failed; background retry remains enabled: {exc}")

    heartbeat_thread = Thread(target=write_heartbeat, daemon=True)
    heartbeat_thread.start()
    print(f"AAM Drama generation worker {WORKER_ID}")
    print(f"Supabase: {SUPABASE_URL}; ComfyUI: {COMFYUI_URL}")
    if args.max_jobs:
        print(f"Session job limit: {args.max_jobs}")
    if args.stop_after_seconds:
        print(f"Session claim deadline: {args.stop_after_seconds}s (checked between jobs)")
    if args.idle_stop_seconds:
        print(f"Empty-queue idle shutdown: {args.idle_stop_seconds}s")
    try:
        while True:
            try:
                if args.max_jobs and claimed_count >= args.max_jobs:
                    print(f"Session limit reached: {claimed_count} jobs claimed.")
                    break
                if deadline is not None and time.monotonic() >= deadline:
                    print(f"Session time limit reached: {claimed_count} jobs claimed.")
                    break

                now_monotonic = time.monotonic()
                if now_monotonic - last_finalize_check >= 120:
                    # Scan safely before the first job is claimed; no prior job variable exists yet.
                    finalize_completed_episodes()
                    last_finalize_check = time.monotonic()

                job = claim_job()
                if job:
                    claimed_count += 1
                    print(f"Claimed episode={job['episode_id']} scene={job['scene_number']} attempt={job['attempt_count']}")
                    process(job)
                    last_activity_monotonic = time.monotonic()
                    finalize_completed_episodes()
                    last_finalize_check = time.monotonic()
                else:
                    now_idle = time.monotonic()
                    if idle_timeout_reached(args.idle_stop_seconds, last_activity_monotonic, now_idle):
                        print(f"Queue idle for {args.idle_stop_seconds}s; stopping to conserve GPU session time.")
                        break
                    sleep_for = float(POLL_SECONDS)
                    if deadline is not None:
                        sleep_for = min(sleep_for, max(0.0, deadline - time.monotonic()))
                    if args.idle_stop_seconds:
                        remaining_idle = max(0.0, args.idle_stop_seconds - (time.monotonic() - last_activity_monotonic))
                        sleep_for = min(sleep_for, remaining_idle)
                    if sleep_for > 0:
                        time.sleep(sleep_for)
            except KeyboardInterrupt:
                print("Worker stopped.")
                return
            except Exception as exc:
                print(f"Worker loop error: {exc}")
                time.sleep(POLL_SECONDS)
    finally:
        stop_heartbeat.set()
        heartbeat_thread.join(timeout=2)
        try:
            publish_remote_heartbeat("stopped")
        except Exception as exc:
            print(f"Could not publish stopped worker status: {exc}")
        WORKER_HEARTBEAT.unlink(missing_ok=True)


if __name__ == "__main__":
    main()
