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
        self.assertEqual(result, (6, "A New Beginning", "2026-12-07", "The Last Bus Home"))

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
            {"scene_number": number, "status": "ready", "output_media_path": f"admin/drama-generated/x/{number}.mp4", "output_duration_seconds": 600 / 111}
            for number in range(111, 0, -1)
        ]
        result = collector.validate_jobs(jobs)
        self.assertEqual(len(result), 111)
        self.assertEqual([result[0]["scene_number"], result[-1]["scene_number"]], [1, 111])

    def test_rejects_incomplete_ready_scene_count(self):
        jobs = [
            {"scene_number": number, "status": "ready", "output_media_path": f"admin/drama-generated/x/{number}.mp4", "output_duration_seconds": 600 / 111}
            for number in range(1, 111)
        ]
        with self.assertRaisesRegex(RuntimeError, "exactly 111 ready scenes"):
            collector.validate_jobs(jobs)


    def test_rejects_scene_path_from_another_episode_before_download(self):
        episode_id = "00000000-0000-4000-8000-000000000001"
        jobs = [{
            "scene_number": number, "status": "ready",
            "output_media_path": f"admin/drama-generated/00000000-0000-4000-8000-000000000002/scene-{number:03d}-job.mp4",
            "output_duration_seconds": 600 / 111,
        } for number in range(1, 112)]
        with self.assertRaisesRegex(RuntimeError, "not linked to this episode"):
            collector.validate_jobs(jobs, episode_id)

    def test_accepts_exact_episode_scoped_scene_paths(self):
        episode_id = "00000000-0000-4000-8000-000000000001"
        jobs = [{
            "scene_number": number, "status": "ready",
            "output_media_path": f"admin/drama-generated/{episode_id}/scene-{number:03d}-job.mp4",
            "output_duration_seconds": 600 / 111,
        } for number in range(1, 112)]
        self.assertEqual(len(collector.validate_jobs(jobs, episode_id)), 111)

    def test_accepts_exact_episode_scoped_r2_paths(self):
        episode_id = "00000000-0000-4000-8000-000000000001"
        jobs = [{
            "scene_number": number, "status": "ready",
            "output_media_path": f"r2://private-bucket/admin/drama-generated/{episode_id}/scene-{number:03d}-job.mp4",
            "output_duration_seconds": 600 / 111,
        } for number in range(1, 112)]
        from unittest.mock import patch
        with patch.dict("os.environ", {"R2_BUCKET_NAME": "private-bucket"}):
            self.assertEqual(len(collector.validate_jobs(jobs, episode_id)), 111)

    def test_rejects_boolean_scene_duration(self):
        jobs = [
            {"scene_number": number, "status": "ready",
             "output_media_path": f"admin/drama-generated/x/scene-{number:03d}.mp4",
             "output_duration_seconds": 600 / 111}
            for number in range(1, 112)
        ]
        jobs[0]["output_duration_seconds"] = True
        with self.assertRaisesRegex(RuntimeError, "valid measured duration"):
            collector.validate_jobs(jobs)

    def test_rejects_non_finite_scene_duration(self):
        jobs = [
            {"scene_number": number, "status": "ready",
             "output_media_path": f"admin/drama-generated/x/scene-{number:03d}.mp4",
             "output_duration_seconds": 600 / 111}
            for number in range(1, 112)
        ]
        jobs[0]["output_duration_seconds"] = float("nan")
        with self.assertRaisesRegex(RuntimeError, "valid measured duration"):
            collector.validate_jobs(jobs)

    def test_download_scene_uses_r2_for_r2_media_refs(self):
        import tempfile
        from unittest.mock import patch

        with tempfile.TemporaryDirectory() as directory:
            destination = Path(directory) / "scene.mp4"

            def fake_download(media_ref, target, max_bytes):
                self.assertEqual(media_ref, "r2://private-bucket/admin/drama-generated/00000000-0000-4000-8000-000000000001/scene-001-job.mp4")
                self.assertEqual(max_bytes, 100 * 1024 * 1024)
                target.write_bytes(b"x" * 1024)
                return 1024

            with patch.object(collector, "download_r2_file", side_effect=fake_download) as mocked:
                collector.download_scene("", "", "r2://private-bucket/admin/drama-generated/00000000-0000-4000-8000-000000000001/scene-001-job.mp4", destination)

            mocked.assert_called_once()
            self.assertEqual(destination.stat().st_size, 1024)

    def test_download_scene_removes_empty_r2_object(self):
        import tempfile
        from unittest.mock import patch

        with tempfile.TemporaryDirectory() as directory:
            destination = Path(directory) / "empty.mp4"

            def fake_download(media_ref, target, max_bytes):
                target.write_bytes(b"x" * 10)
                return 10

            with patch.object(collector, "download_r2_file", side_effect=fake_download):
                with self.assertRaisesRegex(RuntimeError, "empty or incomplete"):
                    collector.download_scene("", "", "r2://private-bucket/admin/drama-generated/empty.mp4", destination)
            self.assertFalse(destination.exists())


if __name__ == "__main__":
    unittest.main()
