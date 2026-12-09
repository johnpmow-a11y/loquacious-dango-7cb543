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


class SubtitlePreservationTests(unittest.TestCase):
    def test_rejects_mixed_subtitle_stream_counts_before_concat(self):
        with patch.object(MODULE, "subtitle_stream_count", side_effect=[0, 1, 0]):
            with self.assertRaisesRegex(RuntimeError, "subtitle stream counts do not match"):
                MODULE.validate_subtitle_topology([Path("one.mp4"), Path("two.mp4"), Path("three.mp4")])

    def test_accepts_consistent_subtitle_stream_counts(self):
        with patch.object(MODULE, "subtitle_stream_count", side_effect=[1, 1, 1]):
            self.assertEqual(MODULE.validate_subtitle_topology([Path("one.mp4"), Path("two.mp4"), Path("three.mp4")]), 1)

    def test_accepts_all_scenes_without_subtitles(self):
        with patch.object(MODULE, "subtitle_stream_count", side_effect=[0, 0]):
            self.assertEqual(MODULE.validate_subtitle_topology([Path("one.mp4"), Path("two.mp4")]), 0)

    def test_detects_subtitle_streams(self):
        completed = type("Completed", (), {"returncode": 0, "stdout": '{"streams":[{"index":2},{"index":3}]}', "stderr": ""})()
        with patch.object(MODULE.subprocess, "run", return_value=completed):
            self.assertEqual(MODULE.subtitle_stream_count(Path("captioned.mp4")), 2)

    def test_rejects_lost_subtitles_during_assembly(self):
        with patch.object(MODULE, "subtitle_stream_count", side_effect=[1, 0]):
            with self.assertRaisesRegex(RuntimeError, "subtitle track was lost"):
                MODULE.require_subtitle_preservation(Path("source.mp4"), Path("normalized.mp4"))

    def test_allows_sources_without_subtitles(self):
        with patch.object(MODULE, "subtitle_stream_count", return_value=0):
            MODULE.require_subtitle_preservation(Path("source.mp4"), Path("normalized.mp4"))


class EpisodeManifestTests(unittest.TestCase):
    def test_final_runtime_requires_millisecond_precision(self):
        source = MODULE_PATH.read_text(encoding="utf-8")
        self.assertIn("if abs(duration - target_seconds) > 0.001:", source)
        self.assertNotIn("(±0.05s encoding tolerance)", source)

    def test_final_runtime_encode_respects_100_mib_storage_budget(self):
        source = MODULE_PATH.read_text(encoding="utf-8")
        self.assertIn('video_bitrate = os.environ.get("DRAMA_FINAL_VIDEO_BITRATE", "2500k" if use_r2 else "1050k")', source)
        self.assertIn('"-maxrate", video_maxrate', source)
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
        scenes = [{"scene": number, "file": "one.mp4"} for number in range(1, 112)]
        with patch.object(MODULE, "probe", return_value=(600.0 / 111, {}, {})), patch.object(MODULE, "full_decode"):
            paths, duration = MODULE.validate_scene_manifest(scenes, self.base)
        self.assertEqual(len(paths), 111)
        self.assertAlmostEqual(duration, 600.0, places=6)

    def test_rejects_short_episode(self):
        scenes = [{"scene": number, "file": "one.mp4"} for number in range(1, 112)]
        with patch.object(MODULE, "probe", return_value=(598.0 / 111, {}, {})), patch.object(MODULE, "full_decode"):
            with self.assertRaisesRegex(RuntimeError, "expected 600"):
                MODULE.validate_scene_manifest(scenes, self.base)

    def test_rejects_wrong_scene_count_even_when_runtime_is_ten_minutes(self):
        scenes = [{"scene": number, "file": "one.mp4"} for number in range(1, 111)]
        with patch.object(MODULE, "probe", return_value=(600.0 / 110, {}, {})), patch.object(MODULE, "full_decode"):
            with self.assertRaisesRegex(RuntimeError, "exactly 111 scenes"):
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
