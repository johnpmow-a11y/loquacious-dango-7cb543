#!/usr/bin/env python3
"""Guard the Wan scene timing against the canonical 600-second episode runtime."""
from __future__ import annotations

import importlib.util
import json
import os
import unittest
from pathlib import Path

os.environ.setdefault("SUPABASE_URL", "https://example.supabase.co")
os.environ.setdefault("SUPABASE_SERVICE_ROLE_KEY", "test-only-not-a-real-key")
WORKER_SPEC = importlib.util.spec_from_file_location("aam_drama_worker_timing", Path(__file__).with_name("worker.py"))
worker = importlib.util.module_from_spec(WORKER_SPEC)
WORKER_SPEC.loader.exec_module(worker)


ROOT = Path(__file__).resolve().parent
SCENE_COUNT = 111
EPISODE_SECONDS = 600.0


class WanWorkflowTimingTests(unittest.TestCase):
    def test_111_wan_scenes_total_exactly_ten_minutes(self):
        workflow = json.loads((ROOT / "wan21-t2v-1.3b-api.json").read_text(encoding="utf-8"))
        adjusted = worker.apply_scene_duration(workflow, EPISODE_SECONDS / SCENE_COUNT)
        latent = next(node for node in adjusted.values() if node.get("class_type") == "EmptyHunyuanLatentVideo")
        create_video = next(node for node in adjusted.values() if node.get("class_type") == "CreateVideo")
        frames = int(latent["inputs"]["length"])
        fps = float(create_video["inputs"]["fps"])
        self.assertGreater(frames, 0)
        self.assertGreater(fps, 0)
        total_seconds = frames / fps * SCENE_COUNT
        self.assertAlmostEqual(total_seconds, EPISODE_SECONDS, delta=0.001)

    def test_wan21_and_wan22_fps_are_adjusted_to_exact_scene_duration(self):
        target = EPISODE_SECONDS / SCENE_COUNT
        for filename, latent_type in (
            ("wan21-t2v-1.3b-api.json", "EmptyHunyuanLatentVideo"),
            ("wan22-ti2v-5b-i2v-api.json", "Wan22ImageToVideoLatent"),
        ):
            source = json.loads((ROOT / filename).read_text(encoding="utf-8"))
            for requested in (1.0, 2.5, target, 10.0, 30.0):
                adjusted = worker.apply_scene_duration(source, requested)
                latent = next(node for node in adjusted.values() if node.get("class_type") == latent_type)
                create_video = next(node for node in adjusted.values() if node.get("class_type") == "CreateVideo")
                frames = int(latent["inputs"]["length"])
                actual = frames / float(create_video["inputs"]["fps"])
                self.assertAlmostEqual(actual, requested, delta=1e-9, msg=f"{filename} target={requested}")
                if filename == "wan22-ti2v-5b-i2v-api.json" and abs(requested - target) < 1e-9:
                    self.assertEqual(frames, 121, "Keep the tested Wan 2.2 5B template length for the standard scene.")


if __name__ == "__main__":
    unittest.main()
