#!/usr/bin/env python3
import importlib.util
import tempfile
import json
import unittest
from pathlib import Path

MODULE_PATH = Path(__file__).with_name("generate-dialogue-audio.py")
SPEC = importlib.util.spec_from_file_location("generate_dialogue_audio", MODULE_PATH)
MODULE = importlib.util.module_from_spec(SPEC)
assert SPEC and SPEC.loader
SPEC.loader.exec_module(MODULE)


class DialoguePauseValidationTests(unittest.TestCase):
    def test_rejects_negative_pause_before_loading_tts_dependencies(self):
        with self.assertRaisesRegex(ValueError, "integer between 0 and 3000"):
            MODULE.generate(Path("missing.json"), Path("output"), -1)

    def test_rejects_pause_over_three_seconds(self):
        with self.assertRaisesRegex(ValueError, "integer between 0 and 3000"):
            MODULE.generate(Path("missing.json"), Path("output"), 3001)

    def test_rejects_non_integer_and_boolean_pause_values(self):
        for value in (1.5, True, "300"):
            with self.subTest(value=value), self.assertRaisesRegex(ValueError, "integer between 0 and 3000"):
                MODULE.generate(Path("missing.json"), Path("output"), value)

    def test_kokoro_voice_remains_supported(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "dialogue.json"
            path.write_text(json.dumps({
                "scene_id": "scene-1",
                "dialogue": [{"speaker": "Amara", "text": "I understand.", "voice": "af_heart"}],
            }), encoding="utf-8")
            _, rows = MODULE.load_dialogue(path)
            self.assertEqual(rows[0]["voice"], "af_heart")

    def test_nigerian_language_voice_ids_are_supported(self):
        cases = [
            "naija:hau:hau_f_915",
            "naija:hau:hau_m_954",
            "naija:ig:IECT1F11",
            "naija:yor:YBUT2M21",
            "naija:pcm:PP1F3",
        ]
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "dialogue.json"
            for voice in cases:
                path.write_text(json.dumps({
                    "scene_id": "scene-2",
                    "dialogue": [{"speaker": "Speaker", "text": "Ndewo.", "voice": voice}],
                }), encoding="utf-8")
                _, rows = MODULE.load_dialogue(path)
                self.assertEqual(rows[0]["voice"], voice)

    def test_unsupported_naija_language_is_rejected(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "dialogue.json"
            path.write_text(json.dumps({
                "scene_id": "scene-3",
                "dialogue": [{"speaker": "Speaker", "text": "Hello.", "voice": "naija:sw:unknown"}],
            }), encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "supported Kokoro or 9jaLingo"):
                MODULE.load_dialogue(path)

    def test_long_nigerian_dialogue_is_chunked_without_dropping_words(self):
        text = " ".join(f"word{i}" for i in range(61))
        chunks = MODULE.split_naija_text(text, max_words=24)
        self.assertEqual(" ".join(chunks), text)
        self.assertTrue(all(len(chunk.split()) <= 24 for chunk in chunks))


    def test_naija_speaker_catalog_reads_language_metadata(self):
        with tempfile.TemporaryDirectory() as folder:
            model_dir = Path(folder)
            (model_dir / "speaker_global_tokens.json").write_text(json.dumps({
                "IECT1F11": {"language": "ig", "gender": "female"},
                "YBUT2M21": {"language": "yor", "gender": "male"},
            }), encoding="utf-8")
            catalog = MODULE.load_naija_speaker_catalog(model_dir)
            self.assertEqual(catalog["IECT1F11"]["language"], "ig")
            self.assertEqual(catalog["YBUT2M21"]["gender"], "male")


if __name__ == "__main__":
    unittest.main()
