import importlib.util
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest.mock import patch

SCRIPT = Path(__file__).with_name("download-wan21-models.py")
SPEC = importlib.util.spec_from_file_location("wan21_downloader", SCRIPT)
downloader = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(downloader)


class Wan21DownloaderTests(unittest.TestCase):
    def test_declares_only_public_starter_files(self):
        self.assertEqual(
            downloader.FILES["split_files/diffusion_models/wan2.1_t2v_1.3B_fp16.safetensors"],
            "diffusion_models/wan2.1_t2v_1.3B_fp16.safetensors",
        )
        self.assertIn(
            "split_files/text_encoders/umt5_xxl_fp8_e4m3fn_scaled.safetensors",
            downloader.FILES,
        )
        self.assertIn("split_files/vae/wan_2.1_vae.safetensors", downloader.FILES)

    def test_downloads_missing_files_into_comfy_model_folders(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            comfy = root / "ComfyUI"
            cache = comfy / "models" / ".wan21-download-cache"
            cache.mkdir(parents=True)
            fake_hub = types.SimpleNamespace()

            def fake_download(repo_id, filename, local_dir):
                self.assertEqual(repo_id, downloader.REPO_ID)
                source = Path(local_dir) / filename
                source.parent.mkdir(parents=True, exist_ok=True)
                source.write_bytes(b"model-bytes")
                return str(source)

            fake_hub.hf_hub_download = fake_download
            with patch.dict(sys.modules, {"huggingface_hub": fake_hub}):
                with patch.object(sys, "argv", ["download-wan21-models.py", "--comfy-dir", str(comfy)]):
                    downloader.main()

            for destination in downloader.FILES.values():
                installed = comfy / "models" / destination
                self.assertTrue(installed.is_file())
                self.assertEqual(installed.read_bytes(), b"model-bytes")


if __name__ == "__main__":
    unittest.main()
