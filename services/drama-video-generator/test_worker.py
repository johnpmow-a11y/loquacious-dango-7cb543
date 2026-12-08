import importlib.util
import json
import os
import unittest
from tempfile import TemporaryDirectory
from unittest.mock import patch
from pathlib import Path

os.environ.setdefault("SUPABASE_URL", "https://example.supabase.co")
os.environ.setdefault("SUPABASE_SERVICE_ROLE_KEY", "test-only-not-a-real-key")

WORKER_PATH = Path(__file__).with_name("worker.py")
SPEC = importlib.util.spec_from_file_location("aam_drama_worker", WORKER_PATH)
worker = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(worker)




class SupabaseAuthenticationHeaderTests(unittest.TestCase):
    def test_new_secret_api_key_is_not_sent_as_bearer_jwt(self):
        headers = worker.supabase_auth_headers("sb_secret_test_key")
        self.assertEqual(headers, {"apikey": "sb_secret_test_key"})
        self.assertNotIn("Authorization", headers)

    def test_legacy_service_role_jwt_is_sent_as_bearer(self):
        key = "eyJhbGciOiJIUzI1NiJ9.payload.signature"
        headers = worker.supabase_auth_headers(key)
        self.assertEqual(headers["apikey"], key)
        self.assertEqual(headers["Authorization"], f"Bearer {key}")


class WorkerHeartbeatTests(unittest.TestCase):
    def test_worker_publishes_active_heartbeat_before_poll_and_stopped_on_exit(self):
        from pathlib import Path
        from tempfile import TemporaryDirectory
        from unittest.mock import MagicMock
        import sys

        class FakeResponse:
            ok = True
            def raise_for_status(self):
                return None

        posts = []
        def fake_post(url, **kwargs):
            posts.append((url, kwargs))
            return FakeResponse()

        with TemporaryDirectory() as tmp:
            with patch.object(worker, "COMFYUI_URL", "http://127.0.0.1:8188"), \
                 patch.object(worker, "WORKER_HEARTBEAT", Path(tmp) / "heartbeat"), \
                 patch.object(worker, "POLL_SECONDS", 0.05), \
                 patch.object(worker, "claim_job", return_value=None), \
                 patch.object(worker.requests, "get", return_value=FakeResponse()), \
                 patch.object(worker.SESSION, "post", side_effect=fake_post), \
                 patch.object(sys, "argv", ["worker.py", "--stop-after-seconds", "1"]):
                worker.main()

        statuses = [call[1]["json"]["status"] for call in posts]
        self.assertIn("active", statuses)
        self.assertEqual(statuses[-1], "stopped")
        self.assertTrue(all(call[1]["params"] == {"on_conflict": "worker_id"} for call in posts))
        self.assertTrue(all(call[1]["json"]["worker_id"] == worker.WORKER_ID for call in posts))


class MuseTalkWorkerIntegrationTests(unittest.TestCase):
    def test_missing_private_musetalk_config_leaves_video_unmodified(self):
        with TemporaryDirectory() as tmp, patch.dict(os.environ, {
            "DRAMA_MUSETALK_ROOT": "",
            "DRAMA_MUSETALK_UNET_MODEL": "",
            "DRAMA_MUSETALK_UNET_CONFIG": "",
        }):
            source = Path(tmp) / "scene.mp4"
            result, status = worker.apply_musetalk_if_configured({}, source, Path(tmp))
            self.assertEqual(result, source)
            self.assertEqual(status, "not_configured")

class AudioLayerWorkerManifestTests(unittest.TestCase):
    def test_resolves_only_assets_inside_configured_root(self):
        import json
        with TemporaryDirectory() as tmp:
            root = Path(tmp) / "assets"
            root.mkdir()
            (root / "market.wav").write_bytes(b"audio")
            work = Path(tmp) / "work"
            work.mkdir()
            job = {"audio_layers": [
                {"asset": "market.wav", "kind": "ambience", "volume": 0.12, "loop": True}
            ]}
            with patch.dict(os.environ, {"DRAMA_AUDIO_ASSET_ROOT": str(root)}):
                manifest = worker.build_audio_layers_manifest(job, work)
            data = json.loads(manifest.read_text(encoding="utf-8"))
            self.assertEqual(len(data["layers"]), 1)
            self.assertEqual(data["layers"][0]["kind"], "ambience")
            self.assertEqual(data["layers"][0]["file"], str((root / "market.wav").resolve()))

    def test_rejects_path_traversal_outside_asset_root(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp) / "assets"
            root.mkdir()
            work = Path(tmp) / "work"
            work.mkdir()
            outside = Path(tmp) / "private.wav"
            outside.write_bytes(b"audio")
            with patch.dict(os.environ, {"DRAMA_AUDIO_ASSET_ROOT": str(root)}):
                with self.assertRaisesRegex(RuntimeError, "escapes the configured asset directory"):
                    worker.build_audio_layers_manifest(
                        {"audio_layers": [{"asset": "../private.wav", "kind": "music"}]}, work
                    )

    def test_requires_asset_root_when_layers_are_queued(self):
        with TemporaryDirectory() as tmp, patch.dict(os.environ, {"DRAMA_AUDIO_ASSET_ROOT": ""}):
            with self.assertRaisesRegex(RuntimeError, "DRAMA_AUDIO_ASSET_ROOT is not configured"):
                worker.build_audio_layers_manifest(
                    {"audio_layers": [{"asset": "music.wav", "kind": "music"}]}, Path(tmp)
                )

    def test_explicit_sound_exclusions_override_catalogue_tag_matches(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp) / "assets"
            root.mkdir()
            for name in ("music.wav", "ambience.wav", "sfx.wav"):
                (root / name).write_bytes(b"audio")
            (root / "catalog.json").write_text(json.dumps({"assets": [
                {"asset": "music.wav", "kind": "music", "tags": ["music", "background music"]},
                {"asset": "ambience.wav", "kind": "ambience", "tags": ["ambience", "street ambience"]},
                {"asset": "sfx.wav", "kind": "sfx", "tags": ["sound effects", "footsteps"]},
            ]}), encoding="utf-8")
            work = Path(tmp) / "work"
            work.mkdir()
            job = {
                "prompt": "A young man walks along a busy street. No background music, no ambience and no sound effects.",
                "expected_duration_seconds": 5.4,
            }
            with patch.dict(os.environ, {"DRAMA_AUDIO_ASSET_ROOT": str(root)}):
                self.assertIsNone(worker.build_audio_layers_manifest(job, work))

    def test_remove_music_keeps_other_matching_audio_categories(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp) / "assets"
            root.mkdir()
            for name in ("music.wav", "ambience.wav"):
                (root / name).write_bytes(b"audio")
            (root / "catalog.json").write_text(json.dumps({"assets": [
                {"asset": "music.wav", "kind": "music", "tags": ["music"]},
                {"asset": "ambience.wav", "kind": "ambience", "tags": ["street ambience"]},
            ]}), encoding="utf-8")
            work = Path(tmp) / "work"
            work.mkdir()
            job = {"prompt": "Street ambience. Remove music.", "expected_duration_seconds": 5.4}
            with patch.dict(os.environ, {"DRAMA_AUDIO_ASSET_ROOT": str(root)}):
                manifest = worker.build_audio_layers_manifest(job, work)
            self.assertIsNotNone(manifest)
            payload = json.loads(manifest.read_text(encoding="utf-8"))
            self.assertEqual([layer["kind"] for layer in payload["layers"]], ["ambience"])

    def test_no_layers_keeps_existing_audio_flow(self):
        with TemporaryDirectory() as tmp:
            self.assertIsNone(worker.build_audio_layers_manifest({}, Path(tmp)))
            self.assertIsNone(worker.build_audio_layers_manifest({"audio_layers": []}, Path(tmp)))

    def test_rejects_invalid_mix_settings_before_video_render(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp) / "assets"
            root.mkdir()
            (root / "layer.wav").write_bytes(b"audio")
            work = Path(tmp) / "work"
            work.mkdir()
            invalid_layers = [
                {"asset": "layer.wav", "kind": "ambience", "volume": 0.6},
                {"asset": "layer.wav", "kind": "music", "start_seconds": 5.5},
                {"asset": "layer.wav", "kind": "sfx", "loop": True},
                {"asset": "layer.wav", "kind": "unknown"},
                {"asset": "layer.wav", "kind": "music", "volume": float("nan")},
            ]
            with patch.dict(os.environ, {"DRAMA_AUDIO_ASSET_ROOT": str(root)}):
                for layer in invalid_layers:
                    with self.subTest(layer=layer), self.assertRaises(RuntimeError):
                        worker.build_audio_layers_manifest(
                            {"audio_layers": [layer], "expected_duration_seconds": 5.4}, work
                        )

    def test_rejects_non_boolean_loop_before_video_render(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp) / "assets"
            root.mkdir()
            (root / "layer.wav").write_bytes(b"audio")
            work = Path(tmp) / "work"
            work.mkdir()
            with patch.dict(os.environ, {"DRAMA_AUDIO_ASSET_ROOT": str(root)}):
                with self.assertRaisesRegex(RuntimeError, "loop must be a JSON boolean"):
                    worker.build_audio_layers_manifest(
                        {"audio_layers": [{"asset": "layer.wav", "kind": "music", "loop": "yes"}],
                         "expected_duration_seconds": 5.4}, work
                    )



class AutomaticSoundDesignCatalogTests(unittest.TestCase):
    def test_selects_scene_matching_assets_without_manual_file_paths(self):
        import json
        with TemporaryDirectory() as tmp:
            root = Path(tmp) / "assets"
            root.mkdir()
            (root / "market-bed.wav").write_bytes(b"audio")
            (root / "footsteps.wav").write_bytes(b"audio")
            (root / "rain.wav").write_bytes(b"audio")
            (root / "catalog.json").write_text(json.dumps({"assets": [
                {"asset": "market-bed.wav", "kind": "ambience", "tags": ["market", "crowd"], "volume": 0.12, "loop": True},
                {"asset": "footsteps.wav", "kind": "sfx", "tags": ["walks", "footsteps"], "volume": 0.6, "loop": False},
                {"asset": "rain.wav", "kind": "ambience", "tags": ["rain"], "volume": 0.1, "loop": True}
            ]}), encoding="utf-8")
            work = Path(tmp) / "work"
            work.mkdir()
            job = {"location": "A busy outdoor market", "action": "Stanley walks through the crowd", "prompt": "Stanley walks through a busy market crowd; footsteps are heard."}
            with patch.dict(os.environ, {"DRAMA_AUDIO_ASSET_ROOT": str(root), "DRAMA_AUDIO_CATALOG": ""}):
                manifest = worker.build_audio_layers_manifest(job, work)
            layers = json.loads(manifest.read_text(encoding="utf-8"))["layers"]
            self.assertEqual([Path(x["file"]).name for x in layers], ["market-bed.wav", "footsteps.wav"])
            self.assertEqual([x["kind"] for x in layers], ["ambience", "sfx"])

    def test_does_not_add_sounds_when_no_scene_tags_match(self):
        import json
        with TemporaryDirectory() as tmp:
            root = Path(tmp) / "assets"
            root.mkdir()
            (root / "catalog.json").write_text(json.dumps({"assets": [
                {"asset": "rain.wav", "kind": "ambience", "tags": ["rain"]}
            ]}), encoding="utf-8")
            work = Path(tmp) / "work"
            work.mkdir()
            with patch.dict(os.environ, {"DRAMA_AUDIO_ASSET_ROOT": str(root), "DRAMA_AUDIO_CATALOG": ""}):
                self.assertIsNone(worker.build_audio_layers_manifest({"action": "Stanley reads a letter"}, work))

    def test_catalog_cannot_escape_trusted_asset_directory(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp) / "assets"
            root.mkdir()
            outside = Path(tmp) / "catalog.json"
            outside.write_text('{"assets":[]}', encoding="utf-8")
            work = Path(tmp) / "work"
            work.mkdir()
            with patch.dict(os.environ, {"DRAMA_AUDIO_ASSET_ROOT": str(root), "DRAMA_AUDIO_CATALOG": str(outside)}):
                with self.assertRaisesRegex(RuntimeError, "must be inside"):
                    worker.build_audio_layers_manifest({"action": "rain"}, work)

class FinalSceneSubtitlePreservationTests(unittest.TestCase):
    def test_final_normalization_uses_generated_srt_after_lipsync(self):
        with TemporaryDirectory() as tmp:
            source = Path(tmp) / "scene-lipsynced.mp4"
            output = Path(tmp) / "scene-final.mp4"
            subtitles = Path(tmp) / "scene.srt"
            subtitles.write_text("1\\n00:00:00,000 --> 00:00:01,000\\nHello\\n", encoding="utf-8")
            command = worker.build_final_normalize_command(source, output, subtitles)
            self.assertIn(str(subtitles), command)
            self.assertIn("1:0", command)
            self.assertIn("mov_text", command)
            self.assertIn("0:v:0", command)
            self.assertIn("0:a:0", command)

    def test_final_normalization_preserves_embedded_subtitles_when_no_srt_file(self):
        with TemporaryDirectory() as tmp:
            source = Path(tmp) / "scene.mp4"
            output = Path(tmp) / "scene-final.mp4"
            command = worker.build_final_normalize_command(source, output, Path(tmp) / "missing.srt")
            self.assertIn("0:s?", command)
            self.assertIn("mov_text", command)


class SubtitleStreamValidationTests(unittest.TestCase):
    def test_rejects_final_scene_when_required_subtitle_stream_is_missing(self):
        import json
        from types import SimpleNamespace
        payload = {"format": {"duration": "5.4"}, "streams": [
            {"codec_type": "video", "codec_name": "h264", "width": 480, "height": 832},
            {"codec_type": "audio", "codec_name": "aac"},
        ]}
        with patch.object(worker.subprocess, "run", return_value=SimpleNamespace(stdout=json.dumps(payload))):
            with self.assertRaisesRegex(RuntimeError, "lost its required subtitle track"):
                worker.validate_media(Path("scene.mp4"), require_subtitles=True)

    def test_accepts_final_scene_with_required_subtitle_stream(self):
        import json
        from types import SimpleNamespace
        payload = {"format": {"duration": "5.4"}, "streams": [
            {"codec_type": "video", "codec_name": "h264", "width": 480, "height": 832},
            {"codec_type": "audio", "codec_name": "aac"},
            {"codec_type": "subtitle", "codec_name": "mov_text"},
        ]}
        with patch.object(worker.subprocess, "run", return_value=SimpleNamespace(stdout=json.dumps(payload))):
            duration, codec = worker.validate_media(Path("scene.mp4"), require_subtitles=True)
        self.assertEqual(duration, 5.4)
        self.assertEqual(codec, "aac")


class ExpectedShotDurationTests(unittest.TestCase):
    def test_accepts_duration_inside_tolerance(self):
        worker.validate_expected_duration(7.6, 7.0)

    def test_rejects_duration_outside_tolerance(self):
        with self.assertRaisesRegex(RuntimeError, "does not match approved"):
            worker.validate_expected_duration(8.0, 7.0)

    def test_rejects_invalid_queued_target(self):
        with self.assertRaisesRegex(RuntimeError, "between 1 and 30"):
            worker.validate_expected_duration(5.0, 31)

    def test_rejects_non_finite_target(self):
        with self.assertRaisesRegex(RuntimeError, "finite number"):
            worker.validate_expected_duration(5.0, float("nan"))

    def test_rejects_non_finite_render_duration(self):
        with self.assertRaisesRegex(RuntimeError, "finite positive"):
            worker.validate_expected_duration(float("inf"), 5.0)

    def test_legacy_job_without_target_remains_supported(self):
        worker.validate_expected_duration(5.0, None)

class WorkerIdleShutdownTests(unittest.TestCase):
    def test_idle_shutdown_stops_after_configured_empty_queue_window(self):
        self.assertTrue(worker.idle_timeout_reached(600, 1000, 1600))

    def test_idle_shutdown_does_not_stop_before_window(self):
        self.assertFalse(worker.idle_timeout_reached(600, 1000, 1599.9))

    def test_zero_idle_timeout_keeps_existing_unbounded_idle_behavior(self):
        self.assertFalse(worker.idle_timeout_reached(0, 1000, 100000))


class WorkflowSceneDurationTests(unittest.TestCase):
    def make_workflow(self):
        return {
            "latent": {
                "class_type": "EmptyHunyuanLatentVideo",
                "inputs": {"width": 480, "height": 832, "length": 81, "batch_size": 1},
            },
            "video": {"class_type": "CreateVideo", "inputs": {"fps": 15}},
        }

    def test_sets_requested_two_to_five_second_clip_lengths(self):
        expected_frames = {2: 29, 3: 45, 4: 61, 5: 73}
        for seconds, frames in expected_frames.items():
            with self.subTest(seconds=seconds):
                result = worker.apply_scene_duration(self.make_workflow(), seconds)
                self.assertEqual(result["latent"]["inputs"]["length"], frames)

    def test_supports_ten_second_clip(self):
        result = worker.apply_scene_duration(self.make_workflow(), 10)
        self.assertEqual(result["latent"]["inputs"]["length"], 149)

    def test_sets_wan22_image_to_video_latent_length(self):
        workflow = {
            "latent": {
                "class_type": "Wan22ImageToVideoLatent",
                "inputs": {"width": 480, "height": 832, "length": 121, "batch_size": 1},
            },
            "video": {"class_type": "CreateVideo", "inputs": {"fps": 24}},
        }
        result = worker.apply_scene_duration(workflow, 5)
        self.assertEqual(result["latent"]["inputs"]["length"], 121)
        self.assertEqual(workflow["latent"]["inputs"]["length"], 121)

    def test_preserves_episode_shot_duration_at_existing_fps(self):
        result = worker.apply_scene_duration(self.make_workflow(), 600 / 111)
        self.assertEqual(result["latent"]["inputs"]["length"], 81)

    def test_does_not_mutate_original_workflow(self):
        source = self.make_workflow()
        result = worker.apply_scene_duration(source, 2)
        self.assertEqual(source["latent"]["inputs"]["length"], 81)
        self.assertEqual(result["latent"]["inputs"]["length"], 29)

    def test_rejects_invalid_target_duration(self):
        with self.assertRaisesRegex(RuntimeError, "between 1 and 30"):
            worker.apply_scene_duration(self.make_workflow(), 0.5)

    def test_rejects_workflow_without_supported_latent_length(self):
        with self.assertRaisesRegex(RuntimeError, "exactly one supported"):
            worker.apply_scene_duration({
                "video": {"class_type": "CreateVideo", "inputs": {"fps": 15}}
            }, 3)



class CharacterReferenceWorkerTests(unittest.TestCase):
    def test_attaches_project_scoped_reference_to_wan22_load_image(self):
        project_id = "22222222-2222-4222-8222-222222222222"
        png_bytes = bytes([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3])

        class ProjectResponse:
            def json(self):
                return [{"movie_project_id": project_id}]

        class DownloadResponse:
            content = png_bytes
            def raise_for_status(self):
                return None

        class UploadResponse:
            def raise_for_status(self):
                return None
            def json(self):
                return {"name": "stanley.png", "subfolder": "aam-references", "type": "input"}

        workflow = {
            "12": {"class_type": "LoadImage", "inputs": {"image": "{{DRAMA_REFERENCE_IMAGE}}"}},
            "11": {"class_type": "SaveVideo", "inputs": {"video": ["10", 0]}},
            "__drama_character_references": [{
                "character_name": "Stanley",
                "storage_path": f"admin/drama-character-references/{project_id}/stanley-123.png",
                "mime_type": "image/png",
            }],
        }
        with patch.object(worker, "api", return_value=ProjectResponse()) as db_api, \
             patch.object(worker.SESSION, "get", return_value=DownloadResponse()) as storage_get, \
             patch.object(worker.requests, "post", return_value=UploadResponse()) as comfy_upload:
            result = worker.attach_character_reference_image(
                workflow,
                {"episode_id": "11111111-1111-4111-8111-111111111111", "scene_number": 4},
            )

        self.assertNotIn("__drama_character_references", result)
        self.assertEqual(result["12"]["inputs"]["image"], "aam-references/stanley.png")
        self.assertEqual(workflow["12"]["inputs"]["image"], "{{DRAMA_REFERENCE_IMAGE}}")
        db_api.assert_called_once()
        storage_get.assert_called_once()
        comfy_upload.assert_called_once()

    def test_rejects_reference_from_another_movie_project(self):
        project_id = "22222222-2222-4222-8222-222222222222"
        workflow = {
            "12": {"class_type": "LoadImage", "inputs": {"image": "{{DRAMA_REFERENCE_IMAGE}}"}},
            "__drama_character_references": [{
                "character_name": "Stanley",
                "storage_path": "admin/drama-character-references/33333333-3333-4333-8333-333333333333/stanley.png",
                "mime_type": "image/png",
            }],
        }
        with patch.object(worker, "api", return_value=type("ProjectResponse", (), {"json": lambda self: [{"movie_project_id": project_id}]})()), \
             patch.object(worker.SESSION, "get") as storage_get:
            with self.assertRaisesRegex(RuntimeError, "does not belong"):
                worker.attach_character_reference_image(
                    workflow,
                    {"episode_id": "11111111-1111-4111-8111-111111111111", "scene_number": 4},
                )
        storage_get.assert_not_called()


class WorkflowValidationTests(unittest.TestCase):
    def test_accepts_project_scoped_reference_metadata(self):
        worker.validate_api_workflow({
            "12": {"class_type": "CLIPTextEncode", "inputs": {"text": "{{DRAMA_PROMPT}}"}},
            "75": {"class_type": "SaveVideo", "inputs": {"video": ["12", 0]}},
            "__drama_character_references": [{
                "character_name": "Stanley",
                "storage_path": "admin/drama-character-references/22222222-2222-4222-8222-222222222222/stanley.png",
                "mime_type": "image/png",
            }],
        })

    def test_accepts_comfyui_api_format(self):
        worker.validate_api_workflow({
            "12": {"class_type": "CLIPTextEncode", "inputs": {"text": "{{DRAMA_PROMPT}}"}},
            "75": {"class_type": "SaveVideo", "inputs": {"video": ["12", 0]}}
        })

    def test_rejects_unknown_provider_marker(self):
        with self.assertRaisesRegex(RuntimeError, "invalid node records"):
            worker.validate_api_workflow({"provider": "unknown"})

    def test_rejects_canvas_export(self):
        with self.assertRaisesRegex(RuntimeError, "canvas workflow"):
            worker.validate_api_workflow({"nodes": [{"id": 1, "type": "CLIPTextEncode"}]})

    def test_rejects_invalid_node_record(self):
        with self.assertRaisesRegex(RuntimeError, "invalid node records"):
            worker.validate_api_workflow({"12": {"inputs": {}}})

    def test_rejects_workflow_without_video_saver(self):
        with self.assertRaisesRegex(RuntimeError, "no recognized video-save node"):
            worker.validate_api_workflow({
                "12": {"class_type": "CLIPTextEncode", "inputs": {"text": "{{DRAMA_PROMPT}}"}}
            })

    def test_injects_scene_prompts(self):
        source = {
            "12": {"class_type": "CLIPTextEncode", "inputs": {"text": "{{DRAMA_PROMPT}}"}},
            "13": {"class_type": "CLIPTextEncode", "inputs": {"text": "{{DRAMA_NEGATIVE_PROMPT}}"}},
        }
        result = worker.apply_scene_prompts(source, "Stanley walks into the market.", "blurry")
        self.assertEqual(result["12"]["inputs"]["text"], "Stanley walks into the market.")
        self.assertEqual(result["13"]["inputs"]["text"], "blurry")
        self.assertEqual(source["12"]["inputs"]["text"], "{{DRAMA_PROMPT}}")

    def test_refuses_empty_scene_prompt(self):
        with self.assertRaisesRegex(RuntimeError, "empty positive prompt"):
            worker.apply_scene_prompts(
                {"12": {"class_type": "CLIPTextEncode", "inputs": {"text": "{{DRAMA_PROMPT}}"}}},
                "   ", ""
            )

    def test_refuses_missing_positive_prompt_placeholder(self):
        with self.assertRaisesRegex(RuntimeError, "missing the"):
            worker.apply_scene_prompts(
                {"12": {"class_type": "CLIPTextEncode", "inputs": {"text": "fixed prompt"}}},
                "A real scene prompt.", ""
            )


    def test_rejects_source_download_larger_than_disk_safety_limit(self):
        class FakeResponse:
            headers = {"Content-Length": str(10 * 1024 * 1024 + 1)}
            def __enter__(self):
                return self
            def __exit__(self, *args):
                return False
            def raise_for_status(self):
                return None

        with TemporaryDirectory() as directory:
            destination = Path(directory) / "oversized.mp4"
            with patch.dict(os.environ, {"DRAMA_MAX_SOURCE_BYTES": str(10 * 1024 * 1024)}):
                with patch.object(worker.requests, "get", return_value=FakeResponse()):
                    with self.assertRaisesRegex(RuntimeError, "temporary-download size limit"):
                        worker.download_comfy_output(
                            {"filename": "scene.mp4", "type": "output"}, destination
                        )
            self.assertFalse(destination.exists())



class ApprovedOpeningFrameWorkerTests(unittest.TestCase):
    PROJECT_ID = "22222222-2222-4222-8222-222222222222"
    EPISODE_ID = "11111111-1111-4111-8111-111111111111"
    FRAME_ID = "33333333-3333-4333-8333-333333333333"

    def workflow(self):
        return {
            "12": {"class_type": "LoadImage", "inputs": {"image": "{{DRAMA_APPROVED_OPENING_FRAME}}"}},
            "11": {"class_type": "SaveVideo", "inputs": {"video": ["10", 0]}},
            "__drama_approved_opening_frame": {
                "frame_id": self.FRAME_ID,
                "scene_characters": ["Stanley", "Amara"],
            },
        }

    def project_data(self):
        return {
            "characters": {name: {"name": name} for name in ("Stanley", "Amara")},
            "character_references": {
                name: {
                    "storage_path": f"admin/drama-character-references/{self.PROJECT_ID}/{name.lower()}.png",
                    "mime_type": "image/png",
                }
                for name in ("Stanley", "Amara")
            },
        }

    def frame_row(self, status="approved"):
        return {
            "id": self.FRAME_ID,
            "movie_project_id": self.PROJECT_ID,
            "episode_id": self.EPISODE_ID,
            "scene_number": 4,
            "opening_frame_path": f"admin/drama-opening-frames/{self.PROJECT_ID}/scene-4.png",
            "reference_manifest": [
                {
                    "character_name": name,
                    "storage_path": f"admin/drama-character-references/{self.PROJECT_ID}/{name.lower()}.png",
                    "mime_type": "image/png",
                    "character_bible": {"name": name},
                }
                for name in ("Stanley", "Amara")
            ],
            "status": status,
        }

    def test_no_approval_metadata_leaves_legacy_workflow_unchanged(self):
        source = {"12": {"class_type": "LoadImage", "inputs": {"image": "{{DRAMA_REFERENCE_IMAGE}}"}}}
        self.assertEqual(worker.attach_approved_opening_frame(source, {}), source)

    def test_rejects_frame_that_is_not_approved(self):
        class Response:
            def json(self):
                return [self_row]
        self_row = self.frame_row("pending")
        with patch.object(worker, "api", return_value=Response()):
            with self.assertRaisesRegex(RuntimeError, "has not received administrator approval"):
                worker.attach_approved_opening_frame(self.workflow(), {
                    "episode_id": self.EPISODE_ID, "scene_number": 4
                })

    def test_attaches_only_approved_project_episode_scene_matched_group_frame(self):
        png = bytes([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3])
        class JsonResponse:
            def __init__(self, data): self.data = data
            def json(self): return self.data
        class DownloadResponse:
            content = png
            def raise_for_status(self): pass
        class UploadResponse:
            def raise_for_status(self): pass
            def json(self): return {"name": "approved.png", "subfolder": "aam-opening-frames"}
        with patch.object(worker, "api", side_effect=[
            JsonResponse([self.frame_row()]),
            JsonResponse([{"movie_project_id": self.PROJECT_ID}]),
            JsonResponse([{"project_data": self.project_data()}]),
        ]), patch.object(worker.SESSION, "get", return_value=DownloadResponse()), \
             patch.object(worker.requests, "post", return_value=UploadResponse()) as upload:
            result = worker.attach_approved_opening_frame(self.workflow(), {
                "episode_id": self.EPISODE_ID, "scene_number": 4
            })
        self.assertNotIn("__drama_approved_opening_frame", result)
        self.assertEqual(result["12"]["inputs"]["image"], "aam-opening-frames/approved.png")
        self.assertEqual(upload.call_args.kwargs["files"]["image"][2], "image/png")


    def test_rejects_approved_frame_when_saved_character_reference_has_changed(self):
        class JsonResponse:
            def __init__(self, data): self.data = data
            def json(self): return self.data
        changed = self.project_data()
        changed["character_references"]["Amara"]["storage_path"] = (
            f"admin/drama-character-references/{self.PROJECT_ID}/new-amara.png"
        )
        with patch.object(worker, "api", side_effect=[
            JsonResponse([self.frame_row()]),
            JsonResponse([{"movie_project_id": self.PROJECT_ID}]),
            JsonResponse([{"project_data": changed}]),
        ]), patch.object(worker.SESSION, "get") as storage_get:
            with self.assertRaisesRegex(RuntimeError, "identity.*stale|no longer matches"):
                worker.attach_approved_opening_frame(self.workflow(), {
                    "episode_id": self.EPISODE_ID, "scene_number": 4
                })
        storage_get.assert_not_called()

    def test_rejects_wrong_scene_before_downloading_frame(self):
        class Response:
            def json(self): return [self_row]
        self_row = self.frame_row()
        with patch.object(worker, "api", return_value=Response()):
            with self.assertRaisesRegex(RuntimeError, "different scene number"):
                worker.attach_approved_opening_frame(self.workflow(), {
                    "episode_id": self.EPISODE_ID, "scene_number": 5
                })

    def test_rejects_duplicate_or_empty_scene_cast(self):
        source = self.workflow()
        source["__drama_approved_opening_frame"]["scene_characters"] = ["Stanley", "stanley"]
        with self.assertRaisesRegex(RuntimeError, "empty or duplicated"):
            worker.attach_approved_opening_frame(source, {})



if __name__ == "__main__":
    unittest.main()

class BundledWanWorkflowTests(unittest.TestCase):
    def test_bundled_portrait_wan_workflow_is_worker_compatible(self):
        import json
        workflow_path = Path(__file__).with_name("wan21-t2v-1.3b-api.json")
        workflow = json.loads(workflow_path.read_text(encoding="utf-8"))
        worker.validate_api_workflow(workflow)
        self.assertEqual(workflow["1"]["class_type"], "UNETLoader")
        self.assertEqual(workflow["1"]["inputs"]["unet_name"], "wan2.1_t2v_1.3B_fp16.safetensors")
        self.assertEqual(workflow["6"]["inputs"]["width"], 480)
        self.assertEqual(workflow["6"]["inputs"]["height"], 832)
        self.assertEqual(workflow["6"]["inputs"]["length"], 81)
        self.assertEqual(workflow["10"]["class_type"], "CreateVideo")
        self.assertEqual(workflow["11"]["class_type"], "SaveVideo")
        injected = worker.apply_scene_prompts(
            workflow,
            "A young Stanley walks through a crowded village market at dawn.",
            "still image, frozen motion, subtitles, watermark"
        )
        self.assertEqual(
            injected["4"]["inputs"]["text"],
            "A young Stanley walks through a crowded village market at dawn."
        )
        self.assertEqual(
            injected["5"]["inputs"]["text"],
            "still image, frozen motion, subtitles, watermark"
        )
        self.assertIn("{{DRAMA_PROMPT}}", workflow["4"]["inputs"]["text"])




class BundledWanModelConsistencyTests(unittest.TestCase):
    def test_workflow_checkpoint_names_match_downloader_destinations(self):
        import importlib.util
        import json

        workflow = json.loads(
            Path(__file__).with_name("wan21-t2v-1.3b-api.json").read_text(encoding="utf-8")
        )
        downloader_path = Path(__file__).with_name("download-wan21-models.py")
        spec = importlib.util.spec_from_file_location("wan21_downloader_for_workflow_test", downloader_path)
        downloader = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(downloader)

        self.assertEqual(
            workflow["1"]["inputs"]["unet_name"],
            Path(downloader.FILES["split_files/diffusion_models/wan2.1_t2v_1.3B_fp16.safetensors"]).name,
        )
        self.assertEqual(
            workflow["2"]["inputs"]["clip_name"],
            Path(downloader.FILES["split_files/text_encoders/umt5_xxl_fp8_e4m3fn_scaled.safetensors"]).name,
        )
        self.assertEqual(
            workflow["3"]["inputs"]["vae_name"],
            Path(downloader.FILES["split_files/vae/wan_2.1_vae.safetensors"]).name,
        )


class SceneAudioPreflightTests(unittest.TestCase):
    def _mock_tts(self, seconds):
        import json
        import wave
        durations = seconds if isinstance(seconds, list) else [seconds]
        calls = {"count": 0}
        def run(command, **kwargs):
            duration = durations[min(calls["count"], len(durations) - 1)]
            calls["count"] += 1
            output_dir = Path(command[command.index("--output-dir") + 1])
            scene_id = "scene-1"
            wav_path = output_dir / f"{scene_id}.wav"
            with wave.open(str(wav_path), "wb") as audio:
                audio.setnchannels(1)
                audio.setsampwidth(2)
                audio.setframerate(16000)
                audio.writeframes(b"\x00\x00" * int(16000 * duration))
            (output_dir / f"{scene_id}.srt").write_text(
                "1\n00:00:00,000 --> 00:00:00,500\nHello\n",
                encoding="utf-8",
            )
            (output_dir / f"{scene_id}.dialogue-timing.json").write_text(
                json.dumps({"scene_id": scene_id, "duration_seconds": duration}),
                encoding="utf-8",
            )
            return None
        return run

    def test_synthesizes_and_validates_dialogue_before_render(self):
        with TemporaryDirectory() as tmp, patch.object(worker, "OUT", Path(tmp)), patch.dict(os.environ, {"DRAMA_TTS_PYTHON": "python"}), patch("subprocess.run", side_effect=self._mock_tts(1.25)) as run_tts:
            result = worker.preflight_scene_audio({
                "scene_id": "scene-1",
                "scene_number": 1,
                "expected_duration_seconds": 5.4,
                "dialogue": [{"speaker": "Stanley", "text": "We should go now.", "voice": "am_michael"}],
                "audio_layers": []
            }, "job-1")
            self.assertEqual(result, Path(tmp) / "job-1.audio")
            self.assertTrue((result / "scene-1.wav").is_file())
            self.assertTrue((result / "scene-1.srt").is_file())
            self.assertEqual(run_tts.call_count, 1)
            command = run_tts.call_args.args[0]
            self.assertIn("generate-dialogue-audio.py", command[1])
            self.assertIn("--input", command)
            self.assertIn("--output-dir", command)

    def test_corrects_dialogue_speed_once_and_persists_the_safe_speed(self):
        job = {
            "scene_id": "scene-1",
            "scene_number": 1,
            "expected_duration_seconds": 5.4,
            "dialogue": [{"speaker": "Stanley", "text": "We should go now.", "voice": "am_michael", "speed": 1.0}],
            "audio_layers": []
        }
        with TemporaryDirectory() as tmp, patch.object(worker, "OUT", Path(tmp)), patch.dict(os.environ, {"DRAMA_TTS_PYTHON": "python"}), patch("subprocess.run", side_effect=self._mock_tts([7.0, 5.2])) as run_tts, patch.object(worker, "update_job") as persist:
            worker.preflight_scene_audio(job, "job-speed")
            self.assertEqual(run_tts.call_count, 2)
            self.assertGreater(job["dialogue"][0]["speed"], 1.0)
            self.assertLessEqual(job["dialogue"][0]["speed"], 1.5)
            persist.assert_called_once_with("job-speed", {"dialogue": job["dialogue"]})

    def test_rejects_overlong_dialogue_before_gpu_render(self):
        with TemporaryDirectory() as tmp, patch.object(worker, "OUT", Path(tmp)), patch.dict(os.environ, {"DRAMA_TTS_PYTHON": "python"}), patch("subprocess.run", side_effect=self._mock_tts(2.0)):
            with self.assertRaisesRegex(RuntimeError, "no GPU render was started"):
                worker.preflight_scene_audio({
                    "scene_id": "scene-1",
                    "scene_number": 1,
                    "expected_duration_seconds": 1.0,
                    "dialogue": [{"speaker": "Stanley", "text": "A long line.", "voice": "am_michael"}],
                    "audio_layers": []
                }, "job-2")

    def test_missing_sound_asset_fails_before_tts_or_gpu_render(self):
        with TemporaryDirectory() as tmp, patch.object(worker, "OUT", Path(tmp)), patch.dict(os.environ, {"DRAMA_AUDIO_ASSET_ROOT": str(Path(tmp) / "empty-assets")}), patch("subprocess.run") as run_tts:
            with self.assertRaisesRegex(RuntimeError, "asset is missing"):
                worker.preflight_scene_audio({
                    "scene_id": "scene-1",
                    "scene_number": 1,
                    "expected_duration_seconds": 5.4,
                    "dialogue": [{"speaker": "Stanley", "text": "We should go now.", "voice": "am_michael"}],
                    "audio_layers": [{"asset": "missing.wav", "kind": "music"}]
                }, "job-3")
            run_tts.assert_not_called()
