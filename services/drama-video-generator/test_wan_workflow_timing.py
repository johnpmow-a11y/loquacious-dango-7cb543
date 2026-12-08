#!/usr/bin/env python3
"""Guard the Wan scene timing against the canonical 600-second episode runtime."""
from __future__ import annotations

import json
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parent
SCENE_COUNT = 111
EPISODE_SECONDS = 600.0


class WanWorkflowTimingTests(unittest.TestCase):
    def test_111_wan_scenes_total_exactly_ten_minutes(self):
        workflow = json.loads((ROOT / "wan21-t2v-1.3b-api.json").read_text(encoding="utf-8"))
        frames = int(workflow["6"]["inputs"]["length"])
        fps = float(workflow["10"]["inputs"]["fps"])
        self.assertGreater(frames, 0)
        self.assertGreater(fps, 0)
        total_seconds = frames / fps * SCENE_COUNT
        self.assertAlmostEqual(
            total_seconds,
            EPISODE_SECONDS,
            delta=0.001,
            msg=(
                f"{SCENE_COUNT} scenes at {frames} frames and {fps} fps "
                f"produce {total_seconds:.6f}s, not {EPISODE_SECONDS:.3f}s."
            ),
        )


if __name__ == "__main__":
    unittest.main()
