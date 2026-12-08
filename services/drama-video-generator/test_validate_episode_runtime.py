import importlib.util
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
SPEC = importlib.util.spec_from_file_location("validate_episode_runtime", HERE / "validate-episode-runtime.py")
runtime = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(runtime)


class EpisodeRuntimeTests(unittest.TestCase):
    def script(self, durations):
        return {
            "episode_number": 106,
            "scenes": [
                {"scene_number": i, "duration_seconds": duration}
                for i, duration in enumerate(durations, start=1)
            ],
        }

    def test_accepts_exact_ten_minute_episode(self):
        result = runtime.validate_runtime(self.script([600.0 / 111] * 111))
        self.assertEqual(result["scene_count"], 111)
        self.assertEqual(result["planned_seconds"], 600.0)

    def test_accepts_small_rounding_tolerance(self):
        result = runtime.validate_runtime(self.script([600.0 / 111] * 110 + [5.5]), tolerance=0.5)
        self.assertTrue(result["within_tolerance"])


    def test_rejects_wrong_scene_count_for_ten_minute_episode(self):
        with self.assertRaisesRegex(ValueError, "exactly 111 scenes"):
            runtime.validate_runtime(self.script([5.0] * 120))

    def test_rejects_short_episode(self):
        with self.assertRaisesRegex(ValueError, "Episode runtime"):
            runtime.validate_runtime(self.script([5] * 111))

    def test_rejects_duplicate_or_missing_scene_numbers(self):
        script = self.script([5, 5])
        script["scenes"][1]["scene_number"] = 1
        with self.assertRaisesRegex(ValueError, "unique and contiguous"):
            runtime.validate_runtime(script, target_seconds=10)

    def test_rejects_invalid_shot_duration(self):
        with self.assertRaisesRegex(ValueError, "between 1 and 30"):
            runtime.validate_runtime(self.script([600]))


if __name__ == "__main__":
    unittest.main()
