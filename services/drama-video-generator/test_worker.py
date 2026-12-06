import importlib.util
import os
import unittest
from pathlib import Path

os.environ.setdefault("SUPABASE_URL", "https://example.supabase.co")
os.environ.setdefault("SUPABASE_SERVICE_ROLE_KEY", "test-only-not-a-real-key")

WORKER_PATH = Path(__file__).with_name("worker.py")
SPEC = importlib.util.spec_from_file_location("aam_drama_worker", WORKER_PATH)
worker = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(worker)


class WorkflowValidationTests(unittest.TestCase):
    def test_accepts_comfyui_api_format(self):
        worker.validate_api_workflow({
            "12": {"class_type": "CLIPTextEncode", "inputs": {"text": "{{DRAMA_PROMPT}}"}}
        })

    def test_accepts_public_zero_gpu_provider_marker(self):
        worker.validate_api_workflow({"provider": "hf_ltx25_zerogpu"})

    def test_rejects_unknown_provider_marker(self):
        with self.assertRaisesRegex(RuntimeError, "invalid node records"):
            worker.validate_api_workflow({"provider": "unknown"})

    def test_rejects_canvas_export(self):
        with self.assertRaisesRegex(RuntimeError, "canvas workflow"):
            worker.validate_api_workflow({"nodes": [{"id": 1, "type": "CLIPTextEncode"}]})

    def test_rejects_invalid_node_record(self):
        with self.assertRaisesRegex(RuntimeError, "invalid node records"):
            worker.validate_api_workflow({"12": {"inputs": {}}})

    def test_injects_scene_prompts(self):
        source = {
            "12": {"class_type": "CLIPTextEncode", "inputs": {"text": "{{DRAMA_PROMPT}}"}},
            "13": {"class_type": "CLIPTextEncode", "inputs": {"text": "{{DRAMA_NEGATIVE_PROMPT}}"}},
        }
        result = worker.apply_scene_prompts(source, "Stanley walks into the market.", "blurry")
        self.assertEqual(result["12"]["inputs"]["text"], "Stanley walks into the market.")
        self.assertEqual(result["13"]["inputs"]["text"], "blurry")
        self.assertEqual(source["12"]["inputs"]["text"], "{{DRAMA_PROMPT}}")

    def test_refuses_missing_positive_prompt_placeholder(self):
        with self.assertRaisesRegex(RuntimeError, "missing the"):
            worker.apply_scene_prompts(
                {"12": {"class_type": "CLIPTextEncode", "inputs": {"text": "fixed prompt"}}},
                "A real scene prompt.", ""
            )

    def test_unwraps_gradio_video_component_response(self):
        result = [{
            "video": {"path": "/tmp/gradio/scene.mp4", "url": "/file=scene.mp4"},
            "subtitles": None,
        }, "enhanced prompt", 42, "25 frames (1.04s)"]
        self.assertEqual(worker.extract_gradio_video_path(result), "/tmp/gradio/scene.mp4")

    def test_unwraps_direct_gradio_filedata_response(self):
        self.assertEqual(
            worker.extract_gradio_video_path({"path": "/tmp/scene.mp4"}),
            "/tmp/scene.mp4",
        )

    def test_rejects_empty_gradio_video_response(self):
        with self.assertRaisesRegex(RuntimeError, "no downloadable video"):
            worker.extract_gradio_video_path([{"video": None}, "", 42, ""])


if __name__ == "__main__":
    unittest.main()
