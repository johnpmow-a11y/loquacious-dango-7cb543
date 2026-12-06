import importlib.util
import json
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).with_name("generate-dialogue-audio.py")
SPEC = importlib.util.spec_from_file_location("aam_dialogue_audio", SCRIPT)
module = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(module)


class DialogueInputTests(unittest.TestCase):
    def test_loads_character_dialogue_and_scene_id(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "dialogue.json"
            path.write_text(json.dumps({
                "scene_id": "ep106-sc01",
                "dialogue": [
                    {"speaker": "Stanley", "text": "We must continue.", "voice": "am_adam"},
                    {"speaker": "Amara", "text": "I am here.", "voice": "af_heart", "speed": 0.95},
                ],
            }), encoding="utf-8")
            scene_id, rows = module.load_dialogue(path)
            self.assertEqual(scene_id, "ep106-sc01")
            self.assertEqual(len(rows), 2)
            self.assertEqual(rows[1]["speed"], 0.95)

    def test_rejects_missing_voice_id(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "dialogue.json"
            path.write_text(json.dumps({
                "dialogue": [{"speaker": "Unknown Character", "text": "Hello."}]
            }), encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "explicit Kokoro voice ID"):
                module.load_dialogue(path)

    def test_assigns_stable_default_voice_to_recurring_character(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "dialogue.json"
            path.write_text(json.dumps({
                "dialogue": [{"speaker": "Stanley", "text": "We keep moving."}]
            }), encoding="utf-8")
            _, rows = module.load_dialogue(path)
            self.assertEqual(rows[0]["voice"], "am_michael")

    def test_rejects_invalid_speed(self):
        with tempfile.TemporaryDirectory() as temp:
            path = Path(temp) / "dialogue.json"
            path.write_text(json.dumps({
                "dialogue": [{
                    "speaker": "Stanley", "text": "Hello.",
                    "voice": "am_adam", "speed": 2.0
                }]
            }), encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "between 0.5 and 1.5"):
                module.load_dialogue(path)


if __name__ == "__main__":
    unittest.main()
