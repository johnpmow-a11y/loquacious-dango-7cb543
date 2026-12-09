import importlib.util
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
SPEC = importlib.util.spec_from_file_location("finalize_ready_episodes", HERE / "finalize-ready-episodes.py")
finalizer = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(finalizer)

EPISODE_ID = "00000000-0000-4000-8000-000000000001"


def ready_jobs():
    duration = 600.0 / 111
    return [
        {
            "scene_number": number,
            "status": "ready",
            "output_media_path": f"admin/drama-generated/{EPISODE_ID}/scene-{number:03d}-test.mp4",
            "output_duration_seconds": duration,
        }
        for number in range(1, 112)
    ]


class ReadySceneBatchTests(unittest.TestCase):
    def test_accepts_exact_111_scene_ten_minute_batch(self):
        self.assertTrue(finalizer.ready_scene_batch(ready_jobs()))

    def test_rejects_missing_scene(self):
        self.assertFalse(finalizer.ready_scene_batch(ready_jobs()[:-1]))

    def test_rejects_scene_number_gap(self):
        jobs = ready_jobs()
        jobs[0]["scene_number"] = 2
        self.assertFalse(finalizer.ready_scene_batch(jobs))

    def test_rejects_scene_not_ready(self):
        jobs = ready_jobs()
        jobs[70]["status"] = "running"
        self.assertFalse(finalizer.ready_scene_batch(jobs))

    def test_rejects_boolean_scene_duration(self):
        jobs = ready_jobs()
        jobs[0]["output_duration_seconds"] = True
        self.assertFalse(finalizer.ready_scene_batch(jobs))

    def test_rejects_non_finite_scene_duration(self):
        jobs = ready_jobs()
        jobs[0]["output_duration_seconds"] = float("nan")
        self.assertFalse(finalizer.ready_scene_batch(jobs))

    def test_rejects_runtime_outside_ten_minute_tolerance(self):
        jobs = ready_jobs()
        jobs[0]["output_duration_seconds"] = 8.0
        self.assertFalse(finalizer.ready_scene_batch(jobs))


class AutomaticFinalizationTests(unittest.TestCase):
    def test_claims_episode_runs_three_stages_and_leaves_quality_gate_to_admin(self):
        episode = {"id": EPISODE_ID, "episode_number": 1, "title": "First Steps"}
        with tempfile.TemporaryDirectory() as tmp, patch.object(finalizer, "patch_rows", return_value=[episode]) as patch_db, patch.object(finalizer.subprocess, "run") as run:
            run.return_value = subprocess.CompletedProcess([], 0, '{"streams":[]}', '')
            self.assertTrue(finalizer.finalize_one("https://example.supabase.co", "test-key", episode, Path(tmp)))
        self.assertEqual(run.call_count, 5)
        self.assertIn('--hls-dir', run.call_args_list[4].args[0])
        self.assertIn("production_status", patch_db.call_args.args[3])
        self.assertEqual(patch_db.call_args.args[3]["production_status"], "assembling")

    def test_episode_scoped_scan_only_fetches_the_requested_episode(self):
        episode = {"id": EPISODE_ID, "episode_number": 1, "title": "First Steps"}
        with patch.object(finalizer, "config", return_value=("https://example.supabase.co", "test-key")), \
             patch.object(finalizer, "patch_rows", return_value=[]) as patch_db, \
             patch.object(finalizer, "fetch_rows", side_effect=[[episode], ready_jobs()]) as fetch_db, \
             patch.object(finalizer, "finalize_one", return_value=True) as finalize:
            self.assertEqual(finalizer.run(1, EPISODE_ID), 1)
        self.assertIn(f"id=eq.{EPISODE_ID}", fetch_db.call_args_list[0].args[2])
        recovery_filter = patch_db.call_args_list[0].args[2]
        self.assertIn("production_status=eq.assembling", recovery_filter)
        self.assertIn("updated_at=lt.", recovery_filter)
        finalize.assert_called_once()

    def test_failed_episode_does_not_trigger_many_assemblies_in_one_pass(self):
        episodes = [
            {"id": EPISODE_ID, "episode_number": 1, "title": "First Steps"},
            {"id": "00000000-0000-4000-8000-000000000002", "episode_number": 2, "title": "Next Day"},
        ]
        with patch.object(finalizer, "config", return_value=("https://example.supabase.co", "test-key")), \
             patch.object(finalizer, "patch_rows", return_value=[]), \
             patch.object(finalizer, "fetch_rows", side_effect=[episodes, ready_jobs()]) as fetch_db, \
             patch.object(finalizer, "finalize_one", return_value=False) as finalize:
            self.assertEqual(finalizer.run(1), 0)
        self.assertEqual(fetch_db.call_count, 2)
        finalize.assert_called_once()

    def test_failed_assembly_releases_claim_for_retry(self):
        episode = {"id": EPISODE_ID, "episode_number": 1, "title": "First Steps"}
        claim = [episode]
        with tempfile.TemporaryDirectory() as tmp, patch.object(finalizer, "patch_rows", side_effect=[claim, [episode]]) as patch_db, patch.object(finalizer.subprocess, "run", side_effect=subprocess.CalledProcessError(1, ["assemble"], stderr="test assembly failure")):
            self.assertFalse(finalizer.finalize_one("https://example.supabase.co", "test-key", episode, Path(tmp)))
        self.assertEqual(patch_db.call_count, 2)
        reset = patch_db.call_args.args[3]
        self.assertEqual(reset["production_status"], "rendering")
        self.assertIn("test assembly failure", reset["last_error"])


if __name__ == "__main__":
    unittest.main()
