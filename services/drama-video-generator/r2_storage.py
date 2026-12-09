"""Private Cloudflare R2 object storage helpers for the drama worker.

R2 is enabled only when DRAMA_STORAGE_PROVIDER=r2 and all S3 credentials exist.
Supabase remains the default and continues serving legacy media.
"""
import os
from urllib.parse import urlparse

def enabled() -> bool:
    provider = os.environ.get("DRAMA_STORAGE_PROVIDER", "supabase").strip().lower()
    if provider != "r2":
        return False

    account = os.environ.get("R2_ACCOUNT_ID") or os.environ.get("CLOUDFLARE_ACCOUNT_ID")
    bucket_name = os.environ.get("R2_BUCKET_NAME")
    access_key = os.environ.get("R2_ACCESS_KEY_ID")
    secret_key = os.environ.get("R2_SECRET_ACCESS_KEY")
    endpoint = os.environ.get(
        "R2_ENDPOINT",
        f"https://{account}.r2.cloudflarestorage.com" if account else "",
    )
    parsed = urlparse(endpoint)
    if not all((account, bucket_name, access_key, secret_key)):
        raise RuntimeError("DRAMA_STORAGE_PROVIDER=r2, but required server-side R2 credentials are incomplete.")
    expected_host = f"{account}.r2.cloudflarestorage.com"
    if (not __import__("re").fullmatch(r"[a-fA-F0-9]{32}", account) or parsed.scheme != "https"
            or parsed.hostname != expected_host or parsed.username or parsed.password
            or parsed.path not in ("", "/") or parsed.query or parsed.fragment):
        raise RuntimeError("R2_ENDPOINT must be the HTTPS endpoint for the configured Cloudflare R2 account.")
    return True

def _client():
    if not enabled():
        raise RuntimeError("R2 storage is selected but its server-side credentials are incomplete.")
    import boto3
    account = os.environ.get("R2_ACCOUNT_ID") or os.environ["CLOUDFLARE_ACCOUNT_ID"]
    endpoint = os.environ.get("R2_ENDPOINT", f"https://{account}.r2.cloudflarestorage.com")
    parsed = urlparse(endpoint)
    if (parsed.scheme != "https" or parsed.hostname != f"{account}.r2.cloudflarestorage.com"
            or parsed.username or parsed.password or parsed.path not in ("", "/")
            or parsed.query or parsed.fragment):
        raise RuntimeError("R2_ENDPOINT must be the HTTPS endpoint for the configured Cloudflare R2 account.")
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

def download_file(media_ref: str, destination, max_bytes: int = 100 * 1024 * 1024) -> int:
    """Stream a private R2 object to disk with a hard size limit."""
    name, key = parse_ref(media_ref)
    response = _client().get_object(Bucket=name, Key=key)
    body = response["Body"]
    total = 0
    try:
        with open(destination, "xb") as target:
            for chunk in body.iter_chunks(chunk_size=1024 * 1024):
                if not chunk:
                    continue
                total += len(chunk)
                if total > max_bytes:
                    raise RuntimeError(f"{media_ref}: object exceeds the {max_bytes}-byte download limit.")
                target.write(chunk)
        if total == 0:
            raise RuntimeError(f"{media_ref}: downloaded object is empty.")
        return total
    except Exception:
        try:
            os.remove(destination)
        except FileNotFoundError:
            pass
        raise
    finally:
        body.close()

def parse_ref(media_ref: str):
    if not isinstance(media_ref, str) or not media_ref.startswith("r2://"):
        raise ValueError("Not an R2 media reference.")
    rest = media_ref[5:]
    name, sep, key = rest.partition("/")
    if not sep or name != bucket() or not key or ".." in key.split("/"):
        raise ValueError("Invalid R2 media reference.")
    return name, key
