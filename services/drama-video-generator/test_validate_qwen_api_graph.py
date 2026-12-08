import unittest

from build_qwen_multiref_workflow import build_qwen_multiref_api_workflow
from validate_qwen_api_graph import validate_api_graph_against_object_info


def refs():
    return [{
        "character_name": "Stanley",
        "storage_path": "admin/drama-character-references/22222222-2222-4222-8222-222222222222/stanley.png",
        "mime_type": "image/png",
        "character_bible": {"name": "Stanley", "identity_anchor": "blue shirt"},
    }]


def schema_for_graph(graph):
    info = {}
    for node in graph.values():
        class_type = node["class_type"]
        names = list(node["inputs"])
        info[class_type] = {
            "input": {"required": {name: ["ANY", {}] for name in names}, "optional": {}},
            "output": ["IMAGE", "IMAGE", "IMAGE"] if class_type == "LoadImage" else ["ANY"],
        }
    return info


class QwenApiGraphSchemaTests(unittest.TestCase):
    def setUp(self):
        self.graph = build_qwen_multiref_api_workflow(
            references=refs(), scene_prompt="Stanley stands outside a shop."
        )
        self.info = schema_for_graph(self.graph)

    def test_graph_matches_supplied_object_info_schema(self):
        self.assertEqual(validate_api_graph_against_object_info(self.graph, self.info), [])

    def test_missing_node_type_is_reported(self):
        self.info.pop("CFGNorm")
        errors = validate_api_graph_against_object_info(self.graph, self.info)
        self.assertTrue(any("unavailable ComfyUI node 'CFGNorm'" in item for item in errors))

    def test_unknown_input_is_reported(self):
        self.graph["1"]["inputs"]["made_up_input"] = "x"
        errors = validate_api_graph_against_object_info(self.graph, self.info)
        self.assertTrue(any("unknown input 'made_up_input'" in item for item in errors))

    def test_missing_required_input_is_reported(self):
        self.graph["16"]["inputs"].pop("steps")
        errors = validate_api_graph_against_object_info(self.graph, self.info)
        self.assertTrue(any("missing required input 'steps'" in item for item in errors))

    def test_broken_node_link_is_reported(self):
        self.graph["16"]["inputs"]["model"] = ["999", 0]
        errors = validate_api_graph_against_object_info(self.graph, self.info)
        self.assertTrue(any("links to missing node 999" in item for item in errors))


if __name__ == "__main__":
    unittest.main()
