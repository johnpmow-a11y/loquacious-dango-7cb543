#!/usr/bin/env python3
import importlib.util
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


if __name__ == "__main__":
    unittest.main()
