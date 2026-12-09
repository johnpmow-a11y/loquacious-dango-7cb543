#!/usr/bin/env python3
"""Turn an approved episode scene outline into validated queue-job JSON files.

This planner deliberately does not invent screenplay content or contact
Supabase. It consumes an approved script and a tested ComfyUI API workflow.
"""
from __future__ import annotations

import argparse
import importlib.util
import json
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
SPEC = importlib.util.spec_from_file_location(
    "enqueue_drama_scene", HERE / "enqueue-drama-scene.py"
)
QUEUE = importlib.util.module_from_spec(SPEC)
assert SPEC and SPEC.loader
SPEC.loader.exec_module(QUEUE)


def load_json(path: Path) -> Any:
    return json.loads(path.read_text(encoding="utf-8"))


PRODUCTION_BIBLE_FIELDS = (
    "setting_country", "setting_region_or_city", "time_period",
    "cultural_grounding", "language_and_register", "visual_rules",
    "avoid_stereotypes_notes",
)
CHARACTER_IDENTITY_FIELDS = (
    "age", "hair_style", "hair_length", "hair_texture", "hair_colour",
    "skin_tone", "build", "wardrobe_palette", "wardrobe_items", "identity_anchor",
)


def validate_production_bible(production_bible: dict) -> dict:
    if not isinstance(production_bible, dict):
        raise ValueError("Approved screenplay must include a production_bible object.")
    missing = [
        key for key in PRODUCTION_BIBLE_FIELDS
        if not isinstance(production_bible.get(key), str) or not production_bible[key].strip()
    ]
    if missing:
        raise ValueError("Production bible is incomplete; missing: " + ", ".join(missing))
    return {key: production_bible[key].strip() for key in PRODUCTION_BIBLE_FIELDS}


def scene_prompt(
    scene: dict, character_bible: dict,
    production_profile: dict | None = None,
    production_bible: dict | None = None,
) -> str:
    number = scene.get("scene_number")
    location = str(scene.get("location") or "").strip()
    action = str(scene.get("action") or "").strip()
    time_of_day = str(scene.get("time_of_day") or "").strip()
    profile = production_profile or {}
    bible = validate_production_bible(production_bible) if production_bible is not None else {}
    country = str(bible.get("setting_country") or profile.get("country") or "Unspecified country").strip()
    language = str(profile.get("language") or "English").strip()
    locale = str(profile.get("locale") or "").strip()
    accent = str(profile.get("accent") or "").strip()
    subtitle_language = str(profile.get("subtitle_language") or language).strip()
    visual_style = str(profile.get("visual_style") or character_bible.get("visual_style") or "").strip()
    if not location or not action:
        raise ValueError(f"Scene {number}: location and action are required.")
    names = scene.get("characters")
    if not isinstance(names, list) or not names:
        raise ValueError(f"Scene {number}: characters must be a non-empty list.")
    profiles = character_bible.get("characters", {})
    locks = []
    for name in names:
        if not isinstance(name, str) or name not in profiles:
            raise ValueError(f"Scene {number}: character {name!r} has no approved character-bible entry.")
        character = profiles[name]
        if not isinstance(character, dict) or not str(character.get("appearance") or "").strip():
            raise ValueError(f"Character {name!r} needs an approved appearance description.")
        if bible:
            missing = [
                key for key in CHARACTER_IDENTITY_FIELDS
                if not isinstance(character.get(key), str) or not character[key].strip()
            ]
            if missing:
                raise ValueError(
                    f"Character {name!r} has an incomplete identity lock; missing: {', '.join(missing)}"
                )
        traits = [f"appearance: {str(character['appearance']).strip()}"]
        spoken_language = str(character.get("spoken_language") or "").strip()
        if spoken_language:
            traits.append(f"spoken language: {spoken_language}")
        trait_fields = (
            ("age", "hair_style", "hair_length", "hair_texture", "hair_colour", "skin_tone", "build")
            if bible else ("age", "hair", "skin_tone", "build", "distinctive_features")
        )
        for key in trait_fields:
            value = str(character.get(key) or "").strip()
            if value:
                traits.append(f"{key.replace('_', ' ')}: {value}")
        for key in ("hair", "distinctive_features", "footwear", "accessories"):
            value = str(character.get(key) or "").strip()
            if value:
                traits.append(f"{key.replace('_', ' ')}: {value}")
        wardrobe = str(character.get("wardrobe_items") or character.get("wardrobe") or "preserve the approved outfit").strip()
        palette = str(character.get("wardrobe_palette") or "").strip()
        identity_anchor = str(character.get("identity_anchor") or "").strip()
        locks.append(
            f"{name} [FIXED CHARACTER IDENTITY: {'; '.join(traits)}; "
            f"wardrobe palette: {palette or 'approved palette'}; wardrobe: {wardrobe}; "
            f"identity anchor: {identity_anchor or 'approved character identity'}]"
        )
    continuity = scene.get("continuity_notes") or "Preserve established story continuity; do not change character identity."
    pieces = [
        "Photorealistic live-action drama footage with real human actors, documentary-level realism, natural skin texture, realistic facial proportions, subtle natural body movement, physically plausible motion, cinematic 35mm lens, realistic lighting and authentic locations; never animated.",
        f"Production country and cultural setting: {country}.",
        f"Spoken dialogue language: {language}" + (f" ({locale})" if locale else "") + (f"; requested accent: {accent}." if accent else "."),
        f"Subtitle language: {subtitle_language}.",
        f"Location: {location}.",
        f"Action: {action}.",
        f"Characters and identity locks: {' '.join(locks)}",
        f"Continuity: {continuity}",
    ]
    if bible:
        pieces.extend([
            f"Region or city: {bible['setting_region_or_city']}.",
            f"Historical period: {bible['time_period']}.",
            f"Cultural grounding: {bible['cultural_grounding']}.",
            f"Language and register: {bible['language_and_register']}.",
            f"Visual rules: {bible['visual_rules']}.",
            f"Avoid stereotypes and unsupported cultural assumptions: {bible['avoid_stereotypes_notes']}.",
        ])
    if time_of_day:
        pieces.append(f"Time of day and lighting: {time_of_day}.")
    if visual_style:
        pieces.append(f"Series visual language: {visual_style}.")
    pieces.append(
        "Maintain the same face, age, hairstyle, skin tone, body proportions and wardrobe "
        "for every recurring character; no morphing, duplicate people, subtitles, logos or text."
    )
    prompt = " ".join(pieces)
    if len(prompt) > 12000:
        raise ValueError(f"Scene {number}: assembled visual prompt exceeds 12000 characters.")
    return prompt


def workflow_clip_duration(workflow: dict) -> float:
    """Read the actual clip length configured in the ComfyUI graph."""
    latent_nodes = [
        node for node in workflow.values()
        if isinstance(node, dict) and node.get("class_type") == "EmptyHunyuanLatentVideo"
    ]
    video_nodes = [
        node for node in workflow.values()
        if isinstance(node, dict) and node.get("class_type") == "CreateVideo"
    ]
    if len(latent_nodes) != 1 or len(video_nodes) != 1:
        raise ValueError(
            "The current production workflow must contain exactly one "
            "EmptyHunyuanLatentVideo node and one CreateVideo node."
        )
    try:
        frames = int(latent_nodes[0]["inputs"]["length"])
        fps = float(video_nodes[0]["inputs"]["fps"])
    except (KeyError, TypeError, ValueError) as exc:
        raise ValueError("The video workflow has no valid frame-count/FPS settings.") from exc
    if frames < 2 or fps <= 0:
        raise ValueError("The video workflow frame count and FPS must be positive.")
    return frames / fps


def build_plan(script: dict, episode_id: str, workflow: dict, character_bible: dict, target_seconds: float = 600.0, tolerance: float = 1.0, production_profile: dict | None = None) -> list[dict]:
    import uuid
    try:
        uuid.UUID(episode_id)
    except (ValueError, TypeError, AttributeError) as exc:
        raise ValueError("episode_id must identify an existing episode row.") from exc
    if not isinstance(script, dict) or not isinstance(script.get("scenes"), list) or not script["scenes"]:
        raise ValueError("Approved episode script must contain a non-empty scenes array.")
    if not isinstance(character_bible, dict) or not isinstance(character_bible.get("characters"), dict):
        raise ValueError("Character bible must contain a characters object.")
    if not isinstance(workflow, dict):
        raise ValueError("ComfyUI API workflow must be a JSON object.")
    clip_seconds = workflow_clip_duration(workflow)
    if abs(float(target_seconds) - 600.0) > 0.001:
        raise ValueError("Every Movie Studio episode must target exactly 600 seconds (10 minutes).")
    if tolerance < 0:
        raise ValueError("Duration tolerance cannot be negative.")
    production_bible = validate_production_bible(script.get("production_bible"))
    profile = production_profile if production_profile is not None else script.get("production_profile", {})
    if not isinstance(profile, dict):
        raise ValueError("production_profile must be a JSON object.")
    profile = {
        "country": production_bible["setting_country"],
        "language": str(profile.get("language") or "English").strip(),
        "locale": str(profile.get("locale") or "").strip(),
        "accent": str(profile.get("accent") or "").strip(),
        "subtitle_language": str(profile.get("subtitle_language") or profile.get("language") or "English").strip(),
        "visual_style": str(profile.get("visual_style") or "").strip(),
    }
    for key, value in profile.items():
        if len(value) > 120:
            raise ValueError(f"production_profile.{key} must be 120 characters or fewer.")
    language_key = profile["language"].strip().lower()
    voice_families = {
        "english": {"a", "b"}, "spanish": {"e"}, "french": {"f"},
        "hindi": {"h"}, "italian": {"i"}, "japanese": {"j"},
        "mandarin": {"z"}, "chinese": {"z"}, "portuguese": {"p"},
    }
    naija_language_prefixes = {
        "hausa": "hau", "hau": "hau",
        "igbo": "ig", "ibo": "ig", "ig": "ig",
        "yoruba": "yor", "yor": "yor",
        "nigerian pidgin": "pcm", "pidgin": "pcm", "pcm": "pcm",
    }

    def resolve_naija_language_prefix(value: str) -> str | None:
        normalized = " ".join(value.lower().replace("_", " ").split())
        # Accept regional/accent labels such as "Yoruba (Lagos)" and
        # "Igbo - Onitsha" without treating unrelated languages as aliases.
        for language_name, prefix in sorted(naija_language_prefixes.items(), key=lambda item: -len(item[0])):
            if normalized == language_name or normalized.startswith(language_name + " ") or normalized.startswith(language_name + " (") or normalized.startswith(language_name + " -"):
                return prefix
        if normalized.startswith("pidgin english") or normalized.startswith("nigerian pidgin"):
            return "pcm"
        return None
    seen = set()
    jobs = []
    total_duration = 0.0
    for scene in script["scenes"]:
        if not isinstance(scene, dict):
            raise ValueError("Each scene must be a JSON object.")
        number = scene.get("scene_number")
        if isinstance(number, bool) or not isinstance(number, int) or number < 1:
            raise ValueError("Every scene_number must be a positive integer.")
        if number in seen:
            raise ValueError(f"Duplicate scene number {number}; refusing to skip or overwrite scenes.")
        seen.add(number)
        duration = scene.get("duration_seconds")
        if isinstance(duration, bool) or not isinstance(duration, (int, float)) or not 1 <= duration <= 30:
            raise ValueError(f"Scene {number}: duration_seconds must be between 1 and 30.")
        if abs(float(duration) - clip_seconds) > 0.05:
            raise ValueError(
                f"Scene {number}: requested {float(duration):.3f}s but the installed "
                f"video workflow renders {clip_seconds:.3f}s per shot. Set the scene "
                f"duration to {clip_seconds:.3f}s or use a separately tested variable-length workflow."
            )
        total_duration += float(duration)
        dialogue = scene.get("dialogue")
        if not isinstance(dialogue, list) or not dialogue:
            raise ValueError(f"Scene {number}: approved dialogue is required.")
        speakers = set()
        for line in dialogue:
            if not isinstance(line, dict) or not str(line.get("speaker") or "").strip():
                raise ValueError(f"Scene {number}: every dialogue line needs a named speaker.")
            speakers.add(str(line["speaker"]).strip())
        # A scene may contain a real conversation. Each speaker keeps the
        # stable voice assigned in the character bible; do not force every
        # line to use the first speaker's voice.
        prompt = scene_prompt(scene, character_bible, profile, production_bible)
        listed_characters = set(scene.get("characters", []))
        if not speakers.issubset(listed_characters):
            missing = sorted(speakers - listed_characters)
            raise ValueError(f"Scene {number}: speaking characters must be listed in characters: {missing}.")
        normalized_dialogue = []
        for line in dialogue:
            item = dict(line)
            speaker = str(item["speaker"]).strip()
            speaker_profile = character_bible["characters"].get(speaker)
            if not isinstance(speaker_profile, dict):
                raise ValueError(f"Speaker {speaker!r} has no approved character-bible entry.")
            stable_voice = str(speaker_profile.get("voice") or "").strip()
            is_kokoro_voice = bool(QUEUE.VOICE_RE.fullmatch(stable_voice))
            is_naija_voice = bool(QUEUE.NAIJA_VOICE_RE.fullmatch(stable_voice))
            if not (is_kokoro_voice or is_naija_voice):
                raise ValueError(f"Character {speaker!r} needs a stable supported Kokoro or 9jaLingo voice ID in the character bible.")
            # Multilingual casts use a per-character spoken_language. Older
            # screenplays safely fall back to the episode's primary language.
            speaker_language = str(speaker_profile.get("spoken_language") or profile["language"]).strip()
            speaker_language_key = speaker_language.lower()
            speaker_language_family = next(
                (prefixes for name, prefixes in voice_families.items() if name in speaker_language_key),
                None,
            )
            speaker_naija_prefix = resolve_naija_language_prefix(speaker_language_key)
            if speaker_language_family is None and speaker_naija_prefix is None:
                raise ValueError(
                    f"No installed local voice family for character {speaker!r}'s spoken language "
                    f"{speaker_language!r}. Available offline languages: English, Spanish, French, Hindi, "
                    "Italian, Japanese, Mandarin Chinese, Brazilian Portuguese, Hausa, Igbo, Yoruba and Nigerian Pidgin."
                )
            if is_kokoro_voice and (speaker_language_family is None or stable_voice[0] not in speaker_language_family):
                raise ValueError(
                    f"Character {speaker!r} voice {stable_voice!r} does not match their "
                    f"{speaker_language} spoken language."
                )
            if is_naija_voice:
                voice_prefix = stable_voice.split(":", 2)[1].lower()
                if speaker_naija_prefix is None or voice_prefix != speaker_naija_prefix:
                    raise ValueError(
                        f"Character {speaker!r} voice {stable_voice!r} does not match their "
                        f"{speaker_language} spoken language."
                    )
            supplied_voice = str(item.get("voice") or "").strip()
            if supplied_voice and supplied_voice != stable_voice:
                raise ValueError(
                    f"Scene {number}: {speaker!r} uses {supplied_voice}, but the character bible locks "
                    f"this character to {stable_voice}."
                )
            item["voice"] = stable_voice
            normalized_dialogue.append(item)
        payload = QUEUE.build_payload(
            episode_id, number, prompt,
            str(scene.get("negative_prompt") or QUEUE.DEFAULT_NEGATIVE_PROMPT),
            workflow, normalized_dialogue, float(duration),
        )
        payload["production_profile"] = profile.copy()
        payload["production_bible"] = production_bible.copy()
        # Persist the approved identity anchors beside the prompt so reviewers
        # and future image-conditioned workflows can audit the exact bible data.
        payload["character_identity_locks"] = {
            name: {
                key: str(character_bible["characters"][name].get(key) or "").strip()
                for key in ("appearance", *CHARACTER_IDENTITY_FIELDS, "distinctive_features", "footwear", "accessories", "wardrobe")
                if str(character_bible["characters"][name].get(key) or "").strip()
            }
            for name in scene["characters"]
        }
        jobs.append(payload)
    expected = list(range(1, len(jobs) + 1))
    actual = sorted(seen)
    if actual != expected:
        raise ValueError(f"Scene numbers must be contiguous from 1; received {actual}.")
    if len(script["scenes"]) != 111:
        raise ValueError(
            f"An episode must contain exactly 111 generated scenes for the current "
            f"production pipeline; received {len(script['scenes'])}. "
            "Refusing to queue an incomplete episode."
        )
    if abs(total_duration - target_seconds) > tolerance:
        raise ValueError(
            f"Episode plan totals {total_duration:.2f}s; expected {target_seconds:.2f}s "
            f"within ±{tolerance:.2f}s. Refusing to queue an incomplete episode."
        )
    return sorted(jobs, key=lambda job: job["scene_number"])


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--episode-id", required=True)
    parser.add_argument("--script", required=True, type=Path)
    parser.add_argument("--character-bible", required=True, type=Path)
    parser.add_argument("--production-profile", type=Path, help="Optional JSON file with country, language, locale, accent and subtitle_language.")
    parser.add_argument("--workflow", type=Path, default=HERE / "wan21-t2v-1.3b-api.json")
    parser.add_argument("--output-dir", required=True, type=Path)
    parser.add_argument("--target-seconds", type=float, default=600.0)
    parser.add_argument("--tolerance-seconds", type=float, default=1.0)
    args = parser.parse_args()
    jobs = build_plan(
        load_json(args.script), args.episode_id,
        load_json(args.workflow), load_json(args.character_bible),
        target_seconds=args.target_seconds, tolerance=args.tolerance_seconds,
        production_profile=load_json(args.production_profile) if args.production_profile else None,
    )
    args.output_dir.mkdir(parents=True, exist_ok=True)
    for job in jobs:
        target = args.output_dir / f"scene-{job['scene_number']:03d}.job.json"
        if target.exists():
            raise FileExistsError(f"{target} already exists; refusing to overwrite a prior plan.")
        target.write_text(json.dumps(job, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"planned_scenes": len(jobs), "output_dir": str(args.output_dir)}, indent=2))


if __name__ == "__main__":
    main()
