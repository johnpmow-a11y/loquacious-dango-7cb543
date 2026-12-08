import ast
import json
import re
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]


class GpuRunnerNotebookTests(unittest.TestCase):
    def test_gpu_notebooks_are_valid_and_code_cells_parse(self):
        for name in ("kaggle-drama-gpu-runner.ipynb", "colab-drama-gpu-runner.ipynb"):
            with self.subTest(notebook=name):
                path = ROOT / name
                notebook = json.loads(path.read_text(encoding="utf-8"))
                self.assertEqual(notebook.get("nbformat"), 4)
                self.assertTrue(notebook.get("cells"))
                for index, cell in enumerate(notebook["cells"]):
                    if cell.get("cell_type") == "code":
                        source = "".join(cell.get("source", []))
                        if source.strip():
                            ast.parse(source, filename=f"{name}:cell-{index}")

    def test_audiovisual_smoke_output_matches_finalizer_naming(self):
        finalizer = (ROOT / "finalize-dialogue-scene.py").read_text(encoding="utf-8")
        self.assertIn('output = args.output_dir / f"{scene_id}-final.mp4"', finalizer)

        for name in ("kaggle-drama-gpu-runner.ipynb", "colab-drama-gpu-runner.ipynb"):
            with self.subTest(notebook=name):
                notebook = json.loads((ROOT / name).read_text(encoding="utf-8"))
                source = "\n".join(
                    "".join(cell.get("source", []))
                    for cell in notebook["cells"]
                    if cell.get("cell_type") == "code"
                    and "finalize-dialogue-scene.py" in "".join(cell.get("source", []))
                )
                scene = re.search(r"'scene_id'\s*:\s*'(wan-(?:kaggle|colab)-audiovisual-smoke)'", source)
                output = re.search(r"muxed\s*=\s*mux_dir\s*/\s*'([^']+)'", source)
                self.assertIsNotNone(scene)
                self.assertIsNotNone(output)
                self.assertEqual(output.group(1), f"{scene.group(1)}-final.mp4")
                self.assertIn("ffprobe", source)
                self.assertIn("ffmpeg", source)

    def test_kaggle_worker_uses_ten_hour_session_cap(self):
        notebook = json.loads((ROOT / "kaggle-drama-gpu-runner.ipynb").read_text(encoding="utf-8"))
        source = "\\n".join("".join(cell.get("source", [])) for cell in notebook["cells"])
        self.assertIn("DRAMA_STOP_AFTER_SECONDS': '36000'", source)
        self.assertIn("up to ten hours", source)
        worker_cell = next("".join(cell.get("source", [])) for cell in notebook["cells"] if cell.get("cell_type") == "code" and "DRAMA_STOP_AFTER_SECONDS" in "".join(cell.get("source", [])))
        self.assertIn("'--stop-after-seconds', '36000'", worker_cell)
        self.assertNotIn("'--stop-after-seconds', '14400'", worker_cell)


    def test_kaggle_supabase_auth_preflight_runs_before_gpu_model_downloads(self):
        notebook = json.loads((ROOT / "kaggle-drama-gpu-runner.ipynb").read_text(encoding="utf-8"))
        cells = notebook["cells"]
        preflight_index = next(i for i, cell in enumerate(cells) if "SUPABASE CONNECTION VERIFIED" in "".join(cell.get("source", [])))
        gpu_index = next(i for i, cell in enumerate(cells) if "kaggle-runtime-preflight.py" in "".join(cell.get("source", [])))
        self.assertLess(preflight_index, gpu_index)
        preflight = "".join(cells[preflight_index].get("source", []))
        self.assertIn("ftwhcqrtmfxdzokmudvu", preflight)
        self.assertIn("aam_drama_worker_heartbeats", preflight)
        self.assertIn("sb_secret_", preflight)
        self.assertNotIn("print(service_role_key)", preflight)

    def test_colab_runner_uses_colab_paths_and_never_claims_queue_jobs(self):
        notebook = json.loads((ROOT / "colab-drama-gpu-runner.ipynb").read_text(encoding="utf-8"))
        source = "\n".join(
            "".join(cell.get("source", []))
            for cell in notebook["cells"]
            if cell.get("cell_type") == "code"
        )
        self.assertIn("/content/loquacious-dango-7cb543", source)
        self.assertIn("/content/wan-smoke-test.mp4", source)
        self.assertNotIn("RUN_SCENE_WORKER", source)
        self.assertNotIn("SUPABASE_SERVICE_ROLE_KEY", source)
        self.assertNotIn("aam_claim_drama_generation_job", source)
        self.assertIn("files.download(str(muxed))", source)


if __name__ == "__main__":
    unittest.main()
