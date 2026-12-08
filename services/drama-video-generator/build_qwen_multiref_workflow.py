"""Build a ComfyUI API-format Qwen-Image-Edit-2509 graph.

This is a local graph builder only. It does not download models, contact ComfyUI,
submit prompts, or spend GPU/provider credits. Runtime compatibility must still
be checked against the target ComfyUI /object_info endpoint.
"""
from __future__ import annotations

from copy import deepcopy
from typing import Any


MODEL_FILES = {
    "unet_name": "qwen_image_edit_2509_fp8_e4m3fn.safetensors",
    "clip_name": "qwen_2.5_vl_7b_fp8_scaled.safetensors",
    "vae_name": "qwen_image_vae.safetensors",
}
MAX_REFERENCES = 3


def _describe_character(record: dict[str, Any]) -> str:
    fields = [
        ("age", "age"),
        ("nationality", "nationality"),
        ("cultural_background", "cultural background"),
        ("skin_tone", "skin tone"),
        ("face_shape", "face shape"),
        ("hair_style", "hairstyle"),
        ("hair_length", "hair length"),
        ("hair_texture", "hair texture"),
        ("hair_colour", "hair colour"),
        ("build", "build"),
        ("distinguishing_features", "distinguishing features"),
        ("wardrobe_palette", "wardrobe palette"),
        ("wardrobe_items", "wardrobe"),
        ("footwear", "footwear"),
        ("accessories", "accessories"),
        ("identity_anchor", "identity anchor"),
    ]
    parts = []
    for key, label in fields:
        value = record.get(key)
        if isinstance(value, list):
            value = ", ".join(str(item) for item in value if item)
        if value is not None and str(value).strip():
            parts.append(f"{label}: {value}")
    return "; ".join(parts) or "preserve the appearance shown in the supplied reference image"


def build_qwen_multiref_api_workflow(
    *,
    references: list[dict[str, Any]],
    scene_prompt: str,
    negative_prompt: str = "",
    seed: int = 362225868152841,
) -> dict[str, dict[str, Any]]:
    """Build an API graph with exactly one to three separately loaded references."""
    if not isinstance(references, list) or not 1 <= len(references) <= MAX_REFERENCES:
        raise ValueError("Qwen opening-frame generation requires one to three resolved character references.")
    if not isinstance(scene_prompt, str) or not scene_prompt.strip():
        raise ValueError("A non-empty scene prompt is required.")
    if isinstance(seed, bool) or not isinstance(seed, int) or not 0 <= seed <= 2**64 - 1:
        raise ValueError("The Qwen seed must be an unsigned 64-bit integer.")

    names = []
    for index, reference in enumerate(references, start=1):
        if not isinstance(reference, dict):
            raise ValueError(f"Character reference {index} is invalid.")
        name = str(reference.get("character_name") or "").strip()
        path = str(reference.get("storage_path") or "").strip()
        character = reference.get("character_bible")
        if not name or not path or not isinstance(character, dict):
            raise ValueError(f"Character reference {index} is missing its name, storage path, or character bible.")
        if name.casefold() in {item.casefold() for item in names}:
            raise ValueError("Character references must have unique names.")
        names.append(name)

    cast_instructions = []
    for index, reference in enumerate(references, start=1):
        character = reference["character_bible"]
        cast_instructions.append(
            f"Reference image {index} is the identity reference for the character "
            f"named {reference['character_name']}. Preserve this person's face, "
            f"hair, skin tone, age appearance, body build and distinctive features. "
            f"Character design: {_describe_character(character)}."
        )
    positive = (
        "Create one coherent cinematic scene, not a collage, contact sheet, split screen, "
        "or sequence of portraits. Use each supplied reference image only for the named "
        "character assigned to it. Keep all referenced characters distinct and recognizable; "
        "do not merge, duplicate, swap, or omit them. Respect their individual appearance "
        "and wardrobe. " + " ".join(cast_instructions) + " Scene direction: " + scene_prompt.strip()
    )

    graph: dict[str, dict[str, Any]] = {
        "1": {"class_type": "UNETLoader", "inputs": {
            "unet_name": MODEL_FILES["unet_name"], "weight_dtype": "default"}},
        "2": {"class_type": "CLIPLoader", "inputs": {
            "clip_name": MODEL_FILES["clip_name"], "type": "qwen_image", "device": "default"}},
        "3": {"class_type": "VAELoader", "inputs": {"vae_name": MODEL_FILES["vae_name"]}},
        "10": {"class_type": "FluxKontextImageScale", "inputs": {"image": ["4", 0]}},
        "11": {"class_type": "VAEEncode", "inputs": {"pixels": ["10", 0], "vae": ["3", 0]}},
        "12": {"class_type": "TextEncodeQwenImageEditPlus", "inputs": {
            "clip": ["2", 0], "vae": ["3", 0], "image1": ["10", 0], "prompt": positive}},
        "13": {"class_type": "TextEncodeQwenImageEditPlus", "inputs": {
            "clip": ["2", 0], "vae": ["3", 0], "image1": ["10", 0],
            "prompt": str(negative_prompt or "")}},
        "14": {"class_type": "ModelSamplingAuraFlow", "inputs": {"model": ["1", 0], "shift": 3}},
        "15": {"class_type": "CFGNorm", "inputs": {
            "model": ["14", 0], "strength": 1, "use_dual": False}},
        "16": {"class_type": "KSampler", "inputs": {
            "model": ["15", 0], "positive": ["12", 0], "negative": ["13", 0],
            "latent_image": ["11", 0], "seed": seed, "steps": 20, "cfg": 4,
            "sampler_name": "euler", "scheduler": "simple", "denoise": 1}},
        "17": {"class_type": "VAEDecode", "inputs": {"samples": ["16", 0], "vae": ["3", 0]}},
        "18": {"class_type": "SaveImage", "inputs": {
            "images": ["17", 0], "filename_prefix": "drama-qwen-opening-frame"}},
    }

    # Each character image is a distinct LoadImage node. Optional sockets are
    # omitted completely when unused; no dummy image is substituted.
    for index, reference in enumerate(references, start=1):
        node_id = str(3 + index)
        graph[node_id] = {"class_type": "LoadImage", "inputs": {
            "image": f"__CHARACTER_REFERENCE_{index}__"}}
        if index > 1:
            for encoder_id in ("12", "13"):
                graph[encoder_id]["inputs"][f"image{index}"] = [node_id, 0]
    return graph
