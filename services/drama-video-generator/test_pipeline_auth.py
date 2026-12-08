import importlib.util
import json
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent


def load_script(name, filename):
    spec = importlib.util.spec_from_file_location(name, ROOT / filename)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


collector = load_script("aam_scene_collector", "collect-ready-episode-scenes.py")
finalizer = load_script("aam_episode_finalizer", "finalize-ready-episodes.py")
registrar = load_script("aam_episode_registrar", "register-assembled-episode.py")


class SupabasePipelineAuthenticationTests(unittest.TestCase):
    def test_new_secret_key_is_not_misrepresented_as_a_bearer_jwt(self):
        for headers in (
            collector.headers("sb_secret_example"),
            finalizer.headers("sb_secret_example"),
            registrar.api_headers("sb_secret_example"),
        ):
            with self.subTest(headers=headers):
                self.assertEqual(headers["apikey"], "sb_secret_example")
                self.assertNotIn("Authorization", headers)

    def test_legacy_service_role_jwt_keeps_bearer_authentication(self):
        key = "eyJhbGciOiJIUzI1NiJ9.payload.signature"
        header_builders = (
            collector.headers(key),
            finalizer.headers(key),
            registrar.api_headers(key),
        )
        for headers in header_builders:
            with self.subTest(headers=headers):
                self.assertEqual(headers["apikey"], key)
                self.assertEqual(headers["Authorization"], f"Bearer {key}")

    def test_finalizer_preserves_content_type_and_extra_headers(self):
        headers = finalizer.headers(
            "sb_secret_example", {"Prefer": "return=representation"}
        )
        self.assertEqual(headers["Content-Type"], "application/json")
        self.assertEqual(headers["Prefer"], "return=representation")

    def test_registrar_preserves_json_content_type(self):
        headers = registrar.api_headers("sb_secret_example")
        self.assertEqual(headers["Content-Type"], "application/json")

    def test_finalizer_accepts_new_queued_episodes_and_retrying_rendering_episodes(self):
        source = (ROOT / "finalize-ready-episodes.py").read_text(encoding="utf-8")
        self.assertGreaterEqual(source.count("production_status=in.(queued,rendering)"), 2)
        self.assertIn('"production_status": "assembling"', source)
        self.assertIn('"production_status": "rendering"', source)

    def test_wan_scene_timing_matches_the_600_second_episode_target(self):
        workflow = json.loads(
            (ROOT.parents[1] / "public" / "wan21-t2v-1.3b-api.json").read_text(encoding="utf-8")
        )
        video_node = next(node for node in workflow.values() if node.get("class_type") == "CreateVideo")
        latent_node = next(node for node in workflow.values() if node.get("class_type") == "EmptyHunyuanLatentVideo")
        fps = video_node["inputs"]["fps"]
        frames = latent_node["inputs"]["length"]
        self.assertAlmostEqual(fps, 14.985, places=6)
        self.assertEqual(frames, 81)
        self.assertAlmostEqual(frames / fps, 600.0 / 111.0, places=6)
        self.assertAlmostEqual(111 * frames / fps, 600.0, places=6)


if __name__ == "__main__":
    unittest.main()
