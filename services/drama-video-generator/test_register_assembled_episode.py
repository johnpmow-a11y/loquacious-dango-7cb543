import importlib.util
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from subprocess import CompletedProcess

HERE = Path(__file__).resolve().parent
SPEC = importlib.util.spec_from_file_location("register_assembled_episode", HERE / "register-assembled-episode.py")
register = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(register)


class AssembledEpisodeRegistrationTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.video = Path(self.temp.name) / "episode.mp4"
        self.video.write_bytes(b"x" * 2048)

    def tearDown(self):
        self.temp.cleanup()

    def probe_result(self, tags=None, duration=600):
        return CompletedProcess([], 0, json.dumps({
            "format": {"duration": str(duration), "tags": tags or {
                "title": "Episode 006 — A New Beginning", "episode_number": "6", "date": "2026-12-07"
            }},
            "streams": [
                {"codec_type": "video", "codec_name": "h264", "width": 1080, "height": 1920},
                {"codec_type": "audio", "codec_name": "aac"}
            ]
        }), "")

    def test_validates_complete_ten_minute_hls_playlist_and_segments(self):
        hls = Path(self.temp.name) / "hls"
        hls.mkdir()
        (hls / "part-000.ts").write_bytes(b"x" * 2048)
        (hls / "part-001.ts").write_bytes(b"x" * 2048)
        playlist = hls / "index.m3u8"
        playlist.write_text(
            "#EXTM3U\n#EXT-X-VERSION:3\n#EXTINF:300.000,\npart-000.ts\n"
            "#EXTINF:300.000,\npart-001.ts\n#EXT-X-ENDLIST\n",
            encoding="utf-8",
        )
        segments = register.validate_hls_playlist(playlist, hls)
        self.assertEqual([item.name for item in segments], ["part-000.ts", "part-001.ts"])

    def test_rejects_incomplete_hls_runtime(self):
        hls = Path(self.temp.name) / "hls-short"
        hls.mkdir()
        (hls / "part-000.ts").write_bytes(b"x" * 2048)
        playlist = hls / "index.m3u8"
        playlist.write_text("#EXTM3U\n#EXTINF:599.000,\npart-000.ts\n#EXT-X-ENDLIST\n", encoding="utf-8")
        with self.assertRaisesRegex(RuntimeError, "not the complete 600-second"):
            register.validate_hls_playlist(playlist, hls)

    @patch.object(register, "run")
    def test_accepts_complete_tagged_ten_minute_portrait_mp4(self, mocked_run):
        mocked_run.side_effect = [self.probe_result(), CompletedProcess([], 0, "", "")]
        duration = register.inspect_video(self.video, 6, "A New Beginning", "2026-12-07")
        self.assertEqual(duration, 600)

    def test_supabase_free_object_limit_uses_decimal_50_mb(self):
        self.assertEqual(register.SUPABASE_FREE_OBJECT_LIMIT, 50_000_000)

    def test_rejects_file_above_active_single_object_limit_before_upload(self):
        with patch.object(register, "MAX_BYTES", 1024):
            with self.assertRaisesRegex(RuntimeError, "single-object limit"):
                register.inspect_video(self.video, 6, "A New Beginning", "2026-12-07")

    @patch.object(register, "run")
    def test_rejects_wrong_episode_metadata(self, mocked_run):
        mocked_run.return_value = self.probe_result({"title": "Wrong", "episode_number": "6", "date": "2026-12-07"})
        with self.assertRaisesRegex(RuntimeError, "title metadata"):
            register.inspect_video(self.video, 6, "A New Beginning", "2026-12-07")

    @patch.object(register, "run")
    def test_rejects_short_episode(self, mocked_run):
        mocked_run.return_value = self.probe_result(duration=598)
        with self.assertRaisesRegex(RuntimeError, "runtime"):
            register.inspect_video(self.video, 6, "A New Beginning", "2026-12-07")


if __name__ == "__main__":
    unittest.main()
