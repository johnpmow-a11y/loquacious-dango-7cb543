import unittest

from build_qwen_multiref_workflow import build_qwen_multiref_api_workflow


PROJECT = "22222222-2222-4222-8222-222222222222"


def refs(count):
    names = ["Stanley", "Amara", "Emeka", "Extra"]
    return [
        {
            "character_name": names[index],
            "storage_path": f"admin/drama-character-references/{PROJECT}/{names[index].lower()}.png",
            "mime_type": "image/png",
            "character_bible": {
                "name": names[index],
                "age": 28 + index,
                "hair_style": "short natural hair" if index == 0 else "braided hair",
                "wardrobe_items": ["blue shirt", "dark trousers"],
                "identity_anchor": f"identity anchor {names[index]}",
            },
        }
        for index in range(count)
    ]


class QwenMultiReferenceWorkflowTests(unittest.TestCase):
    def build(self, count=1):
        return build_qwen_multiref_api_workflow(
            references=refs(count),
            scene_prompt="The characters meet outside a small neighbourhood shop at dusk.",
            seed=123456,
        )

    def test_one_reference_has_no_dummy_optional_images(self):
        graph = self.build(1)
        self.assertEqual(graph["4"]["class_type"], "LoadImage")
        for encoder_id in ("12", "13"):
            inputs = graph[encoder_id]["inputs"]
            self.assertIn("image1", inputs)
            self.assertNotIn("image2", inputs)
            self.assertNotIn("image3", inputs)

    def test_two_references_are_distinct_and_reach_both_encoders(self):
        graph = self.build(2)
        self.assertEqual(graph["5"]["inputs"]["image"], "__CHARACTER_REFERENCE_2__")
        for encoder_id in ("12", "13"):
            self.assertEqual(graph[encoder_id]["inputs"]["image2"], ["5", 0])
            self.assertNotIn("image3", graph[encoder_id]["inputs"])

    def test_three_references_are_distinct_and_reach_both_encoders(self):
        graph = self.build(3)
        self.assertEqual(graph["6"]["inputs"]["image"], "__CHARACTER_REFERENCE_3__")
        for encoder_id in ("12", "13"):
            self.assertEqual(graph[encoder_id]["inputs"]["image3"], ["6", 0])

    def test_positive_prompt_assigns_each_image_to_named_character(self):
        graph = self.build(3)
        prompt = graph["12"]["inputs"]["prompt"]
        for index, name in enumerate(["Stanley", "Amara", "Emeka"], start=1):
            self.assertIn(f"Reference image {index}", prompt)
            self.assertIn(name, prompt)
            self.assertIn(f"identity anchor {name}", prompt)
        self.assertIn("not a collage", prompt)

    def test_invalid_reference_count_fails_closed(self):
        for count in (0, 4):
            with self.assertRaisesRegex(ValueError, "one to three"):
                build_qwen_multiref_api_workflow(
                    references=refs(count),
                    scene_prompt="A scene",
                )

    def test_missing_identity_record_fails_closed(self):
        bad = refs(1)
        bad[0]["character_bible"] = None
        with self.assertRaisesRegex(ValueError, "character bible"):
            build_qwen_multiref_api_workflow(references=bad, scene_prompt="A scene")

    def test_duplicate_character_names_fail_closed(self):
        bad = refs(2)
        bad[1]["character_name"] = bad[0]["character_name"]
        with self.assertRaisesRegex(ValueError, "unique names"):
            build_qwen_multiref_api_workflow(references=bad, scene_prompt="A scene")

    def test_empty_prompt_and_invalid_seed_are_rejected(self):
        with self.assertRaisesRegex(ValueError, "scene prompt"):
            build_qwen_multiref_api_workflow(references=refs(1), scene_prompt=" ")
        with self.assertRaisesRegex(ValueError, "unsigned 64-bit"):
            build_qwen_multiref_api_workflow(references=refs(1), scene_prompt="A scene", seed=-1)


if __name__ == "__main__":
    unittest.main()
