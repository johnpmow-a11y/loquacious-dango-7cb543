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

### Current integration in the All Ads Manager branch

The optional 9jaLingo path is now implemented in the Movie Studio worker; it is **not live-GPU-validated yet**.

1. Kokoro remains the existing global-language backend.
2. `generate-dialogue-audio.py` accepts stable `naija:hau:<speaker>`, `naija:ig:<speaker>`, `naija:yor:<speaker>`, and `naija:pcm:<speaker>` IDs alongside Kokoro presets. It reads speaker language/gender metadata from `speaker_global_tokens.json`; upstream `list_speakers()` returns IDs only, not metadata objects.
3. The screenplay generator now requests stable `voice` fields on character profiles and dialogue lines. The Admin Studio validator accepts mixed Kokoro/9jaLingo language families for code-switched scenes.
4. Dialogue is split into short sentence-level chunks, synthesized, resampled to the scene audio rate, and reassembled with measured timing and subtitle tracks.
5. The worker starts TTS in a separate process, unloads ComfyUI models before Nigerian-language synthesis, checks for at least 10 GiB free VRAM, and then returns to video rendering after the TTS process exits.
6. `setup-naija-tts.py` reuses complete user-provided Kaggle assets when present; otherwise it creates an isolated virtual environment, installs the documented SparkVox/Spark-TTS dependencies, downloads the model only when required files are missing, and checks free disk space first. It adapts BF16/FP16 to the available CUDA GPU and applies the PyTorch 2.6+ checkpoint-loading compatibility patch.
7. Required 9jaLingo/Spark-TTS credits are recorded in `docs/THIRD_PARTY_NOTICES.md` and exposed through the quiet `Open-source attributions` link at `/third-party-notices.html`; normal customer generation screens do not expose provider controls.
8. The Kaggle notebook now contains an optional Igbo speech smoke test behind `ENABLE_GPU_SETUP_AND_SMOKE_TESTS`. Both GPU setup and the production queue worker remain disabled by default. The worker refuses to start until ComfyUI, Wan model files and the offline dialogue environment pass preflight checks.
9. Native-speaker pronunciation review and an actual Kaggle GPU run are still required before calling Nigerian-language speech production-ready. The smoke test has not been run in this inspection; no GPU session or paid generation was started.

## Other candidates and licensing cautions

- [WazobiaVoice](https://huggingface.co/Axiveri/WazobiaVoice) supports Yoruba, Hausa, Igbo, Nigerian Pidgin, and Nigerian English with 13 personas. Its model weights are under a custom research license; commercial SaaS use requires a separate commercial license from the author. Do not use commercially until that license is obtained. Its model card also warns that Yoruba tonal accuracy is weaker than its other supported languages.
- [Dynamic Accent Pro](https://huggingface.co/Modularcomputing/dynamic-accent-pro-v1.1) supports code-switching across English, Pidgin, Igbo, Yoruba, and Hausa. The published release is described as research/experimental and uses CC-BY-SA-4.0 weights/voice prompts. Review share-alike and production-stability implications before adoption.
- [Naija Speech API](https://asr.naijallm.com/) offers TTS and translation for Nigerian languages, but the published service states free use is non-commercial and commercial use requires contacting the provider. It is not a default production dependency for this paid app without a commercial agreement.
- Meta MMS-TTS checkpoints are listed as non-commercial in the model cards reviewed; do not use them in the paid All Ads Manager product without an appropriate commercial license.

## Decision

9jaLingo Spark TTS is integrated as an optional local backend for the four requested Nigerian language families based on its published MIT/Apache licensing and speaker coverage. It is **code-integrated but not production-validated** until the gated Kaggle smoke test, sentence-level audio checks, and native-speaker review pass. It does not replace Kokoro for other global languages and does not prove spoken-voice support for every language worldwide.
