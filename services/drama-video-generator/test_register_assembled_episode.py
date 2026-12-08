import importlib.util
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from subprocess import CompletedProcess

HERE = Path(__file__).resolve().parent
SPEC = importlib.util.spec_from_file_location("register_assembled_episode", HERE / "register-assembled-episode.py")
register = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(register)


class SceneBatchCountTests(unittest.TestCase):
    def test_accepts_exact_111_scene_manifest_and_queue(self):
        register.validate_scene_batch_count([{} for _ in range(111)], [{} for _ in range(111)])

    def test_rejects_short_manifest(self):
        with self.assertRaisesRegex(RuntimeError, "exactly 111"):
            register.validate_scene_batch_count([{} for _ in range(110)], [{} for _ in range(111)])

    def test_rejects_short_queue(self):
        with self.assertRaisesRegex(RuntimeError, "exactly 111"):
            register.validate_scene_batch_count([{} for _ in range(111)], [{} for _ in range(110)])


class RegistrationOwnershipTests(unittest.TestCase):
    def test_requires_draft_episode_with_active_assembling_claim(self):
        register.validate_registration_state({"status": "draft", "production_status": "assembling"})

    def test_rejects_quality_check_episode_replacement(self):
        with self.assertRaisesRegex(RuntimeError, "active assembling state"):
            register.validate_registration_state({"status": "ready", "production_status": "quality_check"})

    def test_rejects_unclaimed_draft_episode(self):
        with self.assertRaisesRegex(RuntimeError, "active assembling state"):
            register.validate_registration_state({"status": "draft", "production_status": "queued"})

    def test_accepts_episode_scoped_supabase_scene_path(self):
        register.validate_scene_storage_path(
            "admin/drama-generated/00000000-0000-4000-8000-000000000001/scene-001-job.mp4",
            "00000000-0000-4000-8000-000000000001", 1,
        )

    def test_rejects_another_episodes_supabase_scene_path(self):
        with self.assertRaisesRegex(RuntimeError, "private scene storage"):
            register.validate_scene_storage_path(
                "admin/drama-generated/00000000-0000-4000-8000-000000000002/scene-001-job.mp4",
                "00000000-0000-4000-8000-000000000001", 1,
            )

    def test_accepts_episode_scoped_r2_scene_path(self):
        with patch.dict("os.environ", {"R2_BUCKET_NAME": "private-drama"}):
            register.validate_scene_storage_path(
                "r2://private-drama/admin/drama-generated/00000000-0000-4000-8000-000000000001/scene-001-job.mp4",
                "00000000-0000-4000-8000-000000000001", 1,
            )

    def test_rejects_unscoped_r2_scene_path(self):
        with patch.dict("os.environ", {"R2_BUCKET_NAME": "private-drama"}):
            with self.assertRaisesRegex(RuntimeError, "private scene storage"):
                register.validate_scene_storage_path(
                    "r2://private-drama/other-episode/scene-001-job.mp4",
                    "00000000-0000-4000-8000-000000000001", 1,
                )


class AssembledEpisodeRegistrationTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.video = Path(self.temp.name) / "episode.mp4"
        self.video.write_bytes(b"x" * 2048)

    def tearDown(self):
        self.temp.cleanup()

    def probe_result(self, tags=None, duration=600):
        return CompletedProcess([], 0, json.dumps({
            "format": {"duration": str(duration), "tags": tags or {
                "title": "Episode 006 — A New Beginning", "episode_number": "6", "date": "2026-12-07"
            }},
            "streams": [
                {"codec_type": "video", "codec_name": "h264", "width": 1080, "height": 1920},
                {"codec_type": "audio", "codec_name": "aac"}
            ]
        }), "")

    @patch.object(register, "run")
    def test_accepts_complete_tagged_ten_minute_portrait_mp4(self, mocked_run):
        mocked_run.side_effect = [self.probe_result(), CompletedProcess([], 0, "", "")]
        duration = register.inspect_video(self.video, 6, "A New Beginning", "2026-12-07")
        self.assertEqual(duration, 600)

    @patch.object(register, "run")
    def test_rejects_wrong_episode_metadata(self, mocked_run):
        mocked_run.return_value = self.probe_result({"title": "Wrong", "episode_number": "6", "date": "2026-12-07"})
        with self.assertRaisesRegex(RuntimeError, "title metadata"):
            register.inspect_video(self.video, 6, "A New Beginning", "2026-12-07")

    @patch.object(register, "run")
    def test_rejects_short_episode(self, mocked_run):
        mocked_run.return_value = self.probe_result(duration=598)
        with self.assertRaisesRegex(RuntimeError, "runtime"):
            register.inspect_video(self.video, 6, "A New Beginning", "2026-12-07")


if __name__ == "__main__":
    unittest.main()
