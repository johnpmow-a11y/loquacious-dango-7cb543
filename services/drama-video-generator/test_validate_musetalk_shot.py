import importlib.util
import json
import tempfile
import unittest
import wave
from pathlib import Path

HERE = Path(__file__).resolve().parent
SPEC = importlib.util.spec_from_file_location("validate_musetalk_shot", HERE / "validate-musetalk-shot.py")
validator = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(validator)


class MuseTalkShotGateTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.audio = Path(self.temp.name) / "dialogue.wav"
        with wave.open(str(self.audio), "wb") as wav:
            wav.setnchannels(1)
            wav.setsampwidth(2)
            wav.setframerate(24000)
            wav.writeframes(b"\0\0" * 24000)

    def tearDown(self):
        self.temp.cleanup()

    def manifest(self, speakers=("Stanley",)):
        lines = []
        for i, speaker in enumerate(speakers):
            lines.append({
                "speaker": speaker,
                "start_seconds": float(i) * 0.1,
                "end_seconds": float(i) * 0.1 + 0.05,
            })
        return {"duration_seconds": 1.0, "dialogue": lines}

    def test_accepts_single_speaker_shot(self):
        result = validator.validate_manifest(self.manifest(), self.audio, 1.2)
        self.assertEqual(result["speaker"], "Stanley")

    def test_rejects_multi_speaker_shot(self):
        with self.assertRaisesRegex(ValueError, "single-speaker"):
            validator.validate_manifest(self.manifest(("Stanley", "Amara")), self.audio, 1.2)

    def test_rejects_audio_longer_than_video(self):
        with self.assertRaisesRegex(ValueError, "longer than the shot"):
            validator.validate_manifest(self.manifest(), self.audio, 0.5)

    def test_rejects_manifest_duration_mismatch(self):
        manifest = self.manifest()
        manifest["duration_seconds"] = 4.0
        with self.assertRaisesRegex(ValueError, "does not match"):
            validator.validate_manifest(manifest, self.audio, 1.2)

    def test_rejects_non_finite_dialogue_timing(self):
        manifest = self.manifest()
        manifest["dialogue"][0]["end_seconds"] = float("nan")
        with self.assertRaisesRegex(ValueError, "non-finite"):
            validator.validate_manifest(manifest, self.audio, 1.2)

    def test_rejects_dialogue_timing_beyond_wav(self):
        manifest = self.manifest()
        manifest["dialogue"][0]["end_seconds"] = 1.5
        with self.assertRaisesRegex(ValueError, "extends beyond"):
            validator.validate_manifest(manifest, self.audio, 2.0)

    def test_rejects_non_finite_video_duration(self):
        with self.assertRaisesRegex(ValueError, "finite and positive"):
            validator.validate_manifest(self.manifest(), self.audio, float("inf"))

    def test_rejects_overlapping_dialogue_timing(self):
        manifest = self.manifest(("Stanley", "Stanley"))
        manifest["dialogue"][1]["start_seconds"] = 0.01
        with self.assertRaisesRegex(ValueError, "overlapping"):
            validator.validate_manifest(manifest, self.audio, 1.2)


if __name__ == "__main__":
    unittest.main()
