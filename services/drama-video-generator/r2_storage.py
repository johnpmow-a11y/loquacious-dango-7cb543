"""Private Cloudflare R2 object storage helpers for the drama worker.

R2 is enabled only when DRAMA_STORAGE_PROVIDER=r2 and all S3 credentials exist.
Supabase remains the default and continues serving legacy media.
"""
import os
from urllib.parse import urlparse

def enabled() -> bool:
    return (
        os.environ.get("DRAMA_STORAGE_PROVIDER", "supabase").lower() == "r2"
        and bool(os.environ.get("R2_ACCOUNT_ID") or os.environ.get("CLOUDFLARE_ACCOUNT_ID"))
        and bool(os.environ.get("R2_BUCKET_NAME"))
        and bool(os.environ.get("R2_ACCESS_KEY_ID"))
        and bool(os.environ.get("R2_SECRET_ACCESS_KEY"))
    )

def _client():
    if not enabled():
        raise RuntimeError("R2 storage is selected but its server-side credentials are incomplete.")
    import boto3
    account = os.environ.get("R2_ACCOUNT_ID") or os.environ["CLOUDFLARE_ACCOUNT_ID"]
    endpoint = os.environ.get("R2_ENDPOINT", f"https://{account}.r2.cloudflarestorage.com")
    parsed = urlparse(endpoint)
    if parsed.scheme != "https" or not parsed.netloc:
        raise RuntimeError("R2_ENDPOINT must be a valid HTTPS endpoint.")
    return boto3.client(
        "s3", endpoint_url=endpoint, region_name="auto",
        aws_access_key_id=os.environ["R2_ACCESS_KEY_ID"],
        aws_secret_access_key=os.environ["R2_SECRET_ACCESS_KEY"],
    )

def bucket() -> str:
    return os.environ["R2_BUCKET_NAME"]

def upload_file(path, object_key: str, content_type: str = "video/mp4") -> str:
    _client().upload_file(str(path), bucket(), object_key, ExtraArgs={"ContentType": content_type})
    return f"r2://{bucket()}/{object_key}"

def download_file(media_ref: str, destination) -> None:
    name, key = parse_ref(media_ref)
    _client().download_file(name, key, str(destination))

def parse_ref(media_ref: str):
    if not isinstance(media_ref, str) or not media_ref.startswith("r2://"):
        raise ValueError("Not an R2 media reference.")
    rest = media_ref[5:]
    name, sep, key = rest.partition("/")
    if not sep or name != bucket() or not key or ".." in key.split("/"):
        raise ValueError("Invalid R2 media reference.")
    return name, key
