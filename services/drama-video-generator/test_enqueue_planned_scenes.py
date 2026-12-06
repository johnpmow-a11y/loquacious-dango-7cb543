import importlib.util
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
SPEC = importlib.util.spec_from_file_location("enqueue_planned_scenes", HERE / "enqueue-planned-scenes.py")
batch = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(batch)

JOB = {
    "episode_id": "00000000-0000-4000-8000-000000000001",
    "scene_number": 1,
    "prompt": "A sufficiently detailed cinematic scene prompt.",
    "negative_prompt": "",
    "workflow": {
        "1": {"class_type": "CLIPTextEncode", "inputs": {"text": "{{DRAMA_PROMPT}}"}},
        "2": {"class_type": "SaveVideo", "inputs": {"video": ["1", 0]}},
    },
    "dialogue": [{"speaker": "Stanley", "text": "We keep moving."}],
    "expected_duration_seconds": 5.0,
}


class BatchSceneQueueTests(unittest.TestCase):
    def write(self, directory, name, job):
        (directory / name).write_text(__import__("json").dumps(job), encoding="utf-8")

    def test_loads_contiguous_valid_plan(self):
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            self.write(directory, "scene-001.job.json", JOB)
            second = dict(JOB, scene_number=2)
            self.write(directory, "scene-002.job.json", second)
            jobs = batch.load_plan(directory)
            self.assertEqual([job["scene_number"] for job in jobs], [1, 2])
            self.assertEqual([job["expected_duration_seconds"] for job in jobs], [5.0, 5.0])


    def test_rejects_invalid_duration_before_submission(self):
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            self.write(directory, "scene-001.job.json", dict(JOB, expected_duration_seconds=31))
            with self.assertRaisesRegex(ValueError, "between 1 and 30"):
                batch.load_plan(directory)

    def test_rejects_scene_gap_before_submission(self):
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            self.write(directory, "scene-001.job.json", JOB)
            self.write(directory, "scene-003.job.json", dict(JOB, scene_number=3))
            with self.assertRaisesRegex(ValueError, "contiguous"):
                batch.load_plan(directory)

    def test_rejects_mixed_episode_ids(self):
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            self.write(directory, "scene-001.job.json", JOB)
            self.write(directory, "scene-002.job.json", dict(
                JOB, scene_number=2,
                episode_id="00000000-0000-4000-8000-000000000002",
            ))
            with self.assertRaisesRegex(ValueError, "exactly one episode"):
                batch.load_plan(directory)


if __name__ == "__main__":
    unittest.main()
