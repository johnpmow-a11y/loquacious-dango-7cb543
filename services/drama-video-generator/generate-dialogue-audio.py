#!/usr/bin/env python3
"""Generate offline dialogue WAV files with Kokoro-82M and optional 9jaLingo Spark TTS.

Input JSON:
{
  "scene_id": "episode-106-scene-001",
  "dialogue": [
    {"speaker": "Stanley", "text": "We have to keep going.", "voice": "am_adam"},
    {"speaker": "Amara", "text": "I know. I am with you.", "voice": "af_heart"}
  ]
}

Voice IDs use Kokoro presets or naija:<language>:<speaker_id> for 9jaLingo. Nigerian
language model files must be installed locally. This creates dialogue audio and timing
metadata; it does not create video or perform lip-sync.
"""
from __future__ import annotations

import argparse
import json
import re
from pathlib import Path
from typing import Any

SAMPLE_RATE = 24000
# Kokoro preset families: American/British English, Spanish, French, Hindi, Italian, Japanese, Brazilian Portuguese, Mandarin Chinese.
VOICE_PATTERN = re.compile(r"^[abefhijpz][fm]_[a-z]+$")
NAIJA_VOICE_PATTERN = re.compile(r"^naija:(hau|ig|yor|pcm):([A-Za-z0-9_-]+)$", re.I)
NAIJA_LANGUAGE_ALIASES = {"hau": {"hau", "hausa"}, "ig": {"ig", "igbo", "ibo"}, "yor": {"yor", "yo", "yoruba"}, "pcm": {"pcm", "pidgin", "nigerian pidgin"}}
# Stable preset casting for recurring characters. These are preset voices, not clones.
DEFAULT_VOICES = {
    "stanley": "am_michael",
    "michael": "bm_george",
    "amara": "af_heart",
    "emeka": "am_fenrir",
    "peter": "bm_lewis",
    "mr adeyemi": "bm_daniel",
    "daniel": "am_puck",
    "lillian nwosu": "bf_emma",
}


def load_dialogue(path: Path) -> tuple[str, list[dict[str, Any]]]:
    data = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(data, dict) or not isinstance(data.get("dialogue"), list):
        raise ValueError("Input must be a JSON object with a dialogue array.")
    scene_id = str(data.get("scene_id") or path.stem)
    rows = data["dialogue"]
    if not rows:
        raise ValueError("Dialogue array is empty.")
    for index, row in enumerate(rows):
        if not isinstance(row, dict):
            raise ValueError(f"Dialogue item {index} must be an object.")
        if not str(row.get("speaker") or "").strip():
            raise ValueError(f"Dialogue item {index} has no speaker.")
        if not str(row.get("text") or "").strip():
            raise ValueError(f"Dialogue item {index} has no text.")
        speaker = str(row["speaker"]).strip()
        voice = str(row.get("voice") or DEFAULT_VOICES.get(speaker.lower()) or "").strip()
        if not (VOICE_PATTERN.fullmatch(voice) or NAIJA_VOICE_PATTERN.fullmatch(voice)):
            raise ValueError(
                f"Dialogue item {index} has no supported Kokoro or 9jaLingo voice ID for {speaker!r}. "
                "Use a Kokoro preset (for example am_michael or af_heart) or naija:hau|ig|yor|pcm:<speaker_id>."
            )
        row["voice"] = voice
        try:
            speed = float(row.get("speed", 1.0))
        except (TypeError, ValueError) as exc:
            raise ValueError(f"Dialogue item {index} has an invalid speed.") from exc
        if not 0.5 <= speed <= 1.5:
            raise ValueError(f"Dialogue item {index} speed must be between 0.5 and 1.5.")
        row["speed"] = speed
    return scene_id, rows




def srt_timestamp(seconds: float) -> str:
    milliseconds = max(0, round(float(seconds) * 1000))
    hours, remainder = divmod(milliseconds, 3_600_000)
    minutes, remainder = divmod(remainder, 60_000)
    whole_seconds, millis = divmod(remainder, 1000)
    return f"{hours:02d}:{minutes:02d}:{whole_seconds:02d},{millis:03d}"


def build_srt(timeline: list[dict[str, Any]]) -> str:
    """Build timed captions from actual synthesized speech timings.

    subtitle_text may contain an approved translation. Without it, the spoken
    dialogue is captioned verbatim; this function does not pretend to translate.
    """
    cues = []
    for index, line in enumerate(timeline, start=1):
        text = str(line.get("subtitle_text") or line.get("text") or "").strip()
        if not text:
            continue
        start = float(line["start_seconds"])
        end = float(line["end_seconds"])
        if end <= start:
            raise ValueError(f"Subtitle cue {index} has an invalid time range.")
        cues.append(
            f"{index}\n{srt_timestamp(start)} --> {srt_timestamp(end)}\n{text}"
        )
    return "\n\n".join(cues) + ("\n" if cues else "")



def split_naija_text(text: str, max_words: int = 24) -> list[str]:
    """Keep long Nigerian-language lines below the model's observed truncation range."""
    sentences = [part.strip() for part in re.split(r"(?<=[.!?])\s+", str(text).strip()) if part.strip()]
    chunks: list[str] = []
    for sentence in sentences:
        words = sentence.split()
        if len(words) <= max_words:
            chunks.append(sentence)
            continue
        for offset in range(0, len(words), max_words):
            chunks.append(" ".join(words[offset:offset + max_words]))
    return chunks or [str(text).strip()]


def load_naija_speaker_catalog(model_dir: Path) -> dict[str, dict[str, Any]]:
    """Read speaker metadata directly; upstream list_speakers() returns IDs only."""
    cache_path = model_dir / "speaker_global_tokens.json"
    try:
        raw = json.loads(cache_path.read_text(encoding="utf-8"))
    except Exception as exc:
        raise RuntimeError(f"Could not read 9jaLingo speaker cache: {exc}") from exc
    if not isinstance(raw, dict):
        raise RuntimeError("9jaLingo speaker_global_tokens.json must contain a speaker-ID object.")
    return {str(speaker_id): info for speaker_id, info in raw.items() if isinstance(info, dict)}


def load_naija_tts():
    import os
    import sys
    repo_dir = Path(os.environ.get("DRAMA_NAIJA_TTS_REPO_DIR", "")).expanduser()
    sparkvox_dir = Path(os.environ.get("DRAMA_NAIJA_SPARKVOX_DIR", "")).expanduser()
    model_dir = Path(os.environ.get("DRAMA_NAIJA_TTS_MODEL_DIR", "")).expanduser()
    if not repo_dir.is_dir() or not (repo_dir / "src" / "inference.py").is_file():
        raise RuntimeError("9jaLingo voice requested, but DRAMA_NAIJA_TTS_REPO_DIR does not contain src/inference.py.")
    sparkvox_tokenizer = sparkvox_dir / "sparkvox" / "tools" / "tokenizer" / "audio_tokenizer" / "bicodec" / "audio_tokenizer.py"
    sparkvox_generator = sparkvox_dir / "sparkvox" / "models" / "codec" / "BiCodec" / "modules" / "generator.py"
    generator_is_patched = sparkvox_generator.is_file() and "weights_only=False" in sparkvox_generator.read_text(encoding="utf-8")
    if not sparkvox_dir.is_dir() or not sparkvox_tokenizer.is_file() or not generator_is_patched:
        raise RuntimeError("9jaLingo voice requested, but SparkVox is missing files or the PyTorch 2.6+ weights_only=False compatibility patch.")
    required_model_files = (
        "speaker_global_tokens.json", "config.yaml", "BiCodec/model.safetensors",
        "LLM/config.json", "LLM/model.safetensors",
        "wav2vec2-large-xlsr-53/config.json", "wav2vec2-large-xlsr-53/pytorch_model.bin",
    )
    missing_model_files = [name for name in required_model_files if not (model_dir / name).is_file()]
    if not model_dir.is_dir() or missing_model_files:
        raise RuntimeError("9jaLingo voice requested, but the model directory is incomplete. Missing: " + ", ".join(missing_model_files))
    sys.path.insert(0, str(repo_dir / "src"))
    sys.path.insert(0, str(sparkvox_dir))
    try:
        import torch
        import librosa  # noqa: F401
        from inference import NaijaLingoTTS
    except Exception as exc:
        raise RuntimeError(f"9jaLingo TTS dependencies are not installed in the worker TTS environment: {exc}") from exc
    requested_device = str(os.environ.get("DRAMA_NAIJA_TTS_DEVICE", "")).strip()
    device = requested_device or ("cuda:0" if torch.cuda.is_available() else "cpu")
    if device.startswith("cuda"):
        if not torch.cuda.is_available():
            raise RuntimeError("9jaLingo was configured for CUDA but no CUDA GPU is available.")
        free_bytes, total_bytes = torch.cuda.mem_get_info()
        minimum_free_bytes = 10 * 1024 ** 3
        if free_bytes < minimum_free_bytes:
            free_gb = free_bytes / (1024 ** 3)
            raise RuntimeError(f"9jaLingo needs about 10 GB of free VRAM after ComfyUI is unloaded; only {free_gb:.1f} GB is free. Set DRAMA_NAIJA_TTS_DEVICE=cpu to force CPU inference.")
    tts = NaijaLingoTTS(model_dir=str(model_dir), sparkvox_dir=str(sparkvox_dir), device=device)
    speakers = load_naija_speaker_catalog(model_dir)
    return tts, speakers


def generate(input_path: Path, output_dir: Path, pause_ms: int = 300) -> Path:
    if isinstance(pause_ms, bool) or not isinstance(pause_ms, int) or not 0 <= pause_ms <= 3000:
        raise ValueError("pause_ms must be an integer between 0 and 3000.")
    import numpy as np
    import soundfile as sf

    scene_id, dialogue = load_dialogue(input_path)
    output_dir.mkdir(parents=True, exist_ok=True)
    kokoro_pipelines: dict[str, Any] = {}
    needs_naija = any(NAIJA_VOICE_PATTERN.fullmatch(str(row.get("voice") or "")) for row in dialogue)
    naija_tts = None
    naija_speakers: dict[str, dict[str, Any]] = {}
    if needs_naija:
        naija_tts, naija_speakers = load_naija_tts()
    audio_segments = []
    timeline = []
    engines: set[str] = set()
    cursor = 0.0
    pause = np.zeros(int(SAMPLE_RATE * pause_ms / 1000), dtype=np.float32)

    for index, row in enumerate(dialogue, start=1):
        voice = row["voice"]
        naija_match = NAIJA_VOICE_PATTERN.fullmatch(voice)
        if naija_match:
            language, speaker_id = naija_match.group(1).lower(), naija_match.group(2)
            speaker_info = naija_speakers.get(speaker_id)
            if not speaker_info:
                raise RuntimeError(f"9jaLingo speaker {speaker_id!r} is not present in speaker_global_tokens.json.")
            actual_language = str(speaker_info.get("language") or "").lower()
            if actual_language not in NAIJA_LANGUAGE_ALIASES[language]:
                raise RuntimeError(
                    f"9jaLingo speaker {speaker_id!r} belongs to {actual_language or 'an unknown language'}, "
                    f"not the requested {language} voice family."
                )
            import librosa
            generated_parts = []
            for chunk in split_naija_text(row["text"]):
                speech16 = np.asarray(
                    naija_tts.speak(chunk, speaker_id=speaker_id, max_new_tokens=1024),
                    dtype=np.float32,
                ).reshape(-1)
                if not speech16.size or float(np.max(np.abs(speech16))) < 1e-6:
                    raise RuntimeError(f"9jaLingo returned empty or silent audio for dialogue item {index}.")
                if abs(float(row["speed"]) - 1.0) > 0.001:
                    speech16 = librosa.effects.time_stretch(speech16, rate=float(row["speed"]))
                generated_parts.append(speech16)
                if len(generated_parts) > 1:
                    generated_parts.append(np.zeros(int(16000 * 0.12), dtype=np.float32))
            speech16 = np.concatenate(generated_parts)
            speech = librosa.resample(speech16, orig_sr=int(getattr(naija_tts, "sample_rate", 16000)), target_sr=SAMPLE_RATE)
            speech = np.asarray(speech, dtype=np.float32).reshape(-1)
            engine_name = "9jaLingo Spark TTS"
        else:
            language = voice[0]
            if language not in kokoro_pipelines:
                try:
                    from kokoro import KPipeline
                except Exception as exc:
                    raise RuntimeError(f"Kokoro is not installed in the selected TTS environment: {exc}") from exc
                kokoro_pipelines[language] = KPipeline(lang_code=language)
            pipeline = kokoro_pipelines[language]
            generated = []
            for _, _, audio in pipeline(row["text"].strip(), voice=voice, speed=row["speed"]):
                if audio is not None and len(audio):
                    generated.append(np.asarray(audio, dtype=np.float32).reshape(-1))
            if not generated:
                raise RuntimeError(f"Kokoro returned no audio for dialogue item {index}.")
            speech = np.concatenate(generated)
            engine_name = "Kokoro-82M"
        if not speech.size:
            raise RuntimeError(f"{engine_name} returned no usable audio for dialogue item {index}.")
        engines.add(engine_name)
        start = cursor
        end = start + len(speech) / SAMPLE_RATE
        filename = f"line-{index:03d}-{re.sub(r'[^a-z0-9]+', '-', row['speaker'].lower()).strip('-') or 'speaker'}.wav"
        sf.write(output_dir / filename, speech, SAMPLE_RATE, subtype="PCM_16")
        audio_segments.append(speech)
        timeline.append({
            "line": index,
            "speaker": row["speaker"],
            "voice": voice,
            "engine": engine_name,
            "text": row["text"],
            "subtitle_text": str(row.get("subtitle_text") or row["text"]),
            "audio_file": filename,
            "start_seconds": round(start, 3),
            "end_seconds": round(end, 3),
        })
        cursor = end
        if index < len(dialogue) and pause_ms:
            audio_segments.append(pause)
            cursor += len(pause) / SAMPLE_RATE

    scene_audio = np.concatenate(audio_segments)
    scene_wav = output_dir / f"{scene_id}.wav"
    sf.write(scene_wav, scene_audio, SAMPLE_RATE, subtype="PCM_16")
    manifest = {
        "scene_id": scene_id,
        "engine": " + ".join(sorted(engines)),
        "sample_rate_hz": SAMPLE_RATE,
        "duration_seconds": round(len(scene_audio) / SAMPLE_RATE, 3),
        "dialogue": timeline,
        "limitations": [
            "This is offline speech synthesis, not voice cloning.",
            "9jaLingo supports Hausa, Igbo, Yoruba and Nigerian Pidgin when its local model and SparkVox dependencies are installed.",
            "Kokoro voice presets are not Nigerian-accent-specific.",
            "Line timings are audio timings, not verified lip-sync timings.",
        ],
    }
    (output_dir / f"{scene_id}.dialogue-timing.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    subtitle_path = output_dir / f"{scene_id}.srt"
    subtitle_path.write_text(build_srt(timeline), encoding="utf-8")
    print(f"Generated dialogue audio: {scene_wav}")
    print(f"Generated subtitle track: {subtitle_path}")
    print(f"Generated timing manifest: {output_dir / f'{scene_id}.dialogue-timing.json'}")
    return scene_wav

def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", required=True, type=Path, help="Dialogue JSON file")
    parser.add_argument("--output-dir", required=True, type=Path)
    parser.add_argument("--pause-ms", type=int, default=300)
    args = parser.parse_args()
    if args.pause_ms < 0 or args.pause_ms > 3000:
        parser.error("--pause-ms must be between 0 and 3000")
    generate(args.input, args.output_dir, args.pause_ms)


if __name__ == "__main__":
    main()
