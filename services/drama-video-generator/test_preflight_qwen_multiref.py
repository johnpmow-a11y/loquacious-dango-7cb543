import importlib.util
import json
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

SCRIPT = Path(__file__).with_name("preflight-qwen-multiref.py")
SPEC = importlib.util.spec_from_file_location("qwen_multiref_preflight", SCRIPT)
preflight = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(preflight)


class QwenMultiReferencePreflightTests(unittest.TestCase):
    def test_declares_three_reference_inputs_and_model_components(self):
        self.assertIn("TextEncodeQwenImageEditPlus", preflight.REQUIRED_NODES)
        self.assertIn("FluxKontextImageScale", preflight.REQUIRED_NODES)
        self.assertIn("SaveImage", preflight.REQUIRED_NODES)
        self.assertGreaterEqual(len(preflight.REQUIRED_NODES), 10)
        self.assertEqual(len(preflight.MODEL_FILES), 3)
        self.assertEqual(
            {path for path, _ in preflight.MODEL_FILES},
            {
                "diffusion_models/qwen_image_edit_2509_fp8_e4m3fn.safetensors",
                "text_encoders/qwen_2.5_vl_7b_fp8_scaled.safetensors",
                "vae/qwen_image_vae.safetensors",
            },
        )
        self.assertEqual(preflight.RECOMMENDED_FREE_GIB, 30.0)

    def test_missing_models_and_gpu_never_report_ready(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / "scratch").mkdir()
            with patch.object(preflight, "read_gpu_inventory", return_value=[]):
                report = preflight.build_report(root / "ComfyUI", root / "scratch", None)
        self.assertFalse(report["ready_for_manual_smoke_test"])
        self.assertFalse(report["gpu"]["detected"])
        self.assertFalse(any(item["present"] for item in report["model_files"].values()))

    def test_ready_requires_every_model_gpu_and_registered_nodes(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            comfy = root / "ComfyUI"
            scratch = root / "scratch"
            scratch.mkdir()
            for relative, _ in preflight.MODEL_FILES:
                target = comfy / "models" / relative
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(b"x" * 1_100_000)
            with patch.object(preflight.shutil, "disk_usage", return_value=SimpleNamespace(total=40, used=1, free=40 * 1024**3)):
                with patch.object(preflight, "read_gpu_inventory", return_value=[{"name": "Test GPU", "total_vram_mib": 49152, "free_vram_mib": 45000}]):
                    with patch.object(preflight, "read_comfy_nodes", return_value=(True, [], None)):
                        report = preflight.build_report(comfy, scratch, "http://127.0.0.1:8188")
        self.assertTrue(report["ready_for_manual_smoke_test"])

    def test_missing_qwen_node_blocks_readiness(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            comfy = root / "ComfyUI"
            scratch = root / "scratch"
            scratch.mkdir()
            for relative, _ in preflight.MODEL_FILES:
                target = comfy / "models" / relative
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(b"x" * 1_100_000)
            with patch.object(preflight.shutil, "disk_usage", return_value=SimpleNamespace(total=40, used=1, free=40 * 1024**3)):
                with patch.object(preflight, "read_gpu_inventory", return_value=[{"name": "Test GPU", "total_vram_mib": 49152, "free_vram_mib": 45000}]):
                    with patch.object(preflight, "read_comfy_nodes", return_value=(False, ["TextEncodeQwenImageEditPlus"], None)):
                        report = preflight.build_report(comfy, scratch, "http://127.0.0.1:8188")
        self.assertFalse(report["ready_for_manual_smoke_test"])
        self.assertEqual(report["comfyui_nodes"]["missing"], ["TextEncodeQwenImageEditPlus"])

    def test_disk_readiness_is_reported_without_downloading(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / "scratch").mkdir()
            with patch.object(preflight.shutil, "disk_usage", return_value=SimpleNamespace(total=40, used=1, free=10 * 1024**3)):
                with patch.object(preflight, "read_gpu_inventory", return_value=[]):
                    report = preflight.build_report(root / "ComfyUI", root / "scratch", None)
        self.assertFalse(report["scratch_disk"]["enough_for_model_download"])
        self.assertFalse((root / "ComfyUI").exists())


if __name__ == "__main__":
    unittest.main()
