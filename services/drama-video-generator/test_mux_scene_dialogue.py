import importlib.util
import json
import unittest
from pathlib import Path
from unittest.mock import patch
import subprocess

SCRIPT = Path(__file__).with_name("mux-scene-dialogue.py")
SPEC = importlib.util.spec_from_file_location("aam_scene_mux", SCRIPT)
module = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(module)


class SceneMuxTests(unittest.TestCase):
    def test_rejects_dialogue_longer_than_shot_without_running_ffmpeg(self):
        video = subprocess.CompletedProcess([], 0, json.dumps({
            "format": {"duration": "4.0"},
            "streams": [{"codec_type": "video"}],
        }), "")
        audio = subprocess.CompletedProcess([], 0, json.dumps({
            "format": {"duration": "5.0"},
            "streams": [{"codec_type": "audio"}],
        }), "")
        with patch.object(module.subprocess, "run", side_effect=[video, audio]) as run:
            with self.assertRaisesRegex(RuntimeError, "Refusing to truncate speech"):
                module.mux(Path("shot.mp4"), Path("dialogue.wav"), Path("out.mp4"))
            self.assertEqual(run.call_count, 2)


if __name__ == "__main__":
    unittest.main()
