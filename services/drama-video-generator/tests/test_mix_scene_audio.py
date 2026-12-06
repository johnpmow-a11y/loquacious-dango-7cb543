"""Tests for the scene audio layer manifest validation."""
import importlib.util
from pathlib import Path
import tempfile
import unittest

MODULE_PATH = Path(__file__).resolve().parents[1] / "mix-scene-audio.py"
SPEC = importlib.util.spec_from_file_location("mix_scene_audio", MODULE_PATH)
module = importlib.util.module_from_spec(SPEC)
assert SPEC and SPEC.loader
SPEC.loader.exec_module(module)


class AudioLayerManifestTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.asset = self.root / "room-tone.wav"
        self.asset.write_bytes(b"placeholder")

    def write_manifest(self, layer):
        path = self.root / "layers.json"
        import json
        path.write_text(json.dumps({"layers": [layer]}), encoding="utf-8")
        return path

    def test_accepts_ambience_layer(self):
        manifest = self.write_manifest({
            "file": str(self.asset), "kind": "ambience",
            "start_seconds": 0, "volume": 0.2, "loop": True
        })
        rows = module.load_layers(manifest, 60)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["kind"], "ambience")

    def test_rejects_music_above_mix_ceiling(self):
        manifest = self.write_manifest({
            "file": str(self.asset), "kind": "music", "volume": 0.8
        })
        with self.assertRaises(ValueError):
            module.load_layers(manifest, 60)

    def test_rejects_non_boolean_loop_value(self):
        manifest = self.write_manifest({
            "file": str(self.asset), "kind": "ambience", "loop": "false"
        })
        with self.assertRaises(ValueError):
            module.load_layers(manifest, 60)

    def test_rejects_looping_sound_effect(self):
        manifest = self.write_manifest({
            "file": str(self.asset), "kind": "sfx", "volume": 0.8, "loop": True
        })
        with self.assertRaises(ValueError):
            module.load_layers(manifest, 60)

    def test_rejects_layer_start_outside_shot(self):
        manifest = self.write_manifest({
            "file": str(self.asset), "kind": "sfx",
            "start_seconds": 60, "volume": 0.8, "loop": False
        })
        with self.assertRaises(ValueError):
            module.load_layers(manifest, 60)

    def test_rejects_missing_audio_asset(self):
        manifest = self.write_manifest({
            "file": str(self.root / "missing.wav"), "kind": "ambience"
        })
        with self.assertRaises(FileNotFoundError):
            module.load_layers(manifest, 60)


if __name__ == "__main__":
    unittest.main()
