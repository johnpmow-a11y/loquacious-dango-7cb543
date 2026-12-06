#!/usr/bin/env python3
"""Pre-download Kokoro-82M weights and the recurring-character voice presets."""
from __future__ import annotations

import gc

from kokoro import KPipeline

VOICE_GROUPS = {
    "a": ["am_michael", "am_fenrir", "am_puck", "am_onyx", "am_liam",
          "am_echo", "am_eric", "af_heart", "af_bella", "af_nicole",
          "af_sarah", "af_kore", "af_aoede", "af_nova"],
    "b": ["bm_george", "bm_lewis", "bm_daniel", "bm_fable",
          "bf_emma", "bf_isabella", "bf_alice", "bf_lily"],
}


def main() -> None:
    for language, voices in VOICE_GROUPS.items():
        print(f"Preparing Kokoro {language!r} speech model and {len(voices)} voice presets...")
        pipeline = KPipeline(lang_code=language, device="cpu")
        for voice in voices:
            pipeline.load_voice(voice)
            print(f"  ready: {voice}")
        del pipeline
        gc.collect()
    print("Kokoro model and voice presets are cached locally. No speech API is used.")


if __name__ == "__main__":
    main()
