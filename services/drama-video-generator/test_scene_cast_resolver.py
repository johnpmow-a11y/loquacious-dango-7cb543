import unittest

from scene_cast_resolver import resolve_scene_cast_references


PROJECT = "22222222-2222-4222-8222-222222222222"
BIBLE = [
    {"name": "Stanley", "identity_anchor": "short hair, blue shirt"},
    {"name": "Amara", "identity_anchor": "braided hair, yellow dress"},
    {"name": "Emeka", "identity_anchor": "close-cropped hair, green shirt"},
]
REFS = [
    {"character_name": "Stanley", "storage_path": f"admin/drama-character-references/{PROJECT}/stanley.png", "mime_type": "image/png"},
    {"character_name": "Amara", "storage_path": f"admin/drama-character-references/{PROJECT}/amara.webp", "mime_type": "image/webp"},
    {"character_name": "Emeka", "storage_path": f"admin/drama-character-references/{PROJECT}/emeka.jpg", "mime_type": "image/jpeg"},
]


class SceneCastResolverTests(unittest.TestCase):
    def resolve(self, cast, refs=None, bible=BIBLE, project=PROJECT):
        if refs is None:
            wanted = {str(name).strip().casefold() for name in cast}
            refs = [reference for reference in REFS if reference["character_name"].casefold() in wanted]
        return resolve_scene_cast_references(
            project_id=project,
            scene_characters=cast,
            character_bible=bible,
            references=refs,
        )

    def test_preserves_screenplay_cast_order(self):
        result = self.resolve(["Amara", "Stanley"])
        self.assertEqual([item["character_name"] for item in result], ["Amara", "Stanley"])

    def test_accepts_three_separately_referenced_characters(self):
        self.assertEqual(len(self.resolve(["Stanley", "Amara", "Emeka"])), 3)

    def test_blocks_more_than_three_characters(self):
        with self.assertRaisesRegex(ValueError, "at most three"):
            self.resolve(["Stanley", "Amara", "Emeka", "Fourth"])

    def test_blocks_character_missing_from_bible(self):
        with self.assertRaisesRegex(ValueError, "not present"):
            self.resolve(["Unknown"])

    def test_blocks_missing_reference_instead_of_dropping_character(self):
        with self.assertRaisesRegex(ValueError, "no saved reference"):
            self.resolve(["Stanley", "Amara"], refs=REFS[:1])

    def test_blocks_cross_project_reference(self):
        wrong = [dict(REFS[0], storage_path="admin/drama-character-references/33333333-3333-4333-8333-333333333333/stanley.png")]
        with self.assertRaisesRegex(ValueError, "does not belong"):
            self.resolve(["Stanley"], refs=wrong)

    def test_blocks_duplicate_names_and_duplicate_reference_records(self):
        with self.assertRaisesRegex(ValueError, "duplicate"):
            self.resolve(["Stanley", " stanley "])
        with self.assertRaisesRegex(ValueError, "duplicate"):
            self.resolve(["Stanley"], refs=[REFS[0], REFS[0]])

    def test_blocks_mime_extension_mismatch(self):
        bad = [dict(REFS[0], mime_type="image/jpeg")]
        with self.assertRaisesRegex(ValueError, "type or file extension"):
            self.resolve(["Stanley"], refs=bad)

    def test_blocks_reference_for_character_not_in_scene(self):
        with self.assertRaisesRegex(ValueError, "not in this scene"):
            self.resolve(["Stanley"], refs=REFS[:2])


if __name__ == "__main__":
    unittest.main()
