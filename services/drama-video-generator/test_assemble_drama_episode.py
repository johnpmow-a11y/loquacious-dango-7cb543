#!/usr/bin/env python3
import importlib.util
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

MODULE_PATH = Path(__file__).with_name("assemble-drama-episode.py")
SPEC = importlib.util.spec_from_file_location("assemble_drama_episode", MODULE_PATH)
MODULE = importlib.util.module_from_spec(SPEC)
assert SPEC and SPEC.loader
SPEC.loader.exec_module(MODULE)


class EpisodeManifestTests(unittest.TestCase):
    def test_final_runtime_encode_respects_100_mib_storage_budget(self):
        source = MODULE_PATH.read_text(encoding="utf-8")
        self.assertIn('"-b:v", "1050k"', source)
        self.assertIn('"-maxrate", "1100k"', source)
        self.assertIn('"-b:a", "128k"', source)

    def test_episode_metadata_is_validated_and_normalized(self):
        result = MODULE.validate_episode_metadata({
            "episode_number": 7, "title": "The Turning Point", "release_date": "2026-12-07"
        })
        self.assertEqual(result, (7, "The Turning Point", "2026-12-07"))

    def test_episode_metadata_rejects_missing_number(self):
        with self.assertRaisesRegex(RuntimeError, "episode_number"):
            MODULE.validate_episode_metadata({
                "title": "The Turning Point", "release_date": "2026-12-07"
            })

    def test_episode_metadata_rejects_invalid_release_date(self):
        with self.assertRaisesRegex(RuntimeError, "ISO format"):
            MODULE.validate_episode_metadata({
                "episode_number": 7, "title": "The Turning Point", "release_date": "tomorrow"
            })

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.base = Path(self.temp.name)
        for name in ("one.mp4", "two.mp4"):
            (self.base / name).write_bytes(b"placeholder")

    def tearDown(self):
        self.temp.cleanup()

    def test_accepts_contiguous_ten_minute_episode(self):
        scenes = [
            {"scene": 1, "file": "one.mp4"},
            {"scene": 2, "file": "two.mp4"},
        ]
        with patch.object(MODULE, "probe", side_effect=[(300.0, {}, {}), (300.0, {}, {})]), patch.object(MODULE, "full_decode"):
            paths, duration = MODULE.validate_scene_manifest(scenes, self.base)
        self.assertEqual([p.name for p in paths], ["one.mp4", "two.mp4"])
        self.assertEqual(duration, 600.0)

    def test_rejects_short_episode(self):
        scenes = [{"scene": 1, "file": "one.mp4"}]
        with patch.object(MODULE, "probe", return_value=(598.0, {}, {})), patch.object(MODULE, "full_decode"):
            with self.assertRaisesRegex(RuntimeError, "expected 600"):
                MODULE.validate_scene_manifest(scenes, self.base)

    def test_rejects_scene_number_gap(self):
        scenes = [{"scene": 1, "file": "one.mp4"}, {"scene": 3, "file": "two.mp4"}]
        with patch.object(MODULE, "probe", return_value=(300.0, {}, {})), patch.object(MODULE, "full_decode"):
            with self.assertRaisesRegex(RuntimeError, "contiguously"):
                MODULE.validate_scene_manifest(scenes, self.base)


    def test_rejects_scene_path_outside_manifest_directory(self):
        outside = self.base.parent / "outside-scene.mp4"
        outside.write_bytes(b"placeholder")
        try:
            scenes = [{"scene": 1, "file": "../outside-scene.mp4"}]
            with self.assertRaisesRegex(RuntimeError, "escapes the manifest directory"):
                MODULE.validate_scene_manifest(scenes, self.base)
        finally:
            outside.unlink(missing_ok=True)

    def test_rejects_missing_scene_file(self):
        scenes = [{"scene": 1, "file": "missing.mp4"}]
        with self.assertRaisesRegex(RuntimeError, "missing"):
            MODULE.validate_scene_manifest(scenes, self.base)


if __name__ == "__main__":
    unittest.main()
