import importlib.util
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest.mock import patch

SCRIPT = Path(__file__).with_name("download-wan22-ti2v-models.py")
SPEC = importlib.util.spec_from_file_location("wan22_downloader", SCRIPT)
downloader = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(downloader)


class Wan22Ti2vDownloaderTests(unittest.TestCase):
    def test_declares_hybrid_diffusion_text_encoder_and_vae(self):
        self.assertEqual(len(downloader.MODEL_FILES), 3)
        destinations = {entry[2] for entry in downloader.MODEL_FILES}
        self.assertIn("diffusion_models/wan2.2_ti2v_5B_fp16.safetensors", destinations)
        self.assertIn("text_encoders/umt5_xxl_fp8_e4m3fn_scaled.safetensors", destinations)
        self.assertIn("vae/wan2.2_vae.safetensors", destinations)

    def test_downloads_missing_files_into_comfy_model_folders(self):
        with tempfile.TemporaryDirectory() as temp:
            comfy = Path(temp) / "ComfyUI"
            calls = []
            fake_hub = types.SimpleNamespace()

            def fake_download(repo_id, filename, local_dir):
                calls.append((repo_id, filename))
                source = Path(local_dir) / filename
                source.parent.mkdir(parents=True, exist_ok=True)
                source.write_bytes(b"model-bytes" * 100000)
                return str(source)

            fake_hub.hf_hub_download = fake_download
            with patch.dict(sys.modules, {"huggingface_hub": fake_hub}):
                with patch.object(sys, "argv", [
                    "download-wan22-ti2v-models.py", "--comfy-dir", str(comfy),
                    "--min-free-gib", "0"
                ]):
                    downloader.main()

            self.assertEqual(len(calls), 3)
            for _, _, destination in downloader.MODEL_FILES:
                installed = comfy / "models" / destination
                self.assertTrue(installed.is_file())
                self.assertEqual(installed.stat().st_size, len(b"model-bytes" * 100000))

    def test_refuses_download_when_disk_space_is_below_preflight_threshold(self):
        with tempfile.TemporaryDirectory() as temp:
            comfy = Path(temp) / "ComfyUI"
            usage = types.SimpleNamespace(free=1024 ** 3)
            with patch.object(downloader.shutil, "disk_usage", return_value=usage):
                with patch.object(sys, "argv", [
                    "download-wan22-ti2v-models.py", "--comfy-dir", str(comfy)
                ]):
                    with self.assertRaisesRegex(RuntimeError, "requires at least"):
                        downloader.main()


if __name__ == "__main__":
    unittest.main()
