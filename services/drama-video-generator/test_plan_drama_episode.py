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
        "Stanley": {
            "appearance": "A seven-year-old Nigerian boy with short black hair, wearing a faded blue shirt.",
            "age": "seven years old", "hair_style": "short natural cut", "hair_length": "short",
            "hair_texture": "tightly coiled", "hair_colour": "black", "skin_tone": "deep brown",
            "build": "slim child", "wardrobe_palette": "faded blue and brown",
            "wardrobe_items": "faded blue shirt and brown shorts",
            "identity_anchor": "small rounded nose and deep-set brown eyes", "voice": "am_michael",
        },
        "Amara": {
            "appearance": "An adult Nigerian woman with braided hair, wearing a simple patterned dress.",
            "age": "adult", "hair_style": "neat braids", "hair_length": "shoulder length",
            "hair_texture": "braided", "hair_colour": "black", "skin_tone": "medium brown",
            "build": "average build", "wardrobe_palette": "earth tones",
            "wardrobe_items": "simple patterned dress", "identity_anchor": "oval face and gentle eyes",
            "voice": "af_heart",
        },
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
    return {
        "episode_number": 106,
        "production_bible": {
            "setting_country": "Nigeria",
            "setting_region_or_city": "rural southeastern Nigeria",
            "time_period": "contemporary 2026",
            "cultural_grounding": "Plausible village homes, local markets, transport and family interactions; avoid invented customs.",
            "language_and_register": "Natural conversational Nigerian English appropriate to each character.",
            "visual_rules": "Photorealistic live-action, natural skin texture, consistent wardrobe and geography.",
            "avoid_stereotypes_notes": "Do not portray all Nigerians as alike or invent cultural details.",
        },
        "scenes": scenes,
    }


class EpisodePlannerTests(unittest.TestCase):
    def test_injects_every_production_bible_field_into_each_scene_prompt(self):
        jobs = planner.build_plan(valid_script(), EPISODE_ID, WORKFLOW, BIBLE)
        prompt = jobs[0]["prompt"]
        for phrase in (
            "Region or city: rural southeastern Nigeria",
            "Historical period: contemporary 2026",
            "Cultural grounding:",
            "Language and register:",
            "Visual rules:",
            "Avoid stereotypes and unsupported cultural assumptions:",
            "hair style: short natural cut",
            "hair length: short",
            "hair texture: tightly coiled",
            "hair colour: black",
            "wardrobe palette: faded blue and brown",
            "identity anchor: small rounded nose and deep-set brown eyes",
        ):
            self.assertIn(phrase, prompt)
        self.assertEqual(jobs[0]["production_bible"]["setting_country"], "Nigeria")
        self.assertIn("identity_anchor", jobs[0]["character_identity_locks"]["Stanley"])

    def test_rejects_missing_production_bible(self):
        script = valid_script()
        del script["production_bible"]
        with self.assertRaisesRegex(ValueError, "production_bible object"):
            planner.build_plan(script, EPISODE_ID, WORKFLOW, BIBLE)

    def test_rejects_incomplete_production_bible(self):
        script = valid_script()
        del script["production_bible"]["cultural_grounding"]
        with self.assertRaisesRegex(ValueError, "cultural_grounding"):
            planner.build_plan(script, EPISODE_ID, WORKFLOW, BIBLE)

    def test_rejects_character_without_full_identity_lock(self):
        script = valid_script()
        bible = {"characters": {name: dict(value) for name, value in BIBLE["characters"].items()}}
        del bible["characters"]["Stanley"]["hair_texture"]
        with self.assertRaisesRegex(ValueError, "incomplete identity lock.*hair_texture"):
            planner.build_plan(script, EPISODE_ID, WORKFLOW, bible)

    def test_creates_ordered_payload_with_character_locks(self):
        jobs = planner.build_plan(valid_script(), EPISODE_ID, WORKFLOW, BIBLE)
        self.assertEqual(len(jobs), 111)
        self.assertEqual([jobs[0]["scene_number"], jobs[-1]["scene_number"]], [1, 111])
        self.assertIn("seven-year-old Nigerian boy", jobs[0]["prompt"])
        self.assertIn("FIXED CHARACTER IDENTITY", jobs[0]["prompt"])
        self.assertIn("wardrobe: faded blue shirt and brown shorts", jobs[0]["prompt"])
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
                    "hair_style": "short natural cut",
                    "hair_length": "short",
                    "hair_texture": "tightly coiled",
                    "hair_colour": "black",
                    "skin_tone": "deep brown",
                    "build": "slim child",
                    "wardrobe_palette": "faded blue and brown",
                    "wardrobe_items": "faded blue shirt and brown shorts",
                    "identity_anchor": "small scar above the left eyebrow",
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
            "Hana": {
                "appearance": "A young Japanese woman with a short dark bob, wearing a navy cardigan.",
                "age": "young adult", "hair_style": "straight bob", "hair_length": "chin length",
                "hair_texture": "straight", "hair_colour": "black", "skin_tone": "light-medium",
                "build": "slim", "wardrobe_palette": "navy and charcoal",
                "wardrobe_items": "navy cardigan", "identity_anchor": "soft oval face",
                "voice": "jf_alpha",
            }
        }}
        script["production_bible"].update({
            "setting_country": "Japan",
            "setting_region_or_city": "Kyoto",
            "cultural_grounding": "Contemporary Kyoto family home and everyday life; avoid invented customs.",
            "language_and_register": "Natural polite Japanese.",
            "visual_rules": "Photorealistic live-action with plausible contemporary Kyoto details.",
            "avoid_stereotypes_notes": "Do not reduce Japanese characters to clichés.",
        })
        jobs = planner.build_plan(script, EPISODE_ID, WORKFLOW, bible)
        self.assertIn("Production country and cultural setting: Japan", jobs[0]["prompt"])
        self.assertIn("Region or city: Kyoto", jobs[0]["prompt"])
        self.assertIn("Cultural grounding:", jobs[0]["prompt"])
        self.assertIn("Spoken dialogue language: Japanese (ja-JP)", jobs[0]["prompt"])
        self.assertIn("Subtitle language: English", jobs[0]["prompt"])
        self.assertEqual(jobs[0]["dialogue"][0]["voice"], "jf_alpha")
        self.assertEqual(jobs[0]["production_profile"]["country"], "Japan")


    def test_rejects_voice_family_that_does_not_match_dialogue_language(self):
        script = valid_script()
        script["production_profile"] = {"country": "Japan", "language": "Japanese"}
        with self.assertRaisesRegex(ValueError, "does not match their Japanese spoken language"):
            planner.build_plan(script, EPISODE_ID, WORKFLOW, BIBLE)

    def test_supports_regional_labels_for_nigerian_character_languages(self):
        script = valid_script()
        script["production_profile"] = {"country": "Nigeria", "language": "English"}
        bible = {"characters": {
            "Stanley": dict(BIBLE["characters"]["Stanley"]),
            "Amara": {**BIBLE["characters"]["Amara"], "spoken_language": "Yoruba (Lagos)", "voice": "naija:yor:YBUT2M21"},
        }}
        script["scenes"][0]["dialogue"] = [
            {"speaker": "Stanley", "text": "Good morning."},
            {"speaker": "Amara", "text": "E kaaro."},
        ]
        jobs = planner.build_plan(script, EPISODE_ID, WORKFLOW, bible)
        self.assertEqual(jobs[0]["dialogue"][1]["voice"], "naija:yor:YBUT2M21")

    def test_supports_multilingual_cast_with_per_character_voice_languages(self):
        script = valid_script()
        script["production_profile"] = {"country": "Nigeria", "language": "English"}
        bible = {"characters": {
            "Stanley": dict(BIBLE["characters"]["Stanley"]),
            "Amara": {**BIBLE["characters"]["Amara"], "spoken_language": "Igbo", "voice": "naija:ig:IECT1F11"},
        }}
        script["scenes"][0]["dialogue"] = [
            {"speaker": "Stanley", "text": "Good morning."},
            {"speaker": "Amara", "text": "Ụtụtụ ọma."},
        ]
        jobs = planner.build_plan(script, EPISODE_ID, WORKFLOW, bible)
        self.assertEqual(
            [line["voice"] for line in jobs[0]["dialogue"]],
            ["am_michael", "naija:ig:IECT1F11"],
        )
        self.assertIn("spoken language: Igbo", jobs[0]["prompt"])

    def test_rejects_language_without_an_installed_local_voice_family(self):
        script = valid_script()
        script["production_profile"] = {"country": "South Korea", "language": "Korean"}
        with self.assertRaisesRegex(ValueError, "No installed local voice family"):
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

    def test_supports_igbo_9jalingo_voice_and_translated_subtitles(self):
        script = valid_script()
        script["production_profile"] = {
            "country": "Nigeria", "language": "Igbo", "subtitle_language": "English"
        }
        bible = {"characters": {name: dict(value) for name, value in BIBLE["characters"].items()}}
        bible["characters"]["Stanley"]["voice"] = "naija:ig:IECT1F11"
        for scene in script["scenes"]:
            scene["dialogue"] = [{
                "speaker": "Stanley", "text": "Ndewo.", "subtitle_text": "Hello."
            }]
        jobs = planner.build_plan(script, EPISODE_ID, WORKFLOW, bible)
        self.assertEqual(jobs[0]["dialogue"][0]["voice"], "naija:ig:IECT1F11")
        self.assertEqual(jobs[0]["dialogue"][0]["subtitle_text"], "Hello.")
        self.assertEqual(jobs[0]["production_profile"]["language"], "Igbo")

    def test_supports_hausa_yoruba_and_nigerian_pidgin_voice_families(self):
        cases = [
            ("Hausa", "naija:hau:hau_m_954"),
            ("Yoruba", "naija:yor:YBUT2M21"),
            ("Nigerian Pidgin", "naija:pcm:PP1F3"),
        ]
        for language, voice in cases:
            with self.subTest(language=language):
                script = valid_script()
                script["production_profile"] = {"country": "Nigeria", "language": language}
                bible = {"characters": {name: dict(value) for name, value in BIBLE["characters"].items()}}
                bible["characters"]["Stanley"]["voice"] = voice
                for scene in script["scenes"]:
                    scene["dialogue"] = [{"speaker": "Stanley", "text": "Hello."}]
                jobs = planner.build_plan(script, EPISODE_ID, WORKFLOW, bible)
                self.assertEqual(jobs[0]["dialogue"][0]["voice"], voice)


if __name__ == "__main__":
    unittest.main()
