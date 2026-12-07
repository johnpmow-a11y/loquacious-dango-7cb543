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
    "3": {"class_type": "EmptyHunyuanLatentVideo", "inputs": {"width": 480, "height": 832, "length": 81, "batch_size": 1}},
    "4": {"class_type": "CreateVideo", "inputs": {"images": ["3", 0], "fps": 15}},
}
BIBLE = {
    "visual_style": "Grounded Nigerian family drama, natural cinematic lighting.",
    "characters": {
        "Stanley": {"appearance": "A seven-year-old Nigerian boy with short black hair, wearing a faded blue shirt.", "voice": "am_michael"},
        "Amara": {"appearance": "An adult Nigerian woman with braided hair, wearing a simple patterned dress.", "voice": "af_heart"},
    },
}


def valid_script():
    # 111 contiguous Wan shots at 600/111 seconds each make a ten-minute plan.
    duration = 600.0 / 111
    scenes = []
    for number in range(1, 112):
        scenes.append({
            "scene_number": number,
            "duration_seconds": duration,
            "location": "A modest family home in a Nigerian village",
            "action": "Stanley listens quietly as Amara speaks to him.",
            "characters": ["Stanley", "Amara"],
            "time_of_day": "Early morning",
            "dialogue": [{"speaker": "Stanley", "text": "I am listening."}],
        })
    return {"episode_number": 106, "scenes": scenes}


class EpisodePlannerTests(unittest.TestCase):
    def test_creates_ordered_payload_with_character_locks(self):
        jobs = planner.build_plan(valid_script(), EPISODE_ID, WORKFLOW, BIBLE)
        self.assertEqual(len(jobs), 111)
        self.assertEqual([jobs[0]["scene_number"], jobs[-1]["scene_number"]], [1, 111])
        self.assertIn("seven-year-old Nigerian boy", jobs[0]["prompt"])
        self.assertIn("FIXED CHARACTER IDENTITY", jobs[0]["prompt"])
        self.assertIn("wardrobe: preserve the approved outfit", jobs[0]["prompt"])
        self.assertEqual(
            jobs[0]["character_identity_locks"]["Stanley"]["appearance"],
            BIBLE["characters"]["Stanley"]["appearance"],
        )
        self.assertEqual(jobs[0]["dialogue"][0]["speaker"], "Stanley")
        self.assertEqual(jobs[0]["dialogue"][0]["voice"], "am_michael")
        self.assertAlmostEqual(jobs[0]["expected_duration_seconds"], 600.0 / 111, places=3)


    def test_includes_optional_fixed_visual_traits_in_identity_anchor(self):
        script = valid_script()
        bible = {
            "characters": {
                "Stanley": {
                    "appearance": "A Nigerian boy with short black hair.",
                    "age": "seven years old",
                    "hair": "short tightly curled black hair",
                    "skin_tone": "deep brown",
                    "build": "slim child",
                    "distinctive_features": "small scar above the left eyebrow",
                    "wardrobe": "faded blue shirt and brown shorts",
                    "voice": "am_michael",
                },
                "Amara": BIBLE["characters"]["Amara"],
            }
        }
        jobs = planner.build_plan(script, EPISODE_ID, WORKFLOW, bible)
        prompt = jobs[0]["prompt"]
        for detail in ("seven years old", "short tightly curled black hair",
                       "deep brown", "slim child", "small scar above the left eyebrow",
                       "faded blue shirt and brown shorts"):
            self.assertIn(detail, prompt)
        self.assertEqual(
            jobs[0]["character_identity_locks"]["Stanley"]["distinctive_features"],
            "small scar above the left eyebrow",
        )

    def test_supports_international_country_language_and_character_voice(self):
        script = valid_script()
        script["production_profile"] = {
            "country": "Japan",
            "language": "Japanese",
            "locale": "ja-JP",
            "accent": "Tokyo standard Japanese",
            "subtitle_language": "English",
        }
        script["scenes"][0]["location"] = "A small family home in Kyoto"
        script["scenes"][0]["action"] = "Hana speaks quietly with her grandfather."
        for scene in script["scenes"]:
            scene["location"] = "A small family home in Kyoto"
            scene["action"] = "Hana speaks quietly with her grandfather."
            scene["characters"] = ["Hana"]
            scene["dialogue"] = [{"speaker": "Hana", "text": "おはようございます。"}]
        bible = {"characters": {
            "Hana": {"appearance": "A young Japanese woman with a short dark bob, wearing a navy cardigan.", "voice": "jf_alpha"}
        }}
        jobs = planner.build_plan(script, EPISODE_ID, WORKFLOW, bible)
        self.assertIn("Production country and cultural setting: Japan", jobs[0]["prompt"])
        self.assertIn("Spoken dialogue language: Japanese (ja-JP)", jobs[0]["prompt"])
        self.assertIn("Subtitle language: English", jobs[0]["prompt"])
        self.assertEqual(jobs[0]["dialogue"][0]["voice"], "jf_alpha")
        self.assertEqual(jobs[0]["production_profile"]["country"], "Japan")


    def test_rejects_voice_family_that_does_not_match_dialogue_language(self):
        script = valid_script()
        script["production_profile"] = {"country": "Japan", "language": "Japanese"}
        with self.assertRaisesRegex(ValueError, "does not match the selected Japanese dialogue language"):
            planner.build_plan(script, EPISODE_ID, WORKFLOW, BIBLE)

    def test_rejects_language_without_an_installed_local_voice_family(self):
        script = valid_script()
        script["production_profile"] = {"country": "South Korea", "language": "Korean"}
        with self.assertRaisesRegex(ValueError, "No installed Kokoro voice family"):
            planner.build_plan(script, EPISODE_ID, WORKFLOW, BIBLE)

    def test_rejects_scene_number_gaps(self):
        script = valid_script()
        script["scenes"].pop(0)
        with self.assertRaisesRegex(ValueError, "contiguous"):
            planner.build_plan(script, EPISODE_ID, WORKFLOW, BIBLE)

    def test_rejects_unknown_character_without_bible(self):
        script = valid_script()
        script["scenes"][0]["characters"] = ["Unknown"]
        with self.assertRaisesRegex(ValueError, "character-bible"):
            planner.build_plan(script, EPISODE_ID, WORKFLOW, BIBLE)

    def test_rejects_scene_without_dialogue(self):
        script = valid_script()
        script["scenes"][0]["dialogue"] = []
        with self.assertRaisesRegex(ValueError, "dialogue is required"):
            planner.build_plan(script, EPISODE_ID, WORKFLOW, BIBLE)

    def test_rejects_voice_that_conflicts_with_character_bible(self):
        script = valid_script()
        script["scenes"][0]["dialogue"] = [
            {"speaker": "Stanley", "text": "I am listening.", "voice": "af_heart"},
        ]
        with self.assertRaisesRegex(ValueError, "character bible locks"):
            planner.build_plan(script, EPISODE_ID, WORKFLOW, BIBLE)

    def test_supports_multi_speaker_conversation_with_stable_character_voices(self):
        script = valid_script()
        script["scenes"][0]["dialogue"] = [
            {"speaker": "Stanley", "text": "I am listening."},
            {"speaker": "Amara", "text": "Then listen carefully."},
        ]
        jobs = planner.build_plan(script, EPISODE_ID, WORKFLOW, BIBLE)
        self.assertEqual([line["voice"] for line in jobs[0]["dialogue"]], ["am_michael", "af_heart"])

    def test_rejects_episode_shorter_than_ten_minute_target(self):
        script = valid_script()
        script["scenes"] = script["scenes"][:1]
        with self.assertRaisesRegex(ValueError, "Refusing to queue an incomplete episode"):
            planner.build_plan(script, EPISODE_ID, WORKFLOW, BIBLE)

    def test_rejects_shot_longer_than_thirty_seconds(self):
        script = valid_script()
        script["scenes"][0]["duration_seconds"] = 31
        with self.assertRaisesRegex(ValueError, "between 1 and 30"):
            planner.build_plan(script, EPISODE_ID, WORKFLOW, BIBLE)

    def test_rejects_duplicate_scene_number(self):
        script = valid_script()
        script["scenes"][1]["scene_number"] = 1
        with self.assertRaisesRegex(ValueError, "Duplicate"):
            planner.build_plan(script, EPISODE_ID, WORKFLOW, BIBLE)


if __name__ == "__main__":
    unittest.main()
