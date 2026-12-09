"""Fail-closed resolver for multi-character scene reference manifests.

This module is deliberately separate from the active Wan worker path until the
Qwen opening-frame stage has been built and visually approved.
"""
from __future__ import annotations

import re
from typing import Any

ALLOWED_MIME_EXTENSIONS = {
    "image/jpeg": {".jpg", ".jpeg"},
    "image/png": {".png"},
    "image/webp": {".webp"},
}


def _key(value: Any) -> str:
    return " ".join(str(value or "").split()).casefold()


def resolve_scene_cast_references(
    *,
    project_id: str,
    scene_characters: list[str],
    character_bible: list[dict],
    references: list[dict],
) -> list[dict]:
    """Return references in screenplay cast order, rejecting incomplete/unsafe manifests."""
    if not isinstance(project_id, str) or not re.fullmatch(
        r"[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}",
        project_id,
        re.I,
    ):
        raise ValueError("The selected movie project ID is invalid.")
    if not isinstance(scene_characters, list) or not scene_characters:
        raise ValueError("The scene cast is missing; multi-character preparation is blocked.")
    if len(scene_characters) > 3:
        raise ValueError("This opening-frame route supports at most three referenced characters.")
    names = [str(name or "").strip() for name in scene_characters]
    keys = [_key(name) for name in names]
    if any(not name for name in names) or len(set(keys)) != len(keys):
        raise ValueError("The scene cast contains an empty or duplicate character name.")

    if not isinstance(character_bible, list):
        raise ValueError("The selected project's character bible is missing.")
    bible_by_name: dict[str, dict] = {}
    for character in character_bible:
        if not isinstance(character, dict):
            continue
        name = str(character.get("name") or character.get("character_name") or "").strip()
        key = _key(name)
        if key:
            if key in bible_by_name:
                raise ValueError(f"The character bible contains duplicate entries for {name}.")
            bible_by_name[key] = character

    if not isinstance(references, list):
        raise ValueError("The scene character-reference list is invalid.")
    refs_by_name: dict[str, dict] = {}
    for reference in references:
        if not isinstance(reference, dict):
            raise ValueError("A character reference record is invalid.")
        name = str(reference.get("character_name") or "").strip()
        key = _key(name)
        if not key or key in refs_by_name:
            raise ValueError("Character references contain an empty or duplicate character name.")
        refs_by_name[key] = reference

    resolved = []
    expected_prefix = f"admin/drama-character-references/{project_id}/"
    for name, key in zip(names, keys):
        if key not in bible_by_name:
            raise ValueError(f"{name} is not present in the selected project's character bible.")
        if key not in refs_by_name:
            raise ValueError(f"{name} has no saved reference image; the scene cannot be auto-prepared.")
        reference = refs_by_name[key]
        path = str(reference.get("storage_path") or "")
        mime = str(reference.get("mime_type") or "").lower()
        if not path.startswith(expected_prefix) or ".." in path.split("/"):
            raise ValueError(f"{name}'s reference image does not belong to the selected movie project.")
        filename = path[len(expected_prefix):]
        if "/" in filename or not filename:
            raise ValueError(f"{name}'s reference image path is invalid.")
        extension = "." + filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
        if mime not in ALLOWED_MIME_EXTENSIONS or extension not in ALLOWED_MIME_EXTENSIONS[mime]:
            raise ValueError(f"{name}'s reference image type or file extension is invalid.")
        resolved.append({
            "character_name": name,
            "storage_path": path,
            "mime_type": mime,
            "character_bible": bible_by_name[key],
        })

    unexpected = set(refs_by_name) - set(keys)
    if unexpected:
        raise ValueError("The reference list contains characters who are not in this scene.")
    return resolved
