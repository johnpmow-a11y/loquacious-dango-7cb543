# Nigerian-Language Dialogue TTS Evaluation

**Checked:** 8 December 2026  
**Purpose:** Find a license-compatible local voice engine for Hausa, Igbo, Yoruba, and Nigerian Pidgin in the existing All Ads Manager Movie Studio.

## Existing production path

The current scene worker invokes `generate-dialogue-audio.py`, which uses Kokoro-82M. The accepted Kokoro voice families cover English, Spanish, French, Hindi, Italian, Japanese, Brazilian Portuguese, and Mandarin Chinese. The screenplay validator now accepts Kokoro presets and optional 9jaLingo voice IDs. The 9jaLingo path is integrated in code but has not yet been verified in a live Kaggle GPU session.

## Strong local candidate: 9jaLingo Spark TTS

- Project: https://github.com/9jaLingo/9jalingo-Spark-tts
- Model weights: https://huggingface.co/9jaLingo/9jaLingo-TTS-African-ckpt-25k
- Supported languages: Hausa (`hau`), Igbo (`ig`), Yoruba (`yor`), and Nigerian Pidgin (`pcm`).
- Speaker cache: 325 speaker identities. This Movie Studio integration uses preset speaker IDs from the cache; it does not enable voice cloning.
- Repository license: MIT with required attribution.
- Model weights: Apache 2.0 according to the project README.
- Inference requires SparkVox and the Spark-TTS architecture; both upstream code repositories also state Apache 2.0.
- Hardware guidance: approximately 10 GB VRAM for comfortable inference; CPU inference is described as very slow.
- Model maturity: the project describes itself as a research/community release, trained for 25,000 LLM steps, without formal benchmark evaluation.
- Long text limitation: dialogue longer than about 30 words may truncate; split dialogue into short sentence-level chunks and reassemble using measured audio timing.

### Recommended integration approach (not yet enabled)

1. Keep Kokoro as the existing global-language backend.
2. Add 9jaLingo as an optional local backend for `hau`, `ig`, `yor`, and `pcm`.
3. Use a stable speaker ID in each character profile so the same character retains the same voice across episodes.
4. Chunk long dialogue by sentence, synthesize each chunk, and preserve order and pauses when building the scene WAV.
5. Add native-speaker pronunciation review and automated truncation/audio-duration checks before marking dialogue ready.
6. Run TTS as a separate process before video rendering so its GPU memory can be released before ComfyUI loads the video model. Verify the actual Kaggle GPU has enough free VRAM; do not assume the 10 GB estimate and Wan model can coexist.
7. Add attribution notices required by the model's license to the repository and product documentation.

## Other candidates and licensing cautions

- [WazobiaVoice](https://huggingface.co/Axiveri/WazobiaVoice) supports Yoruba, Hausa, Igbo, Nigerian Pidgin, and Nigerian English with 13 personas. Its model weights are under a custom research license; commercial SaaS use requires a separate commercial license from the author. Do not use commercially until that license is obtained. Its model card also warns that Yoruba tonal accuracy is weaker than its other supported languages.
- [Dynamic Accent Pro](https://huggingface.co/Modularcomputing/dynamic-accent-pro-v1.1) supports code-switching across English, Pidgin, Igbo, Yoruba, and Hausa. The published release is described as research/experimental and uses CC-BY-SA-4.0 weights/voice prompts. Review share-alike and production-stability implications before adoption.
- [Naija Speech API](https://asr.naijallm.com/) offers TTS and translation for Nigerian languages, but the published service states free use is non-commercial and commercial use requires contacting the provider. It is not a default production dependency for this paid app without a commercial agreement.
- Meta MMS-TTS checkpoints are listed as non-commercial in the model cards reviewed; do not use them in the paid All Ads Manager product without an appropriate commercial license.

## Decision

9jaLingo Spark TTS is the most promising no-provider-credit candidate for the four requested Nigerian language families based on its published MIT/Apache licensing and speaker coverage. It is **not yet integrated or production-validated**. Add it only after a controlled GPU smoke test, sentence-level audio checks, and native-speaker review. This does not replace Kokoro for other global languages and does not prove support for every language worldwide.
