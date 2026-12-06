import importlib.util
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
SPEC = importlib.util.spec_from_file_location("collect_ready_episode_scenes", HERE / "collect-ready-episode-scenes.py")
collector = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(collector)


class EpisodeCollectionTests(unittest.TestCase):
    def test_episode_metadata_is_normalized(self):
        result = collector.validate_episode({
            "episode_number": 6, "title": "A New Beginning", "release_at": "2026-12-07T00:00:00+00:00"
        })
        self.assertEqual(result, (6, "A New Beginning", "2026-12-07"))

    def test_rejects_missing_episode_title(self):
        with self.assertRaisesRegex(RuntimeError, "valid title"):
            collector.validate_episode({
                "episode_number": 6, "title": " ", "release_at": "2026-12-07T00:00:00Z"
            })

    def test_rejects_scene_gap(self):
        jobs = [
            {"scene_number": 1, "status": "ready", "output_media_path": "admin/drama-generated/x/a.mp4", "output_duration_seconds": 5},
            {"scene_number": 3, "status": "ready", "output_media_path": "admin/drama-generated/x/c.mp4", "output_duration_seconds": 5},
        ]
        with self.assertRaisesRegex(RuntimeError, "contiguous"):
            collector.validate_jobs(jobs)

    def test_rejects_scene_not_ready(self):
        jobs = [{
            "scene_number": 1, "status": "running",
            "output_media_path": "admin/drama-generated/x/a.mp4", "output_duration_seconds": 5,
        }]
        with self.assertRaisesRegex(RuntimeError, "not ready"):
            collector.validate_jobs(jobs)

    def test_accepts_only_ordered_ready_scene_set(self):
        jobs = [
            {"scene_number": 2, "status": "ready", "output_media_path": "admin/drama-generated/x/b.mp4", "output_duration_seconds": 5},
            {"scene_number": 1, "status": "ready", "output_media_path": "admin/drama-generated/x/a.mp4", "output_duration_seconds": 5},
        ]
        result = collector.validate_jobs(jobs)
        self.assertEqual([row["scene_number"] for row in result], [1, 2])


if __name__ == "__main__":
    unittest.main()
