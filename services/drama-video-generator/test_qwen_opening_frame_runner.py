import unittest

from qwen_opening_frame_runner import (
    PNG_SIGNATURE,
    project_cast,
    replace_reference_placeholders,
    require_uuid,
    validate_png,
)


PROJECT = "22222222-2222-4222-8222-222222222222"


class QwenOpeningFrameRunnerTests(unittest.TestCase):
    def project_data(self):
        return {
            "_project_id": PROJECT,
            "characters": {
                "Stanley": {"age": 28, "identity_anchor": "Stanley identity"},
                "Amara": {"age": 26, "identity_anchor": "Amara identity"},
                "Emeka": {"age": 31, "identity_anchor": "Emeka identity"},
            },
            "character_references": {
                name: {
                    "storage_path": f"admin/drama-character-references/{PROJECT}/{name.lower()}.png",
                    "mime_type": "image/png",
                }
                for name in ("Stanley", "Amara", "Emeka")
            },
        }

    def test_project_cast_resolves_exact_names_in_scene_order(self):
        resolved = project_cast(self.project_data(), ["Amara", "Stanley"])
        self.assertEqual([item["character_name"] for item in resolved], ["Amara", "Stanley"])
        self.assertEqual(resolved[0]["character_bible"]["identity_anchor"], "Amara identity")

    def test_missing_project_reference_fails_closed(self):
        data = self.project_data()
        del data["character_references"]["Amara"]
        with self.assertRaisesRegex(ValueError, "no saved reference"):
            project_cast(data, ["Amara"])

    def test_unknown_project_character_fails_closed(self):
        with self.assertRaisesRegex(ValueError, "no saved reference"):
            project_cast(self.project_data(), ["Not In Bible"])

    def test_qwen_placeholders_are_replaced_once(self):
        graph = {
            "4": {"class_type": "LoadImage", "inputs": {"image": "__CHARACTER_REFERENCE_1__"}},
            "5": {"class_type": "LoadImage", "inputs": {"image": "__CHARACTER_REFERENCE_2__"}},
        }
        result = replace_reference_placeholders(graph, ["stanley.png", "amara.png"])
        self.assertEqual(result["4"]["inputs"]["image"], "stanley.png")
        self.assertEqual(result["5"]["inputs"]["image"], "amara.png")
        self.assertEqual(graph["4"]["inputs"]["image"], "__CHARACTER_REFERENCE_1__")

    def test_missing_or_duplicate_placeholder_fails_closed(self):
        with self.assertRaisesRegex(ValueError, "exactly one placeholder"):
            replace_reference_placeholders(
                {"4": {"class_type": "LoadImage", "inputs": {"image": "__CHARACTER_REFERENCE_1__"}}},
                ["one.png", "two.png"],
            )
        with self.assertRaisesRegex(ValueError, "exactly one placeholder"):
            replace_reference_placeholders(
                {
                    "4": {"class_type": "LoadImage", "inputs": {"image": "__CHARACTER_REFERENCE_1__"}},
                    "5": {"class_type": "LoadImage", "inputs": {"image": "__CHARACTER_REFERENCE_1__"}},
                },
                ["one.png"],
            )

    def test_png_signature_and_size_are_required(self):
        validate_png(PNG_SIGNATURE + b"x" * 64)
        with self.assertRaisesRegex(ValueError, "valid-size PNG"):
            validate_png(b"not a png")
        with self.assertRaisesRegex(ValueError, "valid-size PNG"):
            validate_png(PNG_SIGNATURE + b"x" * 10)


if __name__ == "__main__":
    unittest.main()
