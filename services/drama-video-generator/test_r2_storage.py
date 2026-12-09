import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import r2_storage


class FakeBody:
    def __init__(self, chunks):
        self.chunks = chunks
        self.closed = False

    def iter_chunks(self, chunk_size):
        return iter(self.chunks)

    def close(self):
        self.closed = True


class FakeClient:
    def __init__(self, body):
        self.body = body

    def get_object(self, **kwargs):
        self.kwargs = kwargs
        return {"Body": self.body}


class R2StorageTests(unittest.TestCase):
    def test_supabase_remains_default_provider(self):
        with patch.dict(os.environ, {}, clear=True):
            self.assertFalse(r2_storage.enabled())

    def test_selected_r2_requires_complete_credentials(self):
        with patch.dict(os.environ, {"DRAMA_STORAGE_PROVIDER": "r2"}, clear=True):
            with self.assertRaisesRegex(RuntimeError, "credentials are incomplete"):
                r2_storage.enabled()

    def test_selected_r2_rejects_insecure_endpoint(self):
        values = {
            "DRAMA_STORAGE_PROVIDER": "r2",
            "R2_ACCOUNT_ID": "1234567890abcdef1234567890abcdef",
            "R2_BUCKET_NAME": "private-bucket",
            "R2_ACCESS_KEY_ID": "access",
            "R2_SECRET_ACCESS_KEY": "secret",
            "R2_ENDPOINT": "http://1234567890abcdef1234567890abcdef.r2.cloudflarestorage.com",
        }
        with patch.dict(os.environ, values, clear=True):
            with self.assertRaisesRegex(RuntimeError, "configured Cloudflare R2 account"):
                r2_storage.enabled()

    def test_selected_r2_rejects_secure_but_untrusted_endpoint(self):
        values = {
            "DRAMA_STORAGE_PROVIDER": "r2",
            "R2_ACCOUNT_ID": "1234567890abcdef1234567890abcdef",
            "R2_BUCKET_NAME": "private-bucket",
            "R2_ACCESS_KEY_ID": "access",
            "R2_SECRET_ACCESS_KEY": "secret",
            "R2_ENDPOINT": "https://attacker.example",
        }
        with patch.dict(os.environ, values, clear=True):
            with self.assertRaisesRegex(RuntimeError, "configured Cloudflare R2 account"):
                r2_storage.enabled()

    def test_selected_r2_accepts_complete_secure_configuration(self):
        values = {
            "DRAMA_STORAGE_PROVIDER": "r2",
            "R2_ACCOUNT_ID": "1234567890abcdef1234567890abcdef",
            "R2_BUCKET_NAME": "private-bucket",
            "R2_ACCESS_KEY_ID": "access",
            "R2_SECRET_ACCESS_KEY": "secret",
            "R2_ENDPOINT": "https://1234567890abcdef1234567890abcdef.r2.cloudflarestorage.com",
        }
        with patch.dict(os.environ, values, clear=True):
            self.assertTrue(r2_storage.enabled())

    def test_parse_ref_requires_configured_bucket_and_valid_key(self):
        with patch.dict(os.environ, {"R2_BUCKET_NAME": "private-bucket"}):
            self.assertEqual(
                r2_storage.parse_ref("r2://private-bucket/admin/scene.mp4"),
                ("private-bucket", "admin/scene.mp4"),
            )
            for value in (
                "r2://other-bucket/admin/scene.mp4",
                "r2://private-bucket/",
                "r2://private-bucket/admin/../secret",
                "https://example.invalid/scene.mp4",
            ):
                with self.subTest(value=value), self.assertRaises(ValueError):
                    r2_storage.parse_ref(value)

    def test_download_streams_object_and_closes_body(self):
        body = FakeBody([b"a" * 512, b"b" * 512])
        client = FakeClient(body)
        with patch.dict(os.environ, {"R2_BUCKET_NAME": "private-bucket"}), \
             patch.object(r2_storage, "_client", return_value=client), \
             tempfile.TemporaryDirectory() as directory:
            destination = Path(directory) / "scene.mp4"
            size = r2_storage.download_file(
                "r2://private-bucket/admin/scene.mp4", destination, max_bytes=1024
            )
            self.assertEqual(size, 1024)
            self.assertEqual(destination.stat().st_size, 1024)
            self.assertEqual(client.kwargs, {"Bucket": "private-bucket", "Key": "admin/scene.mp4"})
            self.assertTrue(body.closed)

    def test_download_size_limit_removes_partial_file(self):
        body = FakeBody([b"x" * 700, b"y" * 400])
        with patch.dict(os.environ, {"R2_BUCKET_NAME": "private-bucket"}), \
             patch.object(r2_storage, "_client", return_value=FakeClient(body)), \
             tempfile.TemporaryDirectory() as directory:
            destination = Path(directory) / "too-large.mp4"
            with self.assertRaisesRegex(RuntimeError, "exceeds"):
                r2_storage.download_file(
                    "r2://private-bucket/admin/large.mp4", destination, max_bytes=1024
                )
            self.assertFalse(destination.exists())
            self.assertTrue(body.closed)


if __name__ == "__main__":
    unittest.main()
