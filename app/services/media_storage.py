"""
Where review cuts and their proxies are kept (epic #252, issue #236).

Chunks of an upload always land in a local work folder, because ffmpeg needs
the whole file on disk. Finished files (the source, proxy, poster and
filmstrip) are then handed to a storage backend:

- ``local``: a folder on the uploads volume, served by the app with HTTP
  range requests.
- ``s3``: any S3-compatible bucket, such as Cloudflare R2 or AWS S3. The app
  answers media requests with a short-lived presigned URL, so the video
  streams straight from the bucket and not through the app or its tunnel.

Pick one with ``MEDIA_STORAGE`` (``local`` or ``s3``).
"""
import logging
import shutil
from pathlib import Path
from typing import Optional, Protocol

from config.settings import settings

logger = logging.getLogger(__name__)


class MediaStorage(Protocol):
    """What the cut pipeline needs from a place to keep files."""

    def put(self, key: str, path: Path, content_type: str) -> None:
        """Store the file at ``path`` under ``key``."""

    def local_path(self, key: str) -> Optional[Path]:
        """The file on this machine, or None when it lives elsewhere."""

    def url(self, key: str, expires_seconds: int) -> Optional[str]:
        """A URL a browser can fetch directly, or None to serve it from the app."""

    def delete(self, key: str) -> None:
        """Remove ``key`` if it exists."""


class LocalStorage:
    """Files in a folder on the uploads volume."""

    def __init__(self, root: Path):
        self.root = Path(root)

    def _path(self, key: str) -> Path:
        path = (self.root / key).resolve()
        if self.root.resolve() not in path.parents:
            raise ValueError(f"Storage key escapes the media folder: {key}")
        return path

    def put(self, key: str, path: Path, content_type: str) -> None:
        target = self._path(key)
        target.parent.mkdir(parents=True, exist_ok=True)
        if Path(path).resolve() != target:
            shutil.move(str(path), target)

    def local_path(self, key: str) -> Optional[Path]:
        path = self._path(key)
        return path if path.is_file() else None

    def url(self, key: str, expires_seconds: int) -> Optional[str]:
        return None

    def delete(self, key: str) -> None:
        path = self._path(key)
        if path.is_file():
            path.unlink()


class S3Storage:
    """Files in an S3-compatible bucket (AWS S3, Cloudflare R2, MinIO)."""

    def __init__(self, bucket: str, client):
        self.bucket = bucket
        self.client = client

    def put(self, key: str, path: Path, content_type: str) -> None:
        self.client.upload_file(str(path), self.bucket, key, ExtraArgs={"ContentType": content_type})
        Path(path).unlink(missing_ok=True)

    def local_path(self, key: str) -> Optional[Path]:
        return None

    def url(self, key: str, expires_seconds: int) -> Optional[str]:
        return self.client.generate_presigned_url(
            "get_object",
            Params={"Bucket": self.bucket, "Key": key},
            ExpiresIn=expires_seconds,
        )

    def delete(self, key: str) -> None:
        self.client.delete_object(Bucket=self.bucket, Key=key)


def s3_client():  # pragma: no cover - needs boto3 and a bucket
    import boto3
    return boto3.client(
        "s3",
        endpoint_url=settings.MEDIA_S3_ENDPOINT or None,
        region_name=settings.MEDIA_S3_REGION or None,
        aws_access_key_id=settings.MEDIA_S3_ACCESS_KEY,
        aws_secret_access_key=settings.MEDIA_S3_SECRET_KEY,
    )


_storage: Optional[MediaStorage] = None


def get_storage() -> MediaStorage:
    """The storage backend named by ``MEDIA_STORAGE``, made once."""
    global _storage
    if _storage is None:
        if settings.MEDIA_STORAGE == "s3":  # pragma: no cover - needs a bucket
            _storage = S3Storage(settings.MEDIA_S3_BUCKET, s3_client())
        else:
            _storage = LocalStorage(Path(settings.UPLOAD_DIR) / "cuts")
    return _storage


def set_storage(storage: Optional[MediaStorage]) -> None:
    """Swap the backend (tests use a temporary folder)."""
    global _storage
    _storage = storage


def work_dir() -> Path:
    """Local folder for chunks being received and files being made."""
    path = Path(settings.CUT_WORK_DIR or Path(settings.UPLOAD_DIR) / "cut-work")
    path.mkdir(parents=True, exist_ok=True)
    return path
