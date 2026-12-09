import importlib.util
import unittest
from pathlib import Path

PATH = Path(__file__).with_name("enqueue-drama-scene.py")
SPEC = importlib.util.spec_from_file_location("enqueue_drama_scene", PATH)
module = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(module)

VALID_WORKFLOW = {
    "1": {"class_type": "CLIPTextEncode", "inputs": {"text": "{{DRAMA_PROMPT}}"}},
    "2": {"class_type": "SaveVideo", "inputs": {"video": ["1", 0]}},
}
VALID_DIALOGUE = [{"speaker": "Stanley", "text": "We must keep going."}]


class SceneQueuePayloadTests(unittest.TestCase):
    def test_builds_complete_scene_payload(self):
        payload = module.build_payload(
            "00000000-0000-4000-8000-000000000001", 1,
            "Stanley enters the small market and looks around.", "",
            VALID_WORKFLOW, VALID_DIALOGUE,
        )
        self.assertEqual(payload["scene_number"], 1)
        self.assertEqual(payload["dialogue"][0]["speaker"], "Stanley")
        self.assertIn("{{DRAMA_PROMPT}}", payload["workflow"]["1"]["inputs"]["text"])


    def test_preserves_optional_translated_subtitle_text(self):
        dialogue = [{"speaker": "Stanley", "text": "Good morning.", "voice": "am_michael", "subtitle_text": "Bonjour."}]
        payload = module.build_payload(
            "00000000-0000-4000-8000-000000000001", 1,
            "Stanley enters the small market and looks around.", "",
            VALID_WORKFLOW, dialogue,
        )
        self.assertEqual(payload["dialogue"][0]["subtitle_text"], "Bonjour.")

    def test_carries_approved_shot_duration(self):
        payload = module.build_payload(
            "00000000-0000-4000-8000-000000000001", 1,
            "Stanley enters the small market and looks around.", "",
            VALID_WORKFLOW, VALID_DIALOGUE, 7.5,
        )
        self.assertEqual(payload["expected_duration_seconds"], 7.5)

    def test_rejects_invalid_shot_duration(self):
        with self.assertRaisesRegex(ValueError, "between 1 and 30"):
            module.build_payload(
                "00000000-0000-4000-8000-000000000001", 1,
                "Stanley enters the small market and looks around.", "",
                VALID_WORKFLOW, VALID_DIALOGUE, 31,
            )

    def test_rejects_invalid_episode_id(self):
        with self.assertRaisesRegex(ValueError, "episode_id"):
            module.build_payload("not-a-uuid", 1, "A sufficiently long scene prompt.", "", VALID_WORKFLOW, VALID_DIALOGUE)

    def test_rejects_canvas_workflow(self):
        with self.assertRaisesRegex(ValueError, "canvas export"):
            module.build_payload(
                "00000000-0000-4000-8000-000000000001", 1,
                "A sufficiently long scene prompt.", "", {"nodes": []}, VALID_DIALOGUE,
            )

    def test_rejects_workflow_without_prompt_placeholder(self):
        workflow = {
            "1": {"class_type": "CLIPTextEncode", "inputs": {"text": "fixed"}},
            "2": {"class_type": "SaveVideo", "inputs": {"video": ["1", 0]}},
        }
        with self.assertRaisesRegex(ValueError, "DRAMA_PROMPT"):
            module.build_payload(
                "00000000-0000-4000-8000-000000000001", 1,
                "A sufficiently long scene prompt.", "", workflow, VALID_DIALOGUE,
            )

    def test_rejects_missing_dialogue(self):
        with self.assertRaisesRegex(ValueError, "non-empty array"):
            module.build_payload(
                "00000000-0000-4000-8000-000000000001", 1,
                "A sufficiently long scene prompt.", "", VALID_WORKFLOW, [],
            )

    def test_rejects_invalid_voice(self):
        dialogue = [{"speaker": "Stanley", "text": "Hello.", "voice": "unknown"}]
        with self.assertRaisesRegex(ValueError, "voice ID"):
            module.build_payload(
                "00000000-0000-4000-8000-000000000001", 1,
                "A sufficiently long scene prompt.", "", VALID_WORKFLOW, dialogue,
            )

    def test_accepts_supported_9jalingo_igbo_voice(self):
        dialogue = [{"speaker": "Stanley", "text": "Ndewo.", "voice": "naija:ig:IECT1F11"}]
        payload = module.build_payload(
            "00000000-0000-4000-8000-000000000001", 1,
            "Stanley greets his neighbour in the village.", "",
            VALID_WORKFLOW, dialogue,
        )
        self.assertEqual(payload["dialogue"][0]["voice"], "naija:ig:IECT1F11")


if __name__ == "__main__":
    unittest.main()
