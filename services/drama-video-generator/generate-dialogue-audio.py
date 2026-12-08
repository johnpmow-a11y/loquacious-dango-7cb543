#!/usr/bin/env python3
"""Generate offline character dialogue WAV files with the local Kokoro-82M model.

Input JSON:
{
  "scene_id": "episode-106-scene-001",
  "dialogue": [
    {"speaker": "Stanley", "text": "We have to keep going.", "voice": "am_adam"},
    {"speaker": "Amara", "text": "I know. I am with you.", "voice": "af_heart"}
  ]
}

Voice IDs are Kokoro presets. American voices use the 'a' pipeline; British voices
use the 'b' pipeline. This creates dialogue audio and timing metadata; it does not
create video or perform lip-sync.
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
        if not VOICE_PATTERN.fullmatch(voice):
            raise ValueError(
                f"Dialogue item {index} has no explicit Kokoro voice ID or stable character voice mapping for {speaker!r}. "
                "Add a Kokoro voice ID (for example am_michael, af_heart, bm_george, or bf_emma)."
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



def generate(input_path: Path, output_dir: Path, pause_ms: int = 300) -> Path:
    if isinstance(pause_ms, bool) or not isinstance(pause_ms, int) or not 0 <= pause_ms <= 3000:
        raise ValueError("pause_ms must be an integer between 0 and 3000.")
    import numpy as np
    import soundfile as sf
    from kokoro import KPipeline

    scene_id, dialogue = load_dialogue(input_path)
    output_dir.mkdir(parents=True, exist_ok=True)
    pipelines: dict[str, Any] = {}
    audio_segments = []
    timeline = []
    cursor = 0.0
    pause = np.zeros(int(SAMPLE_RATE * pause_ms / 1000), dtype=np.float32)

    for index, row in enumerate(dialogue, start=1):
        voice = row["voice"]
        language = voice[0]
        if language not in pipelines:
            pipelines[language] = KPipeline(lang_code=language)
        pipeline = pipelines[language]
        generated = []
        for _, _, audio in pipeline(row["text"].strip(), voice=voice, speed=row["speed"]):
            if audio is not None and len(audio):
                generated.append(np.asarray(audio, dtype=np.float32).reshape(-1))
        if not generated:
            raise RuntimeError(f"Kokoro returned no audio for dialogue item {index}.")
        speech = np.concatenate(generated)
        start = cursor
        end = start + len(speech) / SAMPLE_RATE
        filename = f"line-{index:03d}-{re.sub(r'[^a-z0-9]+', '-', row['speaker'].lower()).strip('-') or 'speaker'}.wav"
        sf.write(output_dir / filename, speech, SAMPLE_RATE, subtype="PCM_16")
        audio_segments.append(speech)
        timeline.append({
            "line": index,
            "speaker": row["speaker"],
            "voice": voice,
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
        "engine": "Kokoro-82M",
        "sample_rate_hz": SAMPLE_RATE,
        "duration_seconds": round(len(scene_audio) / SAMPLE_RATE, 3),
        "dialogue": timeline,
        "limitations": [
            "This is offline speech synthesis, not voice cloning.",
            "Voice presets are not Nigerian-accent-specific.",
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
