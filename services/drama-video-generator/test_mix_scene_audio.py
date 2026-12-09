#!/usr/bin/env python3
import importlib.util
import json
import tempfile
import unittest
from pathlib import Path

MODULE_PATH = Path(__file__).with_name("mix-scene-audio.py")
SPEC = importlib.util.spec_from_file_location("mix_scene_audio", MODULE_PATH)
MODULE = importlib.util.module_from_spec(SPEC)
assert SPEC and SPEC.loader
SPEC.loader.exec_module(MODULE)


class AudioLayerValidationTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        (self.root / "layer.wav").write_bytes(b"placeholder")
        self.manifest = self.root / "layers.json"

    def tearDown(self):
        self.temp.cleanup()

    def load(self, layer):
        self.manifest.write_text(json.dumps({"layers": [layer]}), encoding="utf-8")
        return MODULE.load_layers(self.manifest, 10.0)

    def test_rejects_non_finite_start_times(self):
        for value in (float("nan"), float("inf"), float("-inf")):
            with self.subTest(value=value), self.assertRaisesRegex(ValueError, "start time must be finite"):
                self.load({"file": str(self.root / "layer.wav"), "kind": "music", "start_seconds": value})

    def test_rejects_non_finite_volumes(self):
        for value in (float("nan"), float("inf"), float("-inf")):
            with self.subTest(value=value), self.assertRaisesRegex(ValueError, "volume must be between"):
                self.load({"file": str(self.root / "layer.wav"), "kind": "music", "volume": value})

    def test_rejects_more_than_twenty_layers(self):
        self.manifest.write_text(json.dumps({"layers": [
            {"file": str(self.root / "layer.wav"), "kind": "music"} for _ in range(21)
        ]}), encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "more than 20"):
            MODULE.load_layers(self.manifest, 10.0)

    def test_accepts_finite_layer_values(self):
        layers = self.load({
            "file": str(self.root / "layer.wav"), "kind": "music",
            "start_seconds": 1.5, "volume": 0.2, "loop": True
        })
        self.assertEqual(len(layers), 1)
        self.assertEqual(layers[0]["start"], 1.5)
        self.assertEqual(layers[0]["volume"], 0.2)


if __name__ == "__main__":
    unittest.main()
