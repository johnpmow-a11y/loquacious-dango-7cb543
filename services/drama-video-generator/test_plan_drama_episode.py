import importlib.util
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
SPEC = importlib.util.spec_from_file_location("plan_drama_episode", HERE / "plan-drama-episode.py")
planner = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(planner)

EPISODE_ID = "00000000-0000-4000-8000-000000000001"
WORKFLOW = {
    "1": {"class_type": "CLIPTextEncode", "inputs": {"text": "{{DRAMA_PROMPT}}"}},
    "2": {"class_type": "SaveVideo", "inputs": {"video": ["1", 0]}},
}
BIBLE = {
    "visual_style": "Grounded Nigerian family drama, natural cinematic lighting.",
    "characters": {
        "Stanley": {"appearance": "A seven-year-old Nigerian boy with short black hair, wearing a faded blue shirt.", "voice": "am_michael"},
        "Amara": {"appearance": "An adult Nigerian woman with braided hair, wearing a simple patterned dress.", "voice": "af_heart"},
    },
}
SCRIPT = {
    "episode_number": 106,
    "scenes": [
        {
            "scene_number": 1, "duration_seconds": 5, "location": "A modest family home in the village",
            "action": "Stanley listens quietly as Amara speaks to him.",
            "characters": ["Stanley", "Amara"], "time_of_day": "Early morning",
            "dialogue": [{"speaker": "Stanley", "text": "I am listening."}],
        }
    ],
}


class EpisodePlannerTests(unittest.TestCase):
    def test_creates_ordered_payload_with_character_locks(self):
        jobs = planner.build_plan(SCRIPT, EPISODE_ID, WORKFLOW, BIBLE, target_seconds=5)
        self.assertEqual([job["scene_number"] for job in jobs], [1])
        self.assertIn("seven-year-old Nigerian boy", jobs[0]["prompt"])
        self.assertEqual(jobs[0]["dialogue"][0]["speaker"], "Stanley")
        self.assertEqual(jobs[0]["dialogue"][0]["voice"], "am_michael")
        self.assertEqual(jobs[0]["expected_duration_seconds"], 5.0)

    def test_rejects_scene_number_gaps(self):
        script = {"scenes": [dict(SCRIPT["scenes"][0], scene_number=2)]}
        with self.assertRaisesRegex(ValueError, "contiguous"):
            planner.build_plan(script, EPISODE_ID, WORKFLOW, BIBLE, target_seconds=5)

    def test_rejects_unknown_character_without_bible(self):
        scene = dict(SCRIPT["scenes"][0], characters=["Unknown"])
        with self.assertRaisesRegex(ValueError, "character-bible"):
            planner.build_plan({"scenes": [scene]}, EPISODE_ID, WORKFLOW, BIBLE, target_seconds=5)

    def test_rejects_scene_without_dialogue(self):
        scene = dict(SCRIPT["scenes"][0], dialogue=[])
        with self.assertRaisesRegex(ValueError, "dialogue is required"):
            planner.build_plan({"scenes": [scene]}, EPISODE_ID, WORKFLOW, BIBLE, target_seconds=5)

    def test_rejects_voice_that_conflicts_with_character_bible(self):
        scene = dict(SCRIPT["scenes"][0], dialogue=[
            {"speaker": "Stanley", "text": "I am listening.", "voice": "af_heart"},
        ])
        with self.assertRaisesRegex(ValueError, "character bible locks"):
            planner.build_plan({"scenes": [scene]}, EPISODE_ID, WORKFLOW, BIBLE, target_seconds=5)

    def test_rejects_multi_speaker_shot_for_lipsync_safety(self):
        scene = dict(SCRIPT["scenes"][0], dialogue=[
            {"speaker": "Stanley", "text": "I am listening."},
            {"speaker": "Amara", "text": "Then listen carefully."},
        ])
        with self.assertRaisesRegex(ValueError, "one speaking character"):
            planner.build_plan({"scenes": [scene]}, EPISODE_ID, WORKFLOW, BIBLE, target_seconds=5)


    def test_rejects_episode_shorter_than_ten_minute_target(self):
        with self.assertRaisesRegex(ValueError, "Refusing to queue an incomplete episode"):
            planner.build_plan(SCRIPT, EPISODE_ID, WORKFLOW, BIBLE, target_seconds=600)

    def test_rejects_shot_longer_than_thirty_seconds(self):
        scene = dict(SCRIPT["scenes"][0], duration_seconds=31)
        with self.assertRaisesRegex(ValueError, "between 1 and 30"):
            planner.build_plan({"scenes": [scene]}, EPISODE_ID, WORKFLOW, BIBLE, target_seconds=31)

    def test_rejects_duplicate_scene_number(self):
        script = {"scenes": [SCRIPT["scenes"][0], SCRIPT["scenes"][0]]}
        with self.assertRaisesRegex(ValueError, "Duplicate"):
            planner.build_plan(script, EPISODE_ID, WORKFLOW, BIBLE, target_seconds=5)


if __name__ == "__main__":
    unittest.main()
