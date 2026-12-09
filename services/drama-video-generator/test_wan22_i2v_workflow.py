import json
import unittest
from pathlib import Path


ROOT = Path(__file__).parent
WORKFLOW_PATH = ROOT / "wan22-ti2v-5b-i2v-api.json"


class Wan22ImageToVideoWorkflowTests(unittest.TestCase):
    def setUp(self):
        self.workflow = json.loads(WORKFLOW_PATH.read_text(encoding="utf-8"))

    def test_workflow_is_comfyui_api_format_with_video_output(self):
        self.assertIsInstance(self.workflow, dict)
        self.assertTrue(self.workflow)
        self.assertTrue(all(
            isinstance(node, dict)
            and isinstance(node.get("class_type"), str)
            and isinstance(node.get("inputs"), dict)
            for node in self.workflow.values()
        ))
        self.assertIn("SaveVideo", {node["class_type"] for node in self.workflow.values()})

    def test_image_reference_is_connected_to_wan22_image_to_video_latent(self):
        nodes = {node["class_type"]: node for node in self.workflow.values()}
        latent = nodes["Wan22ImageToVideoLatent"]["inputs"]
        load_image = nodes["LoadImage"]["inputs"]
        self.assertEqual(latent["start_image"], ["12", 0])
        self.assertEqual(load_image["image"], "{{DRAMA_REFERENCE_IMAGE}}")
        self.assertEqual(latent["vae"], ["3", 0])

    def test_prompt_placeholders_and_model_files_are_explicit(self):
        nodes = {node["class_type"]: node for node in self.workflow.values()}
        clip_nodes = [
            node for node in self.workflow.values()
            if node["class_type"] == "CLIPTextEncode"
        ]
        self.assertTrue(any(
            node["inputs"]["text"] == "{{DRAMA_PROMPT}}"
            for node in clip_nodes
        ))
        self.assertTrue(any(
            node["inputs"]["text"] == "{{DRAMA_NEGATIVE_PROMPT}}"
            for node in clip_nodes
        ))
        self.assertEqual(
            nodes["UNETLoader"]["inputs"]["unet_name"],
            "wan2.2_ti2v_5B_fp16.safetensors",
        )
        self.assertEqual(
            nodes["CLIPLoader"]["inputs"]["clip_name"],
            "umt5_xxl_fp8_e4m3fn_scaled.safetensors",
        )
        self.assertEqual(
            nodes["VAELoader"]["inputs"]["vae_name"],
            "wan2.2_vae.safetensors",
        )

    def test_public_browser_workflow_copy_matches_worker_template(self):
        public_path = ROOT.parent.parent / "public" / "wan22-ti2v-5b-i2v-api.json"
        public_workflow = json.loads(public_path.read_text(encoding="utf-8"))
        self.assertEqual(public_workflow, self.workflow)

    def test_default_video_graph_uses_wan22_latent_and_24_fps(self):
        nodes = {node["class_type"]: node for node in self.workflow.values()}
        self.assertEqual(nodes["CreateVideo"]["inputs"]["fps"], 24)
        self.assertEqual(nodes["Wan22ImageToVideoLatent"]["inputs"]["length"], 121)


if __name__ == "__main__":
    unittest.main()
